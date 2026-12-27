/**
 * Hybrid memory retrieval combining SQLite FTS5 BM25, depth-2 Code Graph proximity,
 * recency decay, confidence, and validity weighting under a strict token budget.
 * @module @deepseek-ai/dsh-forge-memory
 */

import type { ForgeCodeGraphService } from '@deepseek-ai/dsh-forge-code-graph'
import type { MemoryRecord, ProjectMemoryStore } from '@deepseek-ai/dsh-forge-memory-store'
import { redactMemorySecrets } from './secrets.ts'
import type {
  MemoryRetrievalTraceDto,
  MemorySearchHitDto,
  MemorySearchResultDto,
} from './types.ts'

const APPROX_CHARS_PER_TOKEN = 4
const MS_PER_DAY = 24 * 60 * 60 * 1000

const STOP_WORDS = new Set([
  'about', 'after', 'before', 'could', 'does', 'from', 'have', 'here', 'into',
  'more', 'project', 'should', 'show', 'some', 'that', 'this', 'using', 'what',
  'when', 'where', 'which', 'while', 'with', 'would', 'your',
])

function extractTerms(query: string): string[] {
  const matches = query.match(/[A-Za-z_][A-Za-z0-9_./-]{2,}/g) ?? []
  const unique: string[] = []
  for (const raw of matches) {
    if (STOP_WORDS.has(raw.toLowerCase())) continue
    if (!unique.includes(raw)) unique.push(raw)
    if (unique.length >= 6) break
  }
  return unique
}

function estimateTokens(memory: MemoryRecord): number {
  const textLen = memory.title.length + memory.summary.length + memory.content.length + (memory.rationale?.length ?? 0)
  return Math.max(20, Math.ceil(textLen / APPROX_CHARS_PER_TOKEN))
}

function validityMultiplier(status: MemoryRecord['validityStatus']): number {
  switch (status) {
    case 'valid':
      return 1.0
    case 'needs_verification':
      return 0.85
    case 'stale':
      return 0.55
    case 'invalidated':
      return 0.15
  }
}

function recencyBoost(updatedAt: number, now: number): number {
  const ageDays = Math.max(0, (now - updatedAt) / MS_PER_DAY)
  return 1 / (1 + ageDays / 45)
}

function normalizePosix(p: string): string {
  return p.replace(/\\/g, '/').toLowerCase()
}

/**
 * Retrieve relevant persistent memories under a bounded token budget with explicit scoring trace.
 */
export async function retrieveProjectMemories(
  store: ProjectMemoryStore,
  projectRoot: string,
  query: string,
  options?: {
    codeGraph?: ForgeCodeGraphService
    limit?: number
    tokenBudget?: number
  },
): Promise<MemorySearchResultDto> {
  const trimmed = query.trim()
  const settings = store.getMemorySettings()
  const tokenBudgetLimit = options?.tokenBudget ?? settings.tokenBudget
  const maxResults = Math.max(1, Math.min(25, Math.trunc(options?.limit ?? settings.maxResults)))

  if (!trimmed) {
    return {
      query: '',
      hits: [],
      totalCandidates: 0,
      tokenBudgetUsed: 0,
      tokenBudgetLimit,
      truncated: false,
      partial: false,
      note: null,
    }
  }

  // 1. Collect FTS5 candidates
  const ftsMatches = store.searchMemoriesFts(trimmed, 30)
  const candidateMap = new Map<string, { memory: MemoryRecord; ftsScore: number }>()
  for (const match of ftsMatches) {
    // SQLite bm25() returns negative numbers where more negative = stronger match.
    const normalizedFts = Math.max(0.2, 1 / (1 + Math.abs(match.ftsRank) * 0.25))
    candidateMap.set(match.memory.id, {
      memory: match.memory,
      ftsScore: Number(normalizedFts.toFixed(3)),
    })
  }

  // 2. Collect depth-2 Code Graph neighbor files & symbols if Code Graph is available
  const graphRelatedFiles = new Set<string>()
  const graphRelatedSymbols = new Set<string>()
  let partial = false
  let note: string | null = null

  if (options?.codeGraph) {
    const terms = extractTerms(trimmed)
    for (const term of terms.slice(0, 3)) {
      try {
        const syms = await options.codeGraph.findSymbols(projectRoot, { query: term, limit: 3 })
        for (const sym of syms) {
          graphRelatedSymbols.add(sym.name.toLowerCase())
          graphRelatedFiles.add(normalizePosix(sym.relativePath))
          const deps = await options.codeGraph.queryDeps(projectRoot, sym.relativePath, { maxDepth: 2, maxNodes: 15 })
          for (const dep of deps.dependencies) {
            if (dep.relativePath) graphRelatedFiles.add(normalizePosix(dep.relativePath))
          }
          const impact = await options.codeGraph.queryImpact(projectRoot, sym.relativePath, { maxDepth: 2, maxNodes: 15 })
          for (const file of impact.affectedFiles) {
            graphRelatedFiles.add(normalizePosix(file))
          }
        }
      } catch (_graphErr: unknown) {
        // Code graph enrichment is optional fail-open context; continue with FTS5 results.
        partial = true
        note = 'Code graph proximity unavailable; showing text-matched memories.'
      }
    }
  }

  // Include non-FTS memories whose related files or symbols intersect depth-2 graph neighbors
  if (graphRelatedFiles.size > 0 || graphRelatedSymbols.size > 0) {
    const recent = store.listMemories({ limit: 80 })
    for (const mem of recent) {
      if (candidateMap.has(mem.id)) continue
      const touchesFile = mem.relatedFiles.some(f => graphRelatedFiles.has(normalizePosix(f)))
      const touchesSym = mem.relatedSymbols.some(s => graphRelatedSymbols.has(s.toLowerCase()))
      if (touchesFile || touchesSym) {
        candidateMap.set(mem.id, { memory: mem, ftsScore: 0 })
      }
    }
  }

  // 3. Score candidates transparently
  const now = Date.now()
  const ranked: MemorySearchHitDto[] = []
  for (const { memory, ftsScore } of candidateMap.values()) {
    const matchedViaGraph: string[] = []
    for (const f of memory.relatedFiles) {
      if (graphRelatedFiles.has(normalizePosix(f))) matchedViaGraph.push(f)
    }
    for (const s of memory.relatedSymbols) {
      if (graphRelatedSymbols.has(s.toLowerCase())) matchedViaGraph.push(s)
    }
    const graphBoost = matchedViaGraph.length > 0 ? Math.min(0.45, 0.2 + matchedViaGraph.length * 0.08) : 0
    const recencyScore = Number(recencyBoost(memory.updatedAt, now).toFixed(3))
    const confidenceScore = Number(memory.confidence.toFixed(3))
    const valMult = validityMultiplier(memory.validityStatus)

    const rawScore = ftsScore * 0.55 + graphBoost + recencyScore * 0.15 + confidenceScore * 0.15
    const finalScore = Number((rawScore * valMult).toFixed(3))

    const trace: MemoryRetrievalTraceDto = {
      memoryId: memory.id,
      ftsScore,
      graphBoost: Number(graphBoost.toFixed(3)),
      recencyScore,
      confidenceScore,
      validityMultiplier: valMult,
      finalScore,
      matchedViaGraph: matchedViaGraph.slice(0, 6),
    }

    ranked.push({
      memory: {
        ...memory,
        title: redactMemorySecrets(memory.title),
        summary: redactMemorySecrets(memory.summary),
        content: redactMemorySecrets(memory.content),
        rationale: memory.rationale ? redactMemorySecrets(memory.rationale) : null,
      },
      score: finalScore,
      trace,
    })
  }

  ranked.sort((a, b) => b.score - a.score || b.memory.updatedAt - a.memory.updatedAt)

  // 4. Enforce hard token budget and result cap
  const selected: MemorySearchHitDto[] = []
  let tokenBudgetUsed = 0
  let truncated = false
  for (const hit of ranked) {
    if (selected.length >= maxResults) {
      truncated = true
      break
    }
    const cost = estimateTokens({
      ...hit.memory,
      alternatives: [...hit.memory.alternatives],
      tradeoffs: [...hit.memory.tradeoffs],
      relatedFiles: [...hit.memory.relatedFiles],
      relatedSymbols: [...hit.memory.relatedSymbols],
    })
    if (selected.length > 0 && tokenBudgetUsed + cost > tokenBudgetLimit) {
      truncated = true
      break
    }
    selected.push(hit)
    tokenBudgetUsed += cost
  }

  return {
    query: trimmed,
    hits: selected,
    totalCandidates: ranked.length,
    tokenBudgetUsed,
    tokenBudgetLimit,
    truncated,
    partial,
    note,
  }
}

/**
 * Deterministic Hybrid Memory Retrieval engine combining SQLite FTS5 search,
 * cycle-safe depth-2 code graph proximity, recency/confidence/validity/staleness
 * weighting, duplicate suppression, and hard context token budgets.
 *
 * Uses zero LLM calls. Never returns expired, invalidated, superseded, or stale
 * memories as verified current truth.
 *
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite'
import type { ProjectMemoryRepository } from './memory-repository.ts'
import type { ProjectMemoryStore } from './store.ts'
import type {
  CombinedContextResult,
  HybridMemoryRetrievalItem,
  HybridMemoryRetrievalRequest,
  HybridMemoryRetrievalResult,
  HybridRankingWeights,
  HybridScoreBreakdown,
  MemoryEntryRecord,
} from './types.ts'

/** Default hard context token ceiling for persistent project memory (~1,200 tokens). */
export const DEFAULT_MEMORY_TOKEN_BUDGET = 1200

/** Default hard context token ceiling for structural code graph context (~600 tokens). */
export const DEFAULT_CODE_GRAPH_TOKEN_BUDGET = 600

/** Default combined memory + code graph token ceiling (~1,800 tokens). */
export const DEFAULT_COMBINED_TOKEN_BUDGET = DEFAULT_MEMORY_TOKEN_BUDGET + DEFAULT_CODE_GRAPH_TOKEN_BUDGET

/** Hard upper bound on graph proximity hops in hybrid retrieval. */
export const MAX_HYBRID_GRAPH_DEPTH = 2

/** Default deterministic ranking weights. */
export const DEFAULT_HYBRID_RANKING_WEIGHTS: Readonly<HybridRankingWeights> = {
  ftsWeight: 0.45,
  graphWeight: 0.25,
  recencyWeight: 0.1,
  confidenceWeight: 0.1,
  freshnessWeight: 0.1,
  recencyHalfLifeDays: 30,
  stalePenalty: 0.25,
}

const MS_PER_DAY = 86_400_000

const QUERY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'where', 'when',
  'which', 'does', 'how', 'are', 'was', 'were', 'have', 'has', 'had', 'about',
  'into', 'your', 'our', 'can', 'will', 'would', 'should', 'could', 'use',
])

type SqlRow = Record<string, SQLOutputValue>

function strCol(row: SqlRow, key: string): string {
  const v = row[key]
  return typeof v === 'string' ? v : String(v ?? '')
}

function optStrCol(row: SqlRow, key: string): string | null {
  const v = row[key]
  if (v === null || v === undefined) return null
  return typeof v === 'string' ? v : String(v)
}

function numCol(row: SqlRow, key: string): number {
  const v = row[key]
  if (typeof v === 'number') return v
  if (typeof v === 'bigint') return Number(v)
  return Number(v ?? 0)
}

/**
 * Deterministic, conservative token estimate honoring multibyte UTF-8 text.
 */
export function estimateContextTokens(text: string): number {
  if (!text) return 0
  const utf8Bytes = Buffer.byteLength(text, 'utf8')
  const words = text.trim().split(/\s+/).filter(Boolean).length
  return Math.max(Math.ceil(utf8Bytes / 3.5), Math.ceil(words * 1.25))
}

function truncateToTokenBudget(text: string, maxTokens: number): { text: string; truncated: boolean } {
  if (maxTokens <= 0) return { text: '', truncated: text.length > 0 }
  if (estimateContextTokens(text) <= maxTokens) return { text, truncated: false }

  const suffix = '\n...[truncated to stay within token budget]'
  const suffixTokens = estimateContextTokens(suffix)
  if (maxTokens <= suffixTokens) {
    // Tiny budget fallback: trim safely by code points without splitting surrogate pairs.
    const maxChars = Math.max(0, Math.floor(maxTokens * 2))
    return { text: Array.from(text).slice(0, maxChars).join(''), truncated: true }
  }

  let low = 0
  const chars = Array.from(text)
  let high = chars.length
  let best = ''
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const candidate = `${chars.slice(0, mid).join('')}${suffix}`
    if (estimateContextTokens(candidate) <= maxTokens) {
      best = candidate
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return { text: best, truncated: true }
}

function clampGraphDepth(depth?: number): number {
  if (typeof depth !== 'number' || !Number.isFinite(depth)) return MAX_HYBRID_GRAPH_DEPTH
  return Math.max(0, Math.min(MAX_HYBRID_GRAPH_DEPTH, Math.trunc(depth)))
}

function resolveWeights(overrides?: Partial<HybridRankingWeights>): HybridRankingWeights {
  return {
    ftsWeight: overrides?.ftsWeight ?? DEFAULT_HYBRID_RANKING_WEIGHTS.ftsWeight,
    graphWeight: overrides?.graphWeight ?? DEFAULT_HYBRID_RANKING_WEIGHTS.graphWeight,
    recencyWeight: overrides?.recencyWeight ?? DEFAULT_HYBRID_RANKING_WEIGHTS.recencyWeight,
    confidenceWeight: overrides?.confidenceWeight ?? DEFAULT_HYBRID_RANKING_WEIGHTS.confidenceWeight,
    freshnessWeight: overrides?.freshnessWeight ?? DEFAULT_HYBRID_RANKING_WEIGHTS.freshnessWeight,
    recencyHalfLifeDays: Math.max(1, overrides?.recencyHalfLifeDays ?? DEFAULT_HYBRID_RANKING_WEIGHTS.recencyHalfLifeDays),
    stalePenalty: Math.max(0, Math.min(1, overrides?.stalePenalty ?? DEFAULT_HYBRID_RANKING_WEIGHTS.stalePenalty)),
  }
}

function extractSearchTerms(query: string): string[] {
  const tokens = query.match(/[A-Za-z0-9_./-]+/g) ?? []
  const unique: string[] = []
  for (const raw of tokens) {
    const clean = raw.replace(/^[/.-]+|[/.-]+$/g, '')
    if (clean.length < 2) continue
    const lower = clean.toLowerCase()
    if (QUERY_STOP_WORDS.has(lower)) continue
    if (!unique.includes(lower)) unique.push(lower)
    if (unique.length >= 12) break
  }
  return unique
}

function buildFtsMatchExpression(query: string): string | null {
  const terms = extractSearchTerms(query)
  const wordTokens: string[] = []
  for (const term of terms) {
    for (const part of term.split(/[./-]+/)) {
      if (part.length >= 2 && !QUERY_STOP_WORDS.has(part) && !wordTokens.includes(part)) {
        wordTokens.push(part)
      }
      if (wordTokens.length >= 12) break
    }
    if (wordTokens.length >= 12) break
  }
  if (wordTokens.length === 0) return null
  return wordTokens.map(t => `"${t}"`).join(' OR ')
}

function normalizeBm25(rawBm25: number | null): number {
  if (rawBm25 === null || !Number.isFinite(rawBm25)) return 0
  // In SQLite FTS5, more negative bm25() values represent stronger relevance matches.
  const strength = Math.max(0, -rawBm25)
  if (strength === 0) return 0.1
  return strength / (strength + 1)
}

function graphHopScore(hops: number | null): number {
  if (hops === null) return 0
  if (hops <= 0) return 1.0
  if (hops === 1) return 0.65
  if (hops === 2) return 0.35
  return 0
}

function recencyScore(updatedAt: number, nowMs: number, halfLifeDays: number): number {
  const ageMs = Math.max(0, nowMs - updatedAt)
  const ageDays = ageMs / MS_PER_DAY
  return Math.pow(0.5, ageDays / halfLifeDays)
}

function freshnessScore(entry: MemoryEntryRecord): number {
  if (entry.validityStatus !== 'active') return 0
  if (entry.stalenessState === 'fresh') return 1.0
  if (entry.stalenessState === 'unknown') return 0.5
  return 0.15
}

function isVerifiedAsCurrent(entry: MemoryEntryRecord): boolean {
  return (
    entry.evidence.length > 0
    && entry.validityStatus === 'active'
    && entry.stalenessState !== 'stale'
  )
}

function resolveSeedNodeIds(
  db: DatabaseSync,
  projectId: string,
  seedFiles: readonly string[],
  seedSymbols: readonly string[],
): string[] {
  const nodeIds = new Set<string>()
  for (const rawFile of seedFiles) {
    const clean = rawFile.trim().replace(/\\/g, '/')
    if (!clean) continue
    const rows = db
      .prepare(
        `SELECT id FROM graph_nodes
         WHERE project_id = ? AND node_kind = 'file' AND label = ?
         LIMIT 5;`,
      )
      .all(projectId, clean)
    for (const row of rows) nodeIds.add(strCol(row, 'id'))
  }
  for (const rawSym of seedSymbols) {
    const clean = rawSym.trim()
    if (!clean) continue
    const rows = db
      .prepare(
        `SELECT id FROM graph_nodes
         WHERE project_id = ? AND node_kind = 'symbol' AND (label = ? OR label LIKE ?)
         ORDER BY CASE WHEN label = ? THEN 0 ELSE 1 END
         LIMIT 5;`,
      )
      .all(projectId, clean, `%${clean}%`, clean)
    for (const row of rows) nodeIds.add(strCol(row, 'id'))
  }
  return Array.from(nodeIds)
}

function expandReachableFiles(
  db: DatabaseSync,
  projectId: string,
  seedNodeIds: readonly string[],
  maxDepth: number,
): Map<string, number> {
  const fileHops = new Map<string, number>()
  if (seedNodeIds.length === 0) return fileHops

  const placeholders = seedNodeIds.map(() => '?').join(', ')
  const params: SQLInputValue[] = [projectId, ...seedNodeIds, projectId, maxDepth, projectId]

  const rows = db
    .prepare(
      `WITH RECURSIVE traversal(node_id, depth, visited) AS (
         SELECT gn.id, 0, '|' || gn.id || '|'
         FROM graph_nodes gn
         WHERE gn.project_id = ? AND gn.id IN (${placeholders})
         UNION ALL
         SELECT
           CASE WHEN r.source_node_id = t.node_id THEN r.target_node_id ELSE r.source_node_id END AS next_id,
           t.depth + 1,
           t.visited || CASE WHEN r.source_node_id = t.node_id THEN r.target_node_id ELSE r.source_node_id END || '|'
         FROM traversal t
         JOIN relationships r ON r.project_id = ?
           AND (r.source_node_id = t.node_id OR r.target_node_id = t.node_id)
         WHERE t.depth < ?
           AND instr(
             t.visited,
             '|' || CASE WHEN r.source_node_id = t.node_id THEN r.target_node_id ELSE r.source_node_id END || '|'
           ) = 0
       )
       SELECT f.relative_path, MIN(t.depth) AS min_depth
       FROM traversal t
       JOIN graph_nodes gn ON gn.id = t.node_id AND gn.project_id = ?
       JOIN files f ON f.id = gn.file_id
       GROUP BY f.relative_path;`,
    )
    .all(...params)

  for (const row of rows) {
    const rel = optStrCol(row, 'relative_path')
    if (!rel) continue
    fileHops.set(rel, numCol(row, 'min_depth'))
  }
  return fileHops
}

function renderEvidenceSummary(item: HybridMemoryRetrievalItem): string {
  return item.evidence
    .slice(0, 3)
    .map((ev) => {
      if (ev.sourceType === 'file' && ev.lineStart !== null) {
        const range = ev.lineEnd !== null && ev.lineEnd > ev.lineStart
          ? `${ev.lineStart}-${ev.lineEnd}`
          : String(ev.lineStart)
        return `${ev.sourceType}:${ev.sourceRef}:${range}`
      }
      return `${ev.sourceType}:${ev.sourceRef}`
    })
    .join(', ')
}

function renderMemoryLine(item: HybridMemoryRetrievalItem): string {
  const iso = new Date(item.updatedAt).toISOString()
  const statusTag = item.verifiedAsCurrent
    ? `${item.validityStatus}/${item.stalenessState}`
    : `${item.validityStatus}/${item.stalenessState} — NOT VERIFIED CURRENT TRUTH`
  const staleSuffix = item.staleReason ? ` reason="${item.staleReason}"` : ''
  const evText = renderEvidenceSummary(item)
  return (
    `- [${item.category}] ${item.title} (id=${item.id}, status=${statusTag}${staleSuffix}, `
    + `confidence=${item.confidence.toFixed(2)}, updated=${iso})\n`
    + `  ${item.summary ?? item.content}\n`
    + `  evidence: ${evText}`
  )
}

/**
 * Format retrieved memories into a bounded `<forge_project_memory>` block guaranteed
 * not to exceed `maxTokens` (~1,200 tokens by default). Stale/inactive entries are
 * separated into an explicit unverified warning section if ever opted in.
 */
export function formatBoundedMemoryContext(
  result: HybridMemoryRetrievalResult,
  maxTokens: number = DEFAULT_MEMORY_TOKEN_BUDGET,
): string | null {
  if (result.items.length === 0 || maxTokens <= 0) return null

  const verified = result.items.filter(item => item.verifiedAsCurrent)
  const unverified = result.items.filter(item => !item.verifiedAsCurrent)

  const lines: string[] = ['<forge_project_memory>']
  const closeTag = '\n</forge_project_memory>'

  const tryPushBlock = (header: string, entries: readonly HybridMemoryRetrievalItem[]): number => {
    if (entries.length === 0) return 0
    let added = 0
    const headerCandidate = [...lines, header].join('\n') + closeTag
    if (estimateContextTokens(headerCandidate) > maxTokens) return 0
    lines.push(header)
    for (const entry of entries) {
      const block = renderMemoryLine(entry)
      const nextText = [...lines, block].join('\n') + closeTag
      if (estimateContextTokens(nextText) > maxTokens) break
      lines.push(block)
      added += 1
    }
    if (added === 0) {
      lines.pop()
    }
    return added
  }

  const verifiedCount = tryPushBlock('Verified Project Memory:', verified)
  const unverifiedCount = tryPushBlock(
    'Unverified / Stale Memory (do not treat as current truth without re-checking):',
    unverified,
  )

  if (verifiedCount === 0 && unverifiedCount === 0) {
    // Emit a compact single-entry truncation if the very first item exceeded the entire budget.
    const first = verified[0] ?? unverified[0]
    if (!first) return null
    const raw = `<forge_project_memory>\n${renderMemoryLine(first)}${closeTag}`
    return truncateToTokenBudget(raw, maxTokens).text
  }

  lines.push('</forge_project_memory>')
  return lines.join('\n')
}

/**
 * Assemble bounded combined Project Memory (~1,200 tokens) and Code Graph (~600 tokens)
 * context blocks, enforcing both individual and combined token ceilings.
 */
export function assembleCombinedContext(options: {
  memoryText?: string | null
  codeGraphText?: string | null
  memoryBudgetTokens?: number
  codeGraphBudgetTokens?: number
  totalBudgetTokens?: number
}): CombinedContextResult {
  const memoryBudget = options.memoryBudgetTokens ?? DEFAULT_MEMORY_TOKEN_BUDGET
  const graphBudget = options.codeGraphBudgetTokens ?? DEFAULT_CODE_GRAPH_TOKEN_BUDGET
  const totalBudget = options.totalBudgetTokens ?? (memoryBudget + graphBudget)

  let truncated = false
  let memoryText: string | null = null
  if (options.memoryText && options.memoryText.trim().length > 0) {
    const trimmed = truncateToTokenBudget(options.memoryText.trim(), memoryBudget)
    memoryText = trimmed.text || null
    truncated ||= trimmed.truncated
  }

  let codeGraphText: string | null = null
  if (options.codeGraphText && options.codeGraphText.trim().length > 0) {
    const trimmed = truncateToTokenBudget(options.codeGraphText.trim(), graphBudget)
    codeGraphText = trimmed.text || null
    truncated ||= trimmed.truncated
  }

  let memoryTokens = memoryText ? estimateContextTokens(memoryText) : 0
  let codeGraphTokens = codeGraphText ? estimateContextTokens(codeGraphText) : 0

  if (memoryTokens + codeGraphTokens > totalBudget) {
    const remainingForMemory = Math.max(0, totalBudget - codeGraphTokens)
    if (memoryText) {
      const refit = truncateToTokenBudget(memoryText, remainingForMemory)
      memoryText = refit.text || null
      memoryTokens = memoryText ? estimateContextTokens(memoryText) : 0
      truncated = true
    }
    if (memoryTokens + codeGraphTokens > totalBudget && codeGraphText) {
      const remainingForGraph = Math.max(0, totalBudget - memoryTokens)
      const refit = truncateToTokenBudget(codeGraphText, remainingForGraph)
      codeGraphText = refit.text || null
      codeGraphTokens = codeGraphText ? estimateContextTokens(codeGraphText) : 0
      truncated = true
    }
  }

  const parts = [memoryText, codeGraphText].filter((p): p is string => p !== null && p.length > 0)
  const combinedText = parts.join('\n\n')
  return {
    memoryText,
    codeGraphText,
    combinedText,
    memoryTokens,
    codeGraphTokens,
    totalTokens: estimateContextTokens(combinedText),
    memoryBudgetTokens: memoryBudget,
    codeGraphBudgetTokens: graphBudget,
    totalBudgetTokens: totalBudget,
    truncated,
  }
}

interface CandidateMeta {
  entry: MemoryEntryRecord
  ftsRawBm25: number | null
  graphHops: number | null
  matchedBy: Set<'fts' | 'graph'>
}

/**
 * Execute deterministic hybrid retrieval combining FTS5 text search and cycle-safe
 * depth-2 graph proximity inside one project's `memory.sqlite` store.
 */
export function retrieveHybridMemories(
  store: ProjectMemoryStore,
  repository: ProjectMemoryRepository,
  request: HybridMemoryRetrievalRequest,
): HybridMemoryRetrievalResult {
  const projectId = store.identity.projectId
  const nowMs = request.nowMs ?? Date.now()
  const weights = resolveWeights(request.rankingWeights)
  const effectiveGraphDepth = clampGraphDepth(request.maxGraphDepth)
  const limit = Math.max(1, Math.min(50, Math.trunc(request.limit ?? 10)))
  const memoryTokenBudget = request.memoryTokenBudget ?? DEFAULT_MEMORY_TOKEN_BUDGET
  const includeStale = request.includeStale ?? false
  const includeInactive = request.includeInactive ?? false

  const candidates = new Map<string, CandidateMeta>()
  let ftsCandidates = 0
  let graphCandidates = 0

  // 1. FTS5 search branch
  const ftsExpr = buildFtsMatchExpression(request.query)
  if (ftsExpr) {
    const ftsRows = store.db
      .prepare(
        `SELECT memory_entries_fts.memory_id AS memory_id, bm25(memory_entries_fts) AS rank
         FROM memory_entries_fts
         JOIN memory_entries m ON m.id = memory_entries_fts.memory_id
         WHERE memory_entries_fts MATCH ?
           AND m.project_id = ?
           AND memory_entries_fts.project_id = ?
         ORDER BY bm25(memory_entries_fts) ASC
         LIMIT 100;`,
      )
      .all(ftsExpr, projectId, projectId)

    for (const row of ftsRows) {
      const id = strCol(row, 'memory_id')
      const entry = repository.getMemoryById(id)
      if (!entry) continue
      ftsCandidates += 1
      candidates.set(id, {
        entry,
        ftsRawBm25: numCol(row, 'rank'),
        graphHops: null,
        matchedBy: new Set(['fts']),
      })
    }
  }

  // 2. Graph proximity branch (hard-capped at depth <= 2)
  const seedFiles = [...(request.seedFiles ?? [])]
  const seedSymbols = [...(request.seedSymbols ?? [])]
  for (const term of extractSearchTerms(request.query)) {
    if (term.includes('/') || /\.[cm]?[jt]sx?$|\.py$/i.test(term)) {
      if (!seedFiles.includes(term)) seedFiles.push(term)
    } else if (/^[A-Za-z_][A-Za-z0-9_]{2,}$/.test(term)) {
      if (!seedSymbols.includes(term)) seedSymbols.push(term)
    }
  }

  const seedNodeIds = resolveSeedNodeIds(store.db, projectId, seedFiles, seedSymbols)
  const reachableFiles = expandReachableFiles(store.db, projectId, seedNodeIds, effectiveGraphDepth)

  if (reachableFiles.size > 0) {
    const filePaths = Array.from(reachableFiles.keys())
    const placeholders = filePaths.map(() => '?').join(', ')
    const graphRows = store.db
      .prepare(
        `SELECT e.memory_id AS memory_id, e.source_ref AS source_ref
         FROM memory_evidence e
         WHERE e.project_id = ?
           AND e.source_type = 'file'
           AND e.source_ref IN (${placeholders});`,
      )
      .all(projectId, ...filePaths)

    for (const row of graphRows) {
      const memId = strCol(row, 'memory_id')
      const ref = strCol(row, 'source_ref')
      const hops = reachableFiles.get(ref)
      if (hops === undefined) continue
      const existing = candidates.get(memId)
      if (existing) {
        existing.matchedBy.add('graph')
        if (existing.graphHops === null || hops < existing.graphHops) {
          existing.graphHops = hops
        }
        continue
      }
      const entry = repository.getMemoryById(memId)
      if (!entry) continue
      graphCandidates += 1
      candidates.set(memId, {
        entry,
        ftsRawBm25: null,
        graphHops: hops,
        matchedBy: new Set(['graph']),
      })
    }
  }

  // 3. Truthfulness, category, confidence filtering & deterministic scoring
  let excludedStale = 0
  let excludedInactive = 0
  const scored: Array<{ item: HybridMemoryRetrievalItem; fingerprint: string }> = []

  for (const meta of candidates.values()) {
    const { entry } = meta
    if (entry.evidence.length === 0) continue
    if (request.category && entry.category !== request.category) continue
    if (typeof request.minConfidence === 'number' && entry.confidence < request.minConfidence) continue

    if (entry.validityStatus !== 'active') {
      if (!includeInactive) {
        excludedInactive += 1
        continue
      }
    } else if (entry.stalenessState === 'stale' && !includeStale) {
      excludedStale += 1
      continue
    }

    const ftsNorm = normalizeBm25(meta.ftsRawBm25)
    const graphProx = graphHopScore(meta.graphHops)
    const rec = recencyScore(entry.updatedAt, nowMs, weights.recencyHalfLifeDays)
    const conf = entry.confidence
    const fresh = freshnessScore(entry)
    const verified = isVerifiedAsCurrent(entry)
    const staleMultiplier = verified ? 1.0 : weights.stalePenalty

    const rawWeighted =
      ftsNorm * weights.ftsWeight
      + graphProx * weights.graphWeight
      + rec * weights.recencyWeight
      + conf * weights.confidenceWeight
      + fresh * weights.freshnessWeight

    const score: HybridScoreBreakdown = {
      ftsRawBm25: meta.ftsRawBm25,
      ftsNormalized: Number(ftsNorm.toFixed(6)),
      graphProximity: Number(graphProx.toFixed(6)),
      graphHops: meta.graphHops,
      recency: Number(rec.toFixed(6)),
      confidence: Number(conf.toFixed(6)),
      freshness: Number(fresh.toFixed(6)),
      staleMultiplier,
      finalScore: Number((rawWeighted * staleMultiplier).toFixed(6)),
    }

    scored.push({
      fingerprint: entry.fingerprint,
      item: {
        id: entry.id,
        category: entry.category,
        title: entry.title,
        content: entry.content,
        summary: entry.summary,
        scopeKey: entry.scopeKey,
        evidence: entry.evidence,
        confidence: entry.confidence,
        updatedAt: entry.updatedAt,
        verifiedAt: entry.verifiedAt,
        validityStatus: entry.validityStatus,
        stalenessState: entry.stalenessState,
        staleReason: entry.staleReason,
        verifiedAsCurrent: verified,
        matchedBy: Array.from(meta.matchedBy).sort(),
        score,
      },
    })
  }

  // Deterministic tie-breaking: score desc -> verified first -> updatedAt desc -> id asc
  scored.sort((a, b) => {
    if (b.item.score.finalScore !== a.item.score.finalScore) return b.item.score.finalScore - a.item.score.finalScore
    if (a.item.verifiedAsCurrent !== b.item.verifiedAsCurrent) return a.item.verifiedAsCurrent ? -1 : 1
    if (b.item.updatedAt !== a.item.updatedAt) return b.item.updatedAt - a.item.updatedAt
    return a.item.id.localeCompare(b.item.id)
  })

  // 4. Duplicate suppression by canonical fingerprint (keeping highest-ranked entry)
  const seenFingerprints = new Set<string>()
  let duplicatesSuppressed = 0
  const deduped: HybridMemoryRetrievalItem[] = []
  for (const wrapper of scored) {
    if (seenFingerprints.has(wrapper.fingerprint)) {
      duplicatesSuppressed += 1
      continue
    }
    seenFingerprints.add(wrapper.fingerprint)
    deduped.push(wrapper.item)
    if (deduped.length >= limit) break
  }

  // 5. Hard memory token budget enforcement
  const budgeted: HybridMemoryRetrievalItem[] = []
  let estimatedMemoryTokens = estimateContextTokens('<forge_project_memory>\n</forge_project_memory>')
  let budgetTrimmed = 0
  for (const item of deduped) {
    const lineTokens = estimateContextTokens(`${renderMemoryLine(item)}\n`)
    if (budgeted.length > 0 && estimatedMemoryTokens + lineTokens > memoryTokenBudget) {
      budgetTrimmed += 1
      continue
    }
    if (estimatedMemoryTokens + lineTokens <= memoryTokenBudget || budgeted.length === 0) {
      budgeted.push(item)
      estimatedMemoryTokens += lineTokens
    }
  }

  return {
    items: budgeted,
    trace: {
      ftsCandidates,
      graphSeedNodes: seedNodeIds.length,
      graphReachableFiles: reachableFiles.size,
      graphCandidates,
      excludedStale,
      excludedInactive,
      duplicatesSuppressed,
      budgetTrimmed,
      estimatedMemoryTokens: Math.min(estimatedMemoryTokens, memoryTokenBudget),
      memoryTokenBudget,
      effectiveGraphDepth,
    },
  }
}

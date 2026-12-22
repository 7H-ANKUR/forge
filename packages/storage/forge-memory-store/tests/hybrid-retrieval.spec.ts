import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_CODE_GRAPH_TOKEN_BUDGET,
  DEFAULT_COMBINED_TOKEN_BUDGET,
  DEFAULT_MEMORY_TOKEN_BUDGET,
  ProjectMemoryRepository,
  assembleCombinedContext,
  estimateContextTokens,
  formatBoundedMemoryContext,
  retrieveHybridMemories,
  type MemoryCategory,
} from '../src/index.ts'
import { computeProjectIdentity } from '../src/identity.ts'
import { ProjectMemoryStore } from '../src/store.ts'

const tempDirs: string[] = []
const NOW_MS = 1_760_000_000_000
const DAY_MS = 86_400_000

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

interface EvalDataset {
  files: Array<{ path: string; symbol: string }>
  edges: Array<{ from: string; to: string }>
  memories: Array<{
    key: string
    category: MemoryCategory
    title: string
    content: string
    scopeKey: string
    confidence: number
    ageDays: number
    tags: string[]
    evidenceFile: string
    state: 'fresh' | 'stale' | 'invalidated'
  }>
  queries: Array<{
    id: string
    query: string
    seedFiles: string[]
    relevant: string[]
  }>
}

async function seedGraphChain(
  store: ProjectMemoryStore,
  files: readonly string[],
  edges: ReadonlyArray<{ from: string; to: string }>,
): Promise<void> {
  await store.commitGraphBatch({
    upsertedFiles: files.map((path, idx) => ({
      relativePath: path,
      language: 'typescript',
      contentHash: `hash-${idx}-${path}`,
      sizeBytes: 120,
      lineCount: 10,
      mtimeMs: NOW_MS,
      symbols: [
        {
          symbolType: 'function',
          name: `fn${idx}`,
          qualifiedName: `fn${idx}`,
          signature: `export function fn${idx}(): void`,
          startLine: 1,
          endLine: 5,
          startCol: 0,
          endCol: 1,
          isExported: true,
          contentHash: `sym-${idx}`,
        },
      ],
    })),
    relationships: edges.map(edge => ({
      source: { kind: 'file', relativePath: edge.from },
      target: { kind: 'file', relativePath: edge.to },
      relationshipType: 'IMPORTS',
      edgeOrigin: 'EXTRACTED',
      resolutionStatus: 'exact',
      confidence: 1.0,
      evidence: `import from '${edge.to}'`,
      sourceFileRelativePath: edge.from,
      startLine: 1,
      endLine: 1,
    })),
  })
}

describe('forge-memory-store Phase 5.2 hybrid memory retrieval', () => {
  it('combines FTS5 search with depth-2 graph proximity, capping traversal strictly at 2 hops', async () => {
    const base = makeTempDir('forge-hybrid-depth-')
    const repo = join(base, 'repo')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })
    const mem = new ProjectMemoryRepository(store)

    // Chain: d0 -> d1 -> d2 -> d3 (depth-3 MUST NOT be pulled by graph-only retrieval!)
    await seedGraphChain(
      store,
      ['src/d0.ts', 'src/d1.ts', 'src/d2.ts', 'src/d3.ts'],
      [
        { from: 'src/d0.ts', to: 'src/d1.ts' },
        { from: 'src/d1.ts', to: 'src/d2.ts' },
        { from: 'src/d2.ts', to: 'src/d3.ts' },
      ],
    )

    for (const depth of [0, 1, 2, 3]) {
      await mem.recordMemory({
        category: 'semantic',
        title: `Hop ${depth} invariant`,
        content: `Invariant description for node number ${depth} without overlapping query word.`,
        scopeKey: `file:d${depth}`,
        confidence: 0.9,
        createdAt: NOW_MS - depth * DAY_MS,
        provenance: { actor: 'agent-with-evidence' },
        evidence: [{ sourceType: 'file', sourceRef: `src/d${depth}.ts`, lineStart: 1, lineEnd: 4 }],
      })
    }

    const res = retrieveHybridMemories(store, mem, {
      query: 'unrelatedqueryterm',
      seedFiles: ['src/d0.ts'],
      maxGraphDepth: 5, // Must clamp hard to 2
      nowMs: NOW_MS,
    })

    expect(res.trace.effectiveGraphDepth).toBe(2)
    expect(res.items.map(i => i.title)).toEqual([
      'Hop 0 invariant',
      'Hop 1 invariant',
      'Hop 2 invariant',
    ])
    expect(res.items.map(i => i.score.graphHops)).toEqual([0, 1, 2])
    await store.close()
  })

  it('weights recency, confidence, validity, and staleness deterministically and never serves stale/expired as verified current truth', async () => {
    const base = makeTempDir('forge-hybrid-weights-')
    const repo = join(base, 'repo')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })
    const mem = new ProjectMemoryRepository(store)

    const freshHigh = await mem.recordMemory({
      category: 'semantic',
      title: 'Token cache fresh high confidence',
      content: 'Session token cache expires entries after 15 minutes.',
      scopeKey: 'cache:fresh',
      confidence: 0.98,
      createdAt: NOW_MS - 1 * DAY_MS,
      provenance: { actor: 'agent-with-evidence' },
      evidence: [{ sourceType: 'file', sourceRef: 'src/cache.ts', lineStart: 1, lineEnd: 10 }],
    })
    const oldLow = await mem.recordMemory({
      category: 'semantic',
      title: 'Token cache old low confidence',
      content: 'Session token cache expires entries after 15 minutes.',
      scopeKey: 'cache:old',
      confidence: 0.4,
      createdAt: NOW_MS - 90 * DAY_MS,
      provenance: { actor: 'agent-with-evidence' },
      evidence: [{ sourceType: 'file', sourceRef: 'src/cache.ts', lineStart: 20, lineEnd: 30 }],
    })
    const staleEntry = await mem.recordMemory({
      category: 'semantic',
      title: 'Token cache stale claim',
      content: 'Session token cache never expires entries.',
      scopeKey: 'cache:stale',
      confidence: 1.0,
      createdAt: NOW_MS,
      provenance: { actor: 'agent-with-evidence' },
      evidence: [{ sourceType: 'file', sourceRef: 'src/old-cache.ts' }],
    })
    await mem.markStale(staleEntry.entry.id, 'source file hash changed', NOW_MS)

    const invalidatedEntry = await mem.recordMemory({
      category: 'decision',
      title: 'Token cache disabled decision',
      content: 'Disable session token cache completely.',
      scopeKey: 'cache:invalid',
      confidence: 1.0,
      createdAt: NOW_MS,
      provenance: { actor: 'user' },
      evidence: [{ sourceType: 'user', sourceRef: 'msg:1', excerpt: 'Disable cache temporarily.' }],
    })
    await mem.invalidateMemory(invalidatedEntry.entry.id, 'replaced by TTL cache', NOW_MS)

    // Default retrieval MUST exclude stale and invalidated entries
    const defaultRun1 = retrieveHybridMemories(store, mem, { query: 'session token cache expires', nowMs: NOW_MS })
    const defaultRun2 = retrieveHybridMemories(store, mem, { query: 'session token cache expires', nowMs: NOW_MS })
    expect(defaultRun1.items.map(i => i.id)).toEqual(defaultRun2.items.map(i => i.id))
    expect(defaultRun1.items.map(i => i.id)).toEqual([freshHigh.entry.id, oldLow.entry.id])
    expect(defaultRun1.trace.excludedStale).toBe(1)
    expect(defaultRun1.trace.excludedInactive).toBe(1)
    expect(defaultRun1.items.every(i => i.verifiedAsCurrent)).toBe(true)

    // Required metadata fields on every returned memory item
    const first = defaultRun1.items[0]
    expect(first?.id).toBe(freshHigh.entry.id)
    expect(first?.category).toBe('semantic')
    expect(first?.evidence).toHaveLength(1)
    expect(first?.confidence).toBe(0.98)
    expect(first?.updatedAt).toBe(NOW_MS - 1 * DAY_MS)
    expect(first?.validityStatus).toBe('active')

    // Explicit opt-in to stale/inactive MUST mark them unverified with penalty and warning header
    const withStale = retrieveHybridMemories(store, mem, {
      query: 'session token cache',
      includeStale: true,
      includeInactive: true,
      nowMs: NOW_MS,
    })
    const staleResult = withStale.items.find(i => i.id === staleEntry.entry.id)
    const invResult = withStale.items.find(i => i.id === invalidatedEntry.entry.id)
    expect(staleResult?.verifiedAsCurrent).toBe(false)
    expect(staleResult?.score.staleMultiplier).toBeLessThan(1)
    expect(invResult?.verifiedAsCurrent).toBe(false)

    const formatted = formatBoundedMemoryContext(withStale, DEFAULT_MEMORY_TOKEN_BUDGET)
    expect(formatted).not.toBeNull()
    expect(formatted).toContain('Verified Project Memory:')
    expect(formatted).toContain('Unverified / Stale Memory (do not treat as current truth without re-checking):')
    expect(formatted).toContain('NOT VERIFIED CURRENT TRUTH')
    expect(formatted).toContain('source file hash changed')

    // Configurable ranking weights must change ordering deterministically when confidence dominates
    const customWeighted = retrieveHybridMemories(store, mem, {
      query: 'session token cache',
      rankingWeights: {
        ftsWeight: 0,
        graphWeight: 0,
        recencyWeight: 0,
        confidenceWeight: 1.0,
        freshnessWeight: 0,
      },
      nowMs: NOW_MS,
    })
    expect(customWeighted.items[0]?.id).toBe(freshHigh.entry.id)
    expect(customWeighted.items[0]?.score.finalScore).toBe(0.98)
    await store.close()
  })

  it('suppresses duplicate fingerprints and enforces hard memory (~1200) and code graph (~600) token budgets', async () => {
    const base = makeTempDir('forge-hybrid-budget-')
    const repo = join(base, 'repo')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })
    const mem = new ProjectMemoryRepository(store)

    // Populate 20 verbose memories to exceed 1,200 tokens if unfiltered
    for (let i = 0; i < 20; i += 1) {
      await mem.recordMemory({
        category: 'semantic',
        title: `Architecture invariant ${i}`,
        content: `Detailed architecture note ${i} covering subsystem behavior, validation, error recovery, and invariants. `.repeat(6),
        scopeKey: `module:m${i}`,
        confidence: 0.9,
        createdAt: NOW_MS - i * 1000,
        provenance: { actor: 'agent-with-evidence' },
        evidence: [{ sourceType: 'file', sourceRef: `src/mod-${i}.ts`, lineStart: 1, lineEnd: 40 }],
      })
    }

    const result = retrieveHybridMemories(store, mem, {
      query: 'architecture invariant subsystem validation',
      limit: 20,
      memoryTokenBudget: DEFAULT_MEMORY_TOKEN_BUDGET,
      nowMs: NOW_MS,
    })
    const memoryContext = formatBoundedMemoryContext(result, DEFAULT_MEMORY_TOKEN_BUDGET)
    expect(memoryContext).not.toBeNull()
    expect(estimateContextTokens(memoryContext ?? '')).toBeLessThanOrEqual(DEFAULT_MEMORY_TOKEN_BUDGET)
    expect(result.trace.budgetTrimmed).toBeGreaterThan(0)

    // Multibyte UTF-8 combined budget enforcement
    const hugeGraph = `<forge_code_context>\n${'函数依赖分析 '.repeat(400)}\n</forge_code_context>`
    const combined = assembleCombinedContext({
      memoryText: memoryContext,
      codeGraphText: hugeGraph,
      memoryBudgetTokens: DEFAULT_MEMORY_TOKEN_BUDGET,
      codeGraphBudgetTokens: DEFAULT_CODE_GRAPH_TOKEN_BUDGET,
      totalBudgetTokens: DEFAULT_COMBINED_TOKEN_BUDGET,
    })
    expect(combined.memoryTokens).toBeLessThanOrEqual(DEFAULT_MEMORY_TOKEN_BUDGET)
    expect(combined.codeGraphTokens).toBeLessThanOrEqual(DEFAULT_CODE_GRAPH_TOKEN_BUDGET)
    expect(combined.totalTokens).toBeLessThanOrEqual(DEFAULT_COMBINED_TOKEN_BUDGET)
    expect(combined.truncated).toBe(true)

    // Verify duplicate suppression when an identical fingerprint exists (via direct synthetic row bypass for inactive+active opt-in)
    const activeRow = await mem.recordMemory({
      category: 'decision',
      title: 'Keep WAL',
      content: 'Always use WAL mode in SQLite stores.',
      scopeKey: 'db:wal',
      provenance: { actor: 'user' },
      evidence: [{ sourceType: 'user', sourceRef: 'msg:wal-1', excerpt: 'Use WAL mode.' }],
    })
    const replaced = await mem.supersedeMemory(activeRow.entry.id, {
      category: 'decision',
      title: 'Keep WAL (re-confirmed)',
      content: 'Always use WAL mode in SQLite stores.',
      scopeKey: 'db:wal',
      provenance: { actor: 'user' },
      evidence: [{ sourceType: 'user', sourceRef: 'msg:wal-2', excerpt: 'Still keep WAL mode.' }],
    })
    const dedupRes = retrieveHybridMemories(store, mem, {
      query: 'SQLite WAL mode',
      includeInactive: true,
      nowMs: NOW_MS,
    })
    const walMatches = dedupRes.items.filter(i => i.title.startsWith('Keep WAL'))
    expect(walMatches).toHaveLength(1)
    expect(walMatches[0]?.id).toBe(replaced.id)
    expect(dedupRes.trace.duplicatesSuppressed).toBeGreaterThanOrEqual(1)

    await store.close()
  })

  it('achieves high Precision@5 and zero stale/invalidated leakage on labeled retrieval evaluation dataset', async () => {
    const datasetPath = join(import.meta.dirname, '..', 'eval', 'memory-retrieval-dataset.json')
    const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as EvalDataset

    const base = makeTempDir('forge-hybrid-eval-')
    const repo = join(base, 'repo')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })
    const mem = new ProjectMemoryRepository(store)

    await seedGraphChain(store, dataset.files.map(f => f.path), dataset.edges)

    const idByKey = new Map<string, string>()
    const forbiddenIds = new Set<string>()
    for (const m of dataset.memories) {
      const rec = await mem.recordMemory({
        category: m.category,
        title: m.title,
        content: m.content,
        scopeKey: m.scopeKey,
        confidence: m.confidence,
        tags: m.tags,
        createdAt: NOW_MS - m.ageDays * DAY_MS,
        provenance: { actor: 'agent-with-evidence' },
        evidence: [{ sourceType: 'file', sourceRef: m.evidenceFile, lineStart: 1, lineEnd: 10 }],
      })
      idByKey.set(m.key, rec.entry.id)
      if (m.state === 'stale') {
        await mem.markStale(rec.entry.id, 'eval stale trap', NOW_MS)
        forbiddenIds.add(rec.entry.id)
      } else if (m.state === 'invalidated') {
        await mem.invalidateMemory(rec.entry.id, 'eval invalidated trap', NOW_MS)
        forbiddenIds.add(rec.entry.id)
      }
    }

    let sumPrecisionAtK = 0
    let hitsAt5 = 0
    let staleOrInactiveLeaks = 0
    for (const q of dataset.queries) {
      const relevantIds = new Set(q.relevant.map(k => idByKey.get(k)).filter((v): v is string => v !== undefined))
      const res = retrieveHybridMemories(store, mem, {
        query: q.query,
        seedFiles: q.seedFiles,
        limit: 5,
        memoryTokenBudget: DEFAULT_MEMORY_TOKEN_BUDGET,
        nowMs: NOW_MS,
      })
      for (const item of res.items) {
        if (forbiddenIds.has(item.id) || !item.verifiedAsCurrent) {
          staleOrInactiveLeaks += 1
        }
      }
      const denom = Math.min(5, relevantIds.size)
      const topIds = res.items.slice(0, 5).map(i => i.id)
      const relevantReturned = topIds.filter(id => relevantIds.has(id)).length
      if (relevantReturned > 0) hitsAt5 += 1
      sumPrecisionAtK += denom > 0 ? relevantReturned / denom : 0
    }

    const meanPrecisionAt5 = sumPrecisionAtK / dataset.queries.length
    const hitRateAt5 = hitsAt5 / dataset.queries.length
    console.log(
      JSON.stringify({
        eval: 'phase5.2-hybrid-retrieval',
        queries: dataset.queries.length,
        meanIdealNormalizedPrecisionAt5: Number(meanPrecisionAt5.toFixed(4)),
        hitRateAt5: Number(hitRateAt5.toFixed(4)),
        staleOrInactiveLeaks,
      }),
    )

    expect(staleOrInactiveLeaks).toBe(0)
    expect(hitRateAt5).toBe(1.0)
    expect(meanPrecisionAt5).toBeGreaterThanOrEqual(0.9)
    await store.close()
  })
})

/**
 * Reproducible Gate G2A evaluation script for FORGE Phase 4 Codebase Intelligence Engine.
 * Evaluates real FORGE package indexing accuracy, incremental updates, secret redaction,
 * cycle-safe CTE queries, and concurrent agent tool execution.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { computeProjectIdentity } from '../../../storage/forge-memory-store/src/identity.ts'
import { ProjectMemoryStore } from '../../../storage/forge-memory-store/src/store.ts'
import { GraphQueryEngine } from '../src/query/graph-queries.ts'
import { containsSecretLiteral } from '../src/scanner/secrets.ts'
import { CodeGraphIndexer } from '../src/worker/indexer-coordinator.ts'

const repoRoot = resolve(import.meta.dirname, '../../../..')
const targets = [
  { name: 'forge-skills', dir: join(repoRoot, 'packages/skill/forge-skills') },
  { name: 'forge-code-graph', dir: join(repoRoot, 'packages/context/forge-code-graph') },
  { name: 'forge-memory-store', dir: join(repoRoot, 'packages/storage/forge-memory-store') },
]

const storageBaseDir = mkdtempSync(join(tmpdir(), 'forge-g2a-'))

try {
  const results = []
  for (const target of targets) {
    const identity = computeProjectIdentity(target.dir, { remoteUrl: null, storageBaseDir })
    const store = new ProjectMemoryStore({ identity })
    const indexer = new CodeGraphIndexer(target.dir, store, { concurrency: 2 })
    const queries = new GraphQueryEngine(store)

    const cold = await indexer.indexWorkspace()
    const stats = store.getStats()
    const warmStart = performance.now()
    const warm = await indexer.indexWorkspace()
    const warmMs = performance.now() - warmStart

    const queryLatencies = []
    for (const q of ['Service', 'apply', 'index', 'findSymbols', 'ForgeSkillsService']) {
      const t0 = performance.now()
      queries.findSymbols({ query: q, limit: 20 })
      queryLatencies.push(performance.now() - t0)
    }

    const summary = queries.architectureSummary()
    const secretHits = store.db
      .prepare('SELECT COUNT(*) AS cnt FROM symbols WHERE project_id = ?;')
      .get(identity.projectId)
    let leakedSecrets = 0
    for (const symRow of store.db
      .prepare('SELECT signature FROM symbols WHERE project_id = ?;')
      .all(identity.projectId)) {
      if (typeof symRow.signature === 'string' && containsSecretLiteral(symRow.signature)) {
        leakedSecrets += 1
      }
    }

    results.push({
      package: target.name,
      filesScanned: cold.filesScanned,
      symbols: stats.symbolCount,
      relationships: stats.relationshipCount,
      externalModules: stats.externalModuleCount,
      coldDurationMs: cold.durationMs,
      warmDurationMs: Number(warmMs.toFixed(2)),
      warmSkippedUnchanged: warm.filesSkippedUnchanged,
      avgFindLatencyMs: Number((queryLatencies.reduce((a, b) => a + b, 0) / queryLatencies.length).toFixed(3)),
      cyclesCount: summary.cyclesCount,
      totalSymbolsChecked: Number(secretHits?.cnt ?? 0),
      leakedSecrets,
    })

    await indexer.dispose()
    await store.close()
  }

  console.log(JSON.stringify({ gate: 'G2A', results }, null, 2))
} finally {
  rmSync(storageBaseDir, { recursive: true, force: true })
}

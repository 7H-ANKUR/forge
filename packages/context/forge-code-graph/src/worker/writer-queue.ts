/**
 * Bounded `node:worker_threads` parser pool + serialized single-writer SQLite queue.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Worker, type WorkerOptions } from 'node:worker_threads'
import {
  type GraphCommitBatch,
  type GraphCommitBatchResult,
  type ProjectMemoryStore,
} from '@deepseek-ai/dsh-forge-memory-store'
import { ForgeCodeGraphError } from '../error.ts'
import { extractAstFromSource } from '../extractor/ast-extractor.ts'
import { TreeSitterParserManager } from '../parser/parser-manager.ts'
import type {
  WorkerParseFileJob,
  WorkerParseItemResult,
  WorkerParseRequest,
  WorkerParseResponse,
} from './parse-worker.ts'

export interface WorkerPoolOptions {
  /** Number of worker threads (default `min(4, max(1, cpus - 1))`). Set `0` to force inline parsing. */
  concurrency?: number | undefined
  /** Override offline grammars directory passed to workers. */
  grammarsDir?: string | undefined
}

export interface WorkerSpawnSpec {
  readonly entry: URL
  readonly options: WorkerOptions
}

/**
 * Resolve worker entry deterministically for source vs built execution.
 * - Source runtime (`*.ts`): always bootstrap live `./parse-worker.ts` via `tsx/esm/api` + `tsx/cjs/api`
 *   so tests never silently execute stale compiled `lib/worker.cjs` artifacts.
 * - Built runtime (`*.js`): spawn the adjacent bundled `./worker.cjs` (or `../worker.cjs` from `lib/types/worker/`).
 */
export function resolveWorkerSpawnSpec(moduleUrl: string = import.meta.url): WorkerSpawnSpec {
  if (!moduleUrl.endsWith('.ts')) {
    for (const candidate of [
      new URL('./worker.cjs', moduleUrl),
      new URL('../worker.cjs', moduleUrl),
      new URL('./parse-worker.js', moduleUrl),
    ]) {
      if (existsSync(fileURLToPath(candidate))) {
        return { entry: candidate, options: { execArgv: [] } }
      }
    }
    return { entry: new URL('./worker.cjs', moduleUrl), options: { execArgv: [] } }
  }

  const tsEntry = new URL('./parse-worker.ts', moduleUrl).href
  const bootstrap = [
    `import { register as registerEsm } from ${JSON.stringify(import.meta.resolve('tsx/esm/api'))}`,
    `import { register as registerCjs } from ${JSON.stringify(import.meta.resolve('tsx/cjs/api'))}`,
    'registerCjs()',
    'registerEsm()',
    `await import(${JSON.stringify(tsEntry)})`,
  ].join('\n')
  return {
    entry: new URL(`data:text/javascript,${encodeURIComponent(bootstrap)}`),
    options: { execArgv: [] },
  }
}

interface ActiveWorker {
  readonly worker: Worker
  busy: boolean
}

/**
 * Coordinates AST extraction across a bounded pool of `node:worker_threads`,
 * ensuring all SQLite writes happen separately on the serialized host writer.
 */
export class ParseWorkerPool {
  private readonly targetWorkers: number
  private readonly grammarsDir: string | undefined
  private readonly pool: ActiveWorker[] = []
  private inlineManager: TreeSitterParserManager | undefined
  private disposed = false

  constructor(options?: WorkerPoolOptions) {
    const defaultWorkers = Math.min(4, Math.max(1, availableParallelism() - 1))
    this.targetWorkers = options?.concurrency ?? defaultWorkers
    this.grammarsDir = options?.grammarsDir
  }

  /** Parse `jobs` across worker threads (with cancellation support) and return extracted ASTs. */
  async parseFiles(
    jobs: readonly WorkerParseFileJob[],
    signal?: AbortSignal,
  ): Promise<WorkerParseItemResult[]> {
    if (this.disposed) {
      throw new ForgeCodeGraphError('WORKER_FAILED', 'ParseWorkerPool has been disposed')
    }
    if (signal?.aborted) {
      throw new ForgeCodeGraphError('INDEXING_CANCELLED', 'Indexing aborted before parsing')
    }
    if (jobs.length === 0) return []

    // Small batches (<= 4 files) or explicit concurrency=0 parse quickly in-process without thread startup overhead.
    if (this.targetWorkers <= 0 || jobs.length <= 4) {
      return this.parseInline(jobs, signal)
    }

    const workerCount = Math.min(this.targetWorkers, jobs.length)
    try {
      this.ensurePoolSize(workerCount)
    } catch {
      // Fallback safely if a restricted environment blocks spawning TypeScript worker threads.
      return this.parseInline(jobs, signal)
    }

    const chunkSize = Math.max(1, Math.ceil(jobs.length / workerCount))
    const chunks: WorkerParseFileJob[][] = []
    for (let i = 0; i < jobs.length; i += chunkSize) {
      chunks.push(jobs.slice(i, i + chunkSize))
    }

    const results: WorkerParseItemResult[] = []
    const pendingChunks = [...chunks]

    const runOnWorker = (slot: ActiveWorker, chunk: readonly WorkerParseFileJob[]): Promise<void> => {
      slot.busy = true
      const requestId = randomUUID()
      return new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          slot.worker.off('message', onMessage)
          slot.worker.off('error', onError)
          slot.worker.off('exit', onExit)
          signal?.removeEventListener('abort', onAbort)
          slot.busy = false
        }
        const onMessage = (msg: WorkerParseResponse) => {
          if (msg.requestId !== requestId) return
          cleanup()
          results.push(...msg.results)
          resolve()
        }
        const onError = (err: Error) => {
          cleanup()
          reject(new ForgeCodeGraphError('WORKER_FAILED', `Parse worker error: ${err.message}`, { cause: err }))
        }
        const onExit = (code: number) => {
          cleanup()
          reject(new ForgeCodeGraphError('WORKER_FAILED', `Parse worker exited before responding (code ${code})`))
        }
        const onAbort = () => {
          cleanup()
          reject(new ForgeCodeGraphError('INDEXING_CANCELLED', 'Indexing aborted during worker parsing'))
        }

        if (signal?.aborted) {
          onAbort()
          return
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        slot.worker.on('message', onMessage)
        slot.worker.on('error', onError)
        slot.worker.on('exit', onExit)

        const req: WorkerParseRequest = { type: 'parse', requestId, files: chunk }
        slot.worker.postMessage(req)
      })
    }

    const activeSlots = this.pool.slice(0, workerCount)
    await Promise.all(
      activeSlots.map(async (slot) => {
        while (pendingChunks.length > 0) {
          if (signal?.aborted) {
            throw new ForgeCodeGraphError('INDEXING_CANCELLED', 'Indexing aborted')
          }
          const nextChunk = pendingChunks.shift()
          if (!nextChunk) break
          await runOnWorker(slot, nextChunk)
        }
      }),
    )

    return results
  }

  private async parseInline(
    jobs: readonly WorkerParseFileJob[],
    signal?: AbortSignal,
  ): Promise<WorkerParseItemResult[]> {
    if (!this.inlineManager) {
      this.inlineManager = new TreeSitterParserManager({ grammarsDir: this.grammarsDir })
    }
    const out: WorkerParseItemResult[] = []
    for (const file of jobs) {
      if (signal?.aborted) {
        throw new ForgeCodeGraphError('INDEXING_CANCELLED', 'Indexing aborted')
      }
      try {
        const sourceCode = await readFile(file.absolutePath, 'utf8')
        const ast = await extractAstFromSource(this.inlineManager, {
          relativePath: file.relativePath,
          language: file.language,
          sourceCode,
        })
        out.push({ relativePath: file.relativePath, ok: true, ast })
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        out.push({ relativePath: file.relativePath, ok: false, errorMessage: message })
      }
    }
    return out
  }

  private ensurePoolSize(desired: number): void {
    if (this.pool.length >= desired) return
    const spawnSpec = resolveWorkerSpawnSpec()
    while (this.pool.length < desired) {
      const worker = new Worker(spawnSpec.entry, {
        ...spawnSpec.options,
        workerData: { grammarsDir: this.grammarsDir },
      })
      worker.unref()
      this.pool.push({ worker, busy: false })
    }
  }

  /** Terminate all worker threads and dispose inline WASM resources. */
  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    const workers = this.pool.splice(0, this.pool.length)
    await Promise.all(
      workers.map(async (slot) => {
        try {
          slot.worker.postMessage({ type: 'shutdown' })
        } catch (_postErr: unknown) {
          // Channel may already be closing before terminate.
        }
        try {
          await slot.worker.terminate()
        } catch (_termErr: unknown) {
          // Worker may already have exited; cleanup continues cleanly.
        }
      }),
    )
    if (this.inlineManager) {
      this.inlineManager.dispose()
      this.inlineManager = undefined
    }
  }
}

/**
 * Serializes all SQLite mutations through the single `ProjectMemoryStore` transaction queue.
 */
export class SerializedGraphWriter {
  constructor(private readonly store: ProjectMemoryStore) {}

  async commitBatch(batch: GraphCommitBatch): Promise<GraphCommitBatchResult> {
    return this.store.commitGraphBatch(batch)
  }

  /** Find existing files that depend on any of `targetPaths` so edges stay coherent after renames/deletes. */
  findDependentFilePaths(targetPaths: ReadonlySet<string>): string[] {
    if (targetPaths.size === 0) return []
    const rows = this.store.db
      .prepare(
        `SELECT DISTINCT sf.relative_path AS dep_path, tf.relative_path AS target_path
         FROM relationships r
         JOIN graph_nodes tn ON tn.id = r.target_node_id
         JOIN files tf ON tf.id = tn.file_id
         JOIN files sf ON sf.id = r.source_file_id
         WHERE r.project_id = ?;`,
      )
      .all(this.store.identity.projectId) as Array<{ dep_path: string; target_path: string }>

    const dependents = new Set<string>()
    for (const row of rows) {
      if (targetPaths.has(row.target_path)) {
        dependents.add(row.dep_path)
      }
    }
    return Array.from(dependents)
  }

  /** Find files with unresolved local imports so newly added/renamed files can re-resolve them. */
  findUnresolvedLocalImporterPaths(): string[] {
    const rows = this.store.db
      .prepare(
        `SELECT DISTINCT sf.relative_path AS dep_path
         FROM relationships r
         JOIN graph_nodes tn ON tn.id = r.target_node_id AND tn.node_kind = 'external_module'
         JOIN external_modules em ON em.id = tn.ref_id
         JOIN files sf ON sf.id = r.source_file_id
         WHERE r.project_id = ? AND r.relationship_type = 'IMPORTS' AND em.ecosystem = 'unresolved-local';`,
      )
      .all(this.store.identity.projectId) as Array<{ dep_path: string }>
    return rows.map(r => r.dep_path)
  }
}

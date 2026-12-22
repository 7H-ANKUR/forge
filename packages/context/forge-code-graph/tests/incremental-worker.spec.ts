import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeProjectIdentity } from '@deepseek-ai/dsh-forge-memory-store/src/identity.ts'
import { ProjectMemoryStore } from '@deepseek-ai/dsh-forge-memory-store/src/store.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { ForgeCodeGraphError } from '../src/error.ts'
import { CodeGraphIndexer, ParseWorkerPool, resolveWorkerSpawnSpec } from '../src/worker/index.ts'

const tempDirs: string[] = []
const activeCleanups: Array<() => Promise<void>> = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (activeCleanups.length > 0) {
    const fn = activeCleanups.pop()
    if (fn) await fn()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('forge-code-graph incremental worker & recovery', () => {
  it('indexes via worker pool, skips unchanged files, preserves IDs across rename, updates dependents, and cleans deletions', async () => {
    const base = makeTempDir('forge-inc-')
    const repo = join(base, 'repo')
    const storeBase = join(base, 'store')
    mkdirSync(join(repo, 'src'), { recursive: true })

    writeFileSync(
      join(repo, 'src', 'auth.ts'),
      [
        'export function validateSessionToken(token: string): boolean {',
        '  const trimmed = token.trim()',
        '  return trimmed.startsWith("valid-") && trimmed.length >= 12',
        '}',
      ].join('\n'),
    )
    writeFileSync(
      join(repo, 'src', 'api.ts'),
      [
        "import { validateSessionToken } from './auth'",
        'export function handleRequest(token: string): boolean {',
        '  return validateSessionToken(token)',
        '}',
      ].join('\n'),
    )
    writeFileSync(
      join(repo, 'src', 'extra1.ts'),
      'export function helperOne(v: number): number { return v + 1 }\n',
    )
    writeFileSync(
      join(repo, 'src', 'extra2.ts'),
      'export function helperTwo(v: number): number { return v + 2 }\n',
    )
    writeFileSync(
      join(repo, 'src', 'extra3.ts'),
      'export function helperThree(v: number): number { return v + 3 }\n',
    )

    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: storeBase })
    const store = new ProjectMemoryStore({ identity })
    const indexer = new CodeGraphIndexer(repo, store, { concurrency: 2 })
    activeCleanups.push(async () => {
      await indexer.dispose()
      await store.close()
    })

    // Cold full index (5 files >= worker pool threshold)
    const cold = await indexer.indexWorkspace()
    expect(cold.filesScanned).toBe(5)
    expect(cold.filesAdded).toBe(5)
    expect(cold.filesSkippedUnchanged).toBe(0)

    const authBefore = store.getFileByPath('src/auth.ts')
    expect(authBefore).not.toBeNull()
    const authSymBefore = store.listSymbolsByFileId(authBefore!.id)[0]

    // Second run with zero edits must skip everything
    const noop = await indexer.indexWorkspace()
    expect(noop.filesAdded).toBe(0)
    expect(noop.filesModified).toBe(0)
    expect(noop.filesRenamed).toBe(0)
    expect(noop.filesDeleted).toBe(0)
    expect(noop.filesSkippedUnchanged).toBe(5)

    // Rename auth.ts -> auth-service.ts (>= 64 bytes unique hash) and update api.ts import; also delete extra3.ts and add extra4.ts
    renameSync(join(repo, 'src', 'auth.ts'), join(repo, 'src', 'auth-service.ts'))
    writeFileSync(
      join(repo, 'src', 'api.ts'),
      [
        "import { validateSessionToken } from './auth-service'",
        'export function handleRequest(token: string): boolean {',
        '  return validateSessionToken(token)',
        '}',
      ].join('\n'),
    )
    unlinkSync(join(repo, 'src', 'extra3.ts'))
    writeFileSync(
      join(repo, 'src', 'extra4.ts'),
      'export function helperFour(v: number): number { return v + 4 }\n',
    )

    const delta = await indexer.indexWorkspace()
    expect(delta.filesRenamed).toBe(1)
    expect(delta.filesModified).toBe(1)
    expect(delta.filesAdded).toBe(1)
    expect(delta.filesDeleted).toBe(1)

    const authAfter = store.getFileByPath('src/auth-service.ts')
    expect(authAfter?.id).toBe(authBefore!.id)
    const authSymAfter = store.listSymbolsByFileId(authAfter!.id)[0]
    expect(authSymAfter?.id).toBe(authSymBefore?.id)
    expect(store.getFileByPath('src/auth.ts')).toBeNull()
    expect(store.getFileByPath('src/extra3.ts')).toBeNull()
    expect(store.getFileByPath('src/extra4.ts')).not.toBeNull()
  })

  it('recovers interrupted index jobs cleanly and enforces cancellation via AbortSignal', async () => {
    const base = makeTempDir('forge-cancel-')
    const repo = join(base, 'repo')
    const storeBase = join(base, 'store')
    mkdirSync(join(repo, 'src'), { recursive: true })
    writeFileSync(join(repo, 'src', 'a.ts'), 'export function a(): number { return 1 }\n')

    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: storeBase })
    const store = new ProjectMemoryStore({ identity })
    const indexer = new CodeGraphIndexer(repo, store, { concurrency: 0 })
    activeCleanups.push(async () => {
      await indexer.dispose()
      await store.close()
    })

    // Simulate a previous crashed worker run
    await store.startIndexJob('crashed-job-1')

    const controller = new AbortController()
    controller.abort('user-stop')

    await expect(indexer.indexWorkspace({ signal: controller.signal })).rejects.toThrow(ForgeCodeGraphError)

    const jobs = store.listIndexJobs(5)
    expect(jobs.find(j => j.id === 'crashed-job-1')?.status).toBe('interrupted')
    expect(jobs[0]?.status).toBe('cancelled')

    const okRun = await indexer.indexWorkspace()
    expect(okRun.filesAdded).toBe(1)
    expect(store.listIndexJobs(1)[0]?.status).toBe('completed')
  })

  it('re-resolves unresolved local imports when the target file is added and cleans stale rows on forceFullReindex', async () => {
    const base = makeTempDir('forge-add-reresolve-')
    const repo = join(base, 'repo')
    const storeBase = join(base, 'store')
    mkdirSync(join(repo, 'src'), { recursive: true })

    writeFileSync(
      join(repo, 'src', 'consumer.ts'),
      [
        "import { lateHelper } from './late'",
        'export function useLate(x: number): number {',
        '  return lateHelper(x)',
        '}',
      ].join('\n'),
    )
    writeFileSync(
      join(repo, 'src', 'stale.ts'),
      'export function staleFn(): number { return 0 }\n',
    )

    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: storeBase })
    const store = new ProjectMemoryStore({ identity })
    const indexer = new CodeGraphIndexer(repo, store, { concurrency: 0 })
    activeCleanups.push(async () => {
      await indexer.dispose()
      await store.close()
    })

    await indexer.indexWorkspace()
    const consumerNodeBefore = store.findGraphNodesByLabel('src/consumer.ts', 'file')[0]
    expect(consumerNodeBefore).toBeDefined()
    const relsBefore = store.getOutgoingRelationships(consumerNodeBefore!.id)
    expect(relsBefore.some(r => r.resolutionStatus === 'unresolved')).toBe(true)

    // Now add the missing target file without touching consumer.ts
    writeFileSync(
      join(repo, 'src', 'late.ts'),
      'export function lateHelper(x: number): number { return x * 2 }\n',
    )
    await indexer.indexWorkspace()

    const lateNode = store.findGraphNodesByLabel('src/late.ts', 'file')[0]
    expect(lateNode).toBeDefined()
    const relsAfter = store.getOutgoingRelationships(consumerNodeBefore!.id)
    expect(relsAfter.some(r => r.targetNodeId === lateNode!.id && r.resolutionStatus === 'exact')).toBe(true)
    expect(relsAfter.some(r => r.resolutionStatus === 'unresolved')).toBe(false)

    // Remove stale.ts from disk and verify forceFullReindex removes it from SQLite and reports accurate deletion counts
    unlinkSync(join(repo, 'src', 'stale.ts'))
    const forceSummary = await indexer.indexWorkspace({ forceFullReindex: true })
    expect(forceSummary.filesDeleted).toBe(1)
    expect(store.listIndexJobs(1)[0]?.filesRemoved).toBe(1)
    expect(store.getFileByPath('src/stale.ts')).toBeNull()
    expect(store.getFileByPath('src/consumer.ts')).not.toBeNull()
    expect(store.getFileByPath('src/late.ts')).not.toBeNull()
  })

  it('resolves live parse-worker.ts in source mode instead of prebuilt lib/worker.cjs', () => {
    const spec = resolveWorkerSpawnSpec('file:///repo/packages/context/forge-code-graph/src/worker/writer-queue.ts')
    expect(spec.entry.protocol).toBe('data:')
    const decoded = decodeURIComponent(spec.entry.href)
    expect(decoded).toContain('parse-worker.ts')
    expect(decoded).not.toContain('worker.cjs')
    expect(spec.options.execArgv).toEqual([])
  })

  it('rejects pending parse requests on premature worker exit with code 0 and preserves normal completion', async () => {
    const jobs = Array.from({ length: 5 }, (_, idx) => ({
      relativePath: `src/f${idx}.ts`,
      absolutePath: `/tmp/f${idx}.ts`,
      language: 'typescript' as const,
    }))

    type FakeWorkerSlot = {
      worker: EventEmitter & {
        postMessage: (msg: { type: string; requestId?: string; files?: unknown[] }) => void
        terminate: () => Promise<number>
        unref: () => void
      }
      busy: boolean
    }

    // 1. Premature clean exit (code === 0) without posting a response must reject without hanging
    const failingPool = new ParseWorkerPool({ concurrency: 1 })
    const exitZeroWorker = Object.assign(new EventEmitter(), {
      postMessage(msg: { type: string }) {
        if (msg.type === 'parse') {
          queueMicrotask(() => {
            exitZeroWorker.emit('exit', 0)
          })
        }
      },
      terminate: () => Promise.resolve(0),
      unref: () => {},
    })
    ;(failingPool as unknown as { pool: FakeWorkerSlot[] }).pool.push({
      worker: exitZeroWorker,
      busy: false,
    })

    await expect(failingPool.parseFiles(jobs)).rejects.toThrow(/exited before responding \(code 0\)/)
    await failingPool.dispose()

    // 2. Normal response followed by clean exit must resolve cleanly with no unhandled rejection
    const okPool = new ParseWorkerPool({ concurrency: 1 })
    const okWorker = Object.assign(new EventEmitter(), {
      postMessage(msg: { type: string; requestId?: string }) {
        if (msg.type === 'parse' && msg.requestId) {
          const requestId = msg.requestId
          queueMicrotask(() => {
            okWorker.emit('message', {
              requestId,
              results: jobs.map(j => ({ relativePath: j.relativePath, ok: true })),
            })
            okWorker.emit('exit', 0)
          })
        }
      },
      terminate: () => Promise.resolve(0),
      unref: () => {},
    })
    ;(okPool as unknown as { pool: FakeWorkerSlot[] }).pool.push({
      worker: okWorker,
      busy: false,
    })

    const results = await okPool.parseFiles(jobs)
    expect(results).toHaveLength(5)
    expect(results.every(r => r.ok)).toBe(true)
    await okPool.dispose()
  })
})

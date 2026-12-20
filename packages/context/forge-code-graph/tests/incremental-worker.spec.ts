import { mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeProjectIdentity } from '@deepseek-ai/dsh-forge-memory-store/src/identity.ts'
import { ProjectMemoryStore } from '@deepseek-ai/dsh-forge-memory-store/src/store.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { ForgeCodeGraphError } from '../src/error.ts'
import { CodeGraphIndexer } from '../src/worker/index.ts'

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

    await expect(indexer.indexWorkspace({ signal: controller.signal })).rejects.toThrowError(ForgeCodeGraphError)

    const jobs = store.listIndexJobs(5)
    expect(jobs.find(j => j.id === 'crashed-job-1')?.status).toBe('interrupted')
    expect(jobs[0]?.status).toBe('cancelled')

    const okRun = await indexer.indexWorkspace()
    expect(okRun.filesAdded).toBe(1)
    expect(store.listIndexJobs(1)[0]?.status).toBe('completed')
  })
})

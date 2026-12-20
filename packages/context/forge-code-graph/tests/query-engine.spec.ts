import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeProjectIdentity } from '@deepseek-ai/dsh-forge-memory-store/src/identity.ts'
import { ProjectMemoryStore } from '@deepseek-ai/dsh-forge-memory-store/src/store.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { GraphQueryEngine } from '../src/query/index.ts'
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

describe('forge-code-graph recursive CTE query engine', () => {
  it('handles find, multi-hop deps, impact + test detection, connected/disconnected paths, boundaries, and cyclic graphs safely', async () => {
    const base = makeTempDir('forge-query-')
    const repo = join(base, 'repo')
    const storeBase = join(base, 'store')
    mkdirSync(join(repo, 'src', 'core'), { recursive: true })
    mkdirSync(join(repo, 'src', 'api'), { recursive: true })
    mkdirSync(join(repo, 'tests'), { recursive: true })

    writeFileSync(
      join(repo, 'src', 'core', 'token.ts'),
      'export function validateToken(t: string): boolean { return t.length > 3 }\n',
    )
    writeFileSync(
      join(repo, 'src', 'core', 'auth.ts'),
      [
        "import { validateToken } from './token'",
        "import { auditLog } from './audit'",
        'export function authenticateUser(token: string): boolean {',
        '  auditLog(token)',
        '  return validateToken(token)',
        '}',
      ].join('\n'),
    )
    // Mutual cycle between core/audit.ts <-> core/auth.ts to prove bounded cycle safety
    writeFileSync(
      join(repo, 'src', 'core', 'audit.ts'),
      [
        "import { authenticateUser } from './auth'",
        'export function auditLog(msg: string): number { return typeof authenticateUser === "function" ? msg.length : 0 }',
      ].join('\n'),
    )
    writeFileSync(
      join(repo, 'src', 'api', 'route.ts'),
      [
        "import express from 'express'",
        "import { authenticateUser } from '../core/auth'",
        'export function postLogin(token: string): boolean {',
        '  void express',
        '  return authenticateUser(token)',
        '}',
      ].join('\n'),
    )
    writeFileSync(
      join(repo, 'src', 'isolated.ts'),
      'export function standaloneHelper(): number { return 7 }\n',
    )
    writeFileSync(
      join(repo, 'tests', 'auth.spec.ts'),
      [
        "import { authenticateUser } from '../src/core/auth'",
        'export function testAuth() { return authenticateUser("secret") }',
      ].join('\n'),
    )

    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: storeBase })
    const store = new ProjectMemoryStore({ identity })
    const indexer = new CodeGraphIndexer(repo, store, { concurrency: 2 })
    activeCleanups.push(async () => {
      await indexer.dispose()
      await store.close()
    })

    await indexer.indexWorkspace()
    const queries = new GraphQueryEngine(store)

    const found = queries.findSymbols({ query: 'authenticateUser' })
    expect(found).toHaveLength(1)
    expect(found[0]?.relativePath).toBe('src/core/auth.ts')

    const deps = queries.queryDeps('src/api/route.ts', { maxDepth: 4, maxNodes: 50 })
    expect(deps.externalModules).toContain('express')
    expect(deps.dependencies.map(d => d.label)).toEqual(
      expect.arrayContaining(['src/core/auth.ts', 'src/core/token.ts', 'express']),
    )

    const impact = queries.queryImpact('validateToken', { maxDepth: 4, maxNodes: 50 })
    expect(impact.affectedFiles).toEqual(
      expect.arrayContaining(['src/core/auth.ts', 'src/api/route.ts', 'tests/auth.spec.ts']),
    )
    expect(impact.affectedTests).toContain('tests/auth.spec.ts')

    const connected = queries.queryPath('postLogin', 'validateToken', { maxDepth: 5 })
    expect(connected.found).toBe(true)
    expect(connected.steps.length).toBeGreaterThanOrEqual(2)

    const disconnected = queries.queryPath('postLogin', 'standaloneHelper', { maxDepth: 5 })
    expect(disconnected.found).toBe(false)
    expect(disconnected.steps).toEqual([])

    const cycles = queries.detectCycles(4, 10)
    expect(cycles.length).toBeGreaterThanOrEqual(1)
    expect(cycles[0]?.files).toContain('src/core/auth.ts')
    expect(cycles[0]?.files).toContain('src/core/audit.ts')

    const boundaries = queries.queryBoundaries(10)
    expect(boundaries.map(b => b.moduleDirectory)).toEqual(
      expect.arrayContaining(['src/core', 'src/api', 'tests']),
    )

    const summary = queries.architectureSummary()
    expect(summary.fileCount).toBe(6)
    expect(summary.cyclesCount).toBeGreaterThanOrEqual(1)
    expect(summary.externalDependencies).toContain('express')
  })
})

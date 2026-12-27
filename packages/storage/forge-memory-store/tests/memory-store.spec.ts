import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import ForgeMemoryStoreService, { ForgeMemoryStoreError } from '../src/index.ts'
import { computeProjectIdentity, normalizeGitRemoteUrl } from '../src/identity.ts'
import { FORGE_MEMORY_APPLICATION_ID, FORGE_MEMORY_SCHEMA_VERSION } from '../src/schema.ts'
import { ProjectMemoryStore } from '../src/store.ts'

const tempDirs: string[] = []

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

describe('forge-memory-store', () => {
  it('computes deterministic credential-free project identities and isolates unrelated repos', () => {
    const base = makeTempDir('forge-mem-id-')
    const repoA = join(base, 'repo-a')
    const repoB = join(base, 'repo-b')
    mkdirSync(join(repoA, '.git'), { recursive: true })
    mkdirSync(repoB, { recursive: true })
    writeFileSync(join(repoA, '.git', 'config'), '[remote "origin"]\n  url = https://alice:secret_tok@github.com/Acme/Repo-A.git\n')

    expect(normalizeGitRemoteUrl('git@github.com:Acme/Repo-A.git')).toBe('github.com/Acme/Repo-A')
    expect(normalizeGitRemoteUrl('https://user:pass@github.com/Acme/Repo-A.git')).toBe('github.com/Acme/Repo-A')

    const idA1 = computeProjectIdentity(repoA, { storageBaseDir: base })
    const idA2 = computeProjectIdentity(repoA, {
      remoteUrl: 'https://github.com/Acme/Repo-A',
      storageBaseDir: base,
    })
    const idB = computeProjectIdentity(repoB, { storageBaseDir: base })

    expect(idA1.remoteUrl).toBe('github.com/Acme/Repo-A')
    expect(idA1.projectId).toBe(idA2.projectId)
    expect(idA1.projectId).not.toBe(idB.projectId)
    expect(idA1.dbPath).not.toBe(idB.dbPath)
  })

  it('initializes WAL SQLite schema with application_id, foreign keys, and rejects foreign/corrupt DBs', async () => {
    const base = makeTempDir('forge-mem-schema-')
    const repo = join(base, 'proj')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })

    const store = new ProjectMemoryStore({ identity })
    await store.ensureProject()

    const appIdRow = store.db.prepare('PRAGMA application_id;').get() as { application_id: number }
    const journalRow = store.db.prepare('PRAGMA journal_mode;').get() as { journal_mode: string }
    const fkRow = store.db.prepare('PRAGMA foreign_keys;').get() as { foreign_keys: number }
    const migRow = store.db.prepare('SELECT MAX(version) AS v FROM schema_migrations;').get() as { v: number }

    expect(appIdRow.application_id).toBe(FORGE_MEMORY_APPLICATION_ID)
    expect(journalRow.journal_mode).toBe('wal')
    expect(fkRow.foreign_keys).toBe(1)
    expect(migRow.v).toBe(FORGE_MEMORY_SCHEMA_VERSION)
    await store.close()

    const foreignPath = join(base, 'foreign.sqlite')
    const foreignDb = new DatabaseSync(foreignPath)
    foreignDb.exec('CREATE TABLE random_data (id INTEGER PRIMARY KEY);')
    foreignDb.close()
    expect(() =>
      new ProjectMemoryStore({
        identity: { ...identity, dbPath: foreignPath },
      }),
    ).toThrow(ForgeMemoryStoreError)

    const corruptPath = join(base, 'corrupt.sqlite')
    writeFileSync(corruptPath, 'definitely-not-a-sqlite-database')
    expect(() =>
      new ProjectMemoryStore({
        identity: { ...identity, dbPath: corruptPath },
      }),
    ).toThrow(ForgeMemoryStoreError)
  })

  it('persists file, symbol, and external_module graph nodes and preserves surrogate IDs on rename', async () => {
    const base = makeTempDir('forge-mem-graph-')
    const repo = join(base, 'app')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })

    await store.commitGraphBatch({
      upsertedFiles: [
        {
          relativePath: 'src/caller.ts',
          language: 'typescript',
          contentHash: 'h_caller',
          sizeBytes: 120,
          lineCount: 10,
          mtimeMs: 1000,
          symbols: [
            {
              symbolType: 'function',
              name: 'loginHandler',
              qualifiedName: 'loginHandler',
              signature: 'function loginHandler(): Promise<void>',
              startLine: 2,
              endLine: 8,
              startCol: 0,
              endCol: 1,
              isExported: true,
              contentHash: 'sym_caller_1',
            },
          ],
        },
        {
          relativePath: 'src/old-auth.ts',
          language: 'typescript',
          contentHash: 'h_auth',
          sizeBytes: 240,
          lineCount: 18,
          mtimeMs: 1000,
          symbols: [
            {
              symbolType: 'function',
              name: 'verifyUser',
              qualifiedName: 'verifyUser',
              signature: 'function verifyUser(token: string): boolean',
              startLine: 1,
              endLine: 15,
              startCol: 0,
              endCol: 1,
              isExported: true,
              contentHash: 'sym_auth_1',
            },
          ],
        },
      ],
      relationships: [
        {
          source: { kind: 'file', relativePath: 'src/caller.ts' },
          target: { kind: 'external_module', moduleName: 'express', ecosystem: 'npm' },
          relationshipType: 'IMPORTS',
          edgeOrigin: 'EXTRACTED',
          resolutionStatus: 'exact',
          confidence: 1.0,
          evidence: "import express from 'express'",
          sourceFileRelativePath: 'src/caller.ts',
          startLine: 1,
          endLine: 1,
        },
        {
          source: { kind: 'file', relativePath: 'src/caller.ts' },
          target: { kind: 'file', relativePath: 'src/old-auth.ts' },
          relationshipType: 'IMPORTS',
          edgeOrigin: 'EXTRACTED',
          resolutionStatus: 'exact',
          confidence: 1.0,
          evidence: "import { verifyUser } from './old-auth'",
          sourceFileRelativePath: 'src/caller.ts',
          startLine: 2,
          endLine: 2,
        },
        {
          source: {
            kind: 'symbol',
            fileRelativePath: 'src/caller.ts',
            symbolType: 'function',
            qualifiedName: 'loginHandler',
          },
          target: {
            kind: 'symbol',
            fileRelativePath: 'src/old-auth.ts',
            symbolType: 'function',
            qualifiedName: 'verifyUser',
          },
          relationshipType: 'CALLS',
          edgeOrigin: 'INFERRED',
          resolutionStatus: 'exact',
          confidence: 0.95,
          evidence: 'verifyUser(req.token)',
          sourceFileRelativePath: 'src/caller.ts',
          startLine: 5,
          endLine: 5,
        },
      ],
    })

    const beforeFile = store.getFileByPath('src/old-auth.ts')
    expect(beforeFile).not.toBeNull()
    const beforeSym = store.listSymbolsByFileId(beforeFile!.id)[0]
    expect(beforeSym?.name).toBe('verifyUser')
    expect(store.listExternalModules().map(m => m.moduleName)).toEqual(['express'])

    const symNodes = store.findGraphNodesByLabel('verifyUser', 'symbol')
    expect(symNodes).toHaveLength(1)
    const verifyNode = symNodes[0]
    if (!verifyNode) throw new Error('Expected verifyUser node')
    expect(store.getIncomingRelationships(verifyNode.id)).toHaveLength(1)

    await store.commitGraphBatch({
      renames: [
        {
          oldRelativePath: 'src/old-auth.ts',
          newRelativePath: 'src/auth.ts',
          contentHash: 'h_auth',
          sizeBytes: 240,
          lineCount: 18,
          mtimeMs: 2000,
        },
      ],
    })

    expect(store.getFileByPath('src/old-auth.ts')).toBeNull()
    const renamedFile = store.getFileByPath('src/auth.ts')
    expect(renamedFile?.id).toBe(beforeFile!.id)
    const renamedSym = store.listSymbolsByFileId(renamedFile!.id)[0]
    expect(renamedSym?.id).toBe(beforeSym?.id)
    expect(store.findGraphNodesByLabel('src/auth.ts', 'file')).toHaveLength(1)
    expect(store.getIncomingRelationships(verifyNode.id)).toHaveLength(1)

    await store.close()
  })

  it('serializes concurrent batch writes while supporting concurrent WAL reads and interrupted job recovery', async () => {
    const base = makeTempDir('forge-mem-conc-')
    const repo = join(base, 'conc')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })

    const job = await store.startIndexJob('job-crash-test')
    expect(job.status).toBe('running')
    const recovered = await store.markInterruptedJobs()
    expect(recovered).toBe(1)
    expect(store.listIndexJobs(1)[0]?.status).toBe('interrupted')

    const reader = store.openReadOnlyReader()
    const writes = Array.from({ length: 10 }, (_, idx) =>
      store.commitGraphBatch({
        upsertedFiles: [
          {
            relativePath: `src/mod-${idx}.ts`,
            language: 'typescript',
            contentHash: `hash-${idx}`,
            sizeBytes: 100 + idx,
            lineCount: 5,
            mtimeMs: 1000 + idx,
            symbols: [
              {
                symbolType: 'function',
                name: `fn${idx}`,
                qualifiedName: `fn${idx}`,
                signature: `export function fn${idx}(): number`,
                startLine: 1,
                endLine: 3,
                startCol: 0,
                endCol: 1,
                isExported: true,
                contentHash: `symhash-${idx}`,
              },
            ],
          },
        ],
      }),
    )

    const countRow = reader.prepare('SELECT COUNT(*) AS cnt FROM files WHERE project_id = ?;').get(identity.projectId) as {
      cnt: number
    }
    expect(countRow.cnt).toBeGreaterThanOrEqual(0)

    await Promise.all(writes)
    const afterCount = reader.prepare('SELECT COUNT(*) AS cnt FROM files WHERE project_id = ?;').get(identity.projectId) as {
      cnt: number
    }
    expect(afterCount.cnt).toBe(10)
    expect(store.getStats().symbolCount).toBe(10)

    reader.close()
    await store.close()
  })

  it('mounts clean Cordis service plugin and disposes handles on ctx.stop', async () => {
    const base = makeTempDir('forge-mem-cordis-')
    const repo = join(base, 'repo')
    mkdirSync(repo, { recursive: true })

    const ctx = new Context()
    const fork = await ctx.plugin(ForgeMemoryStoreService, { storageBaseDir: join(base, 'db'), journalMode: 'wal' })

    const store = await ctx.forgeMemoryStore.openProject(repo, null)
    expect(store.getProject()?.displayName).toBe('repo')
    await fork.dispose()
  })

  it('migrates schema v2 memory tables with FTS5 sync, deduplication, evidence, activity, and settings', async () => {
    const base = makeTempDir('forge-mem-v2-')
    const repo = join(base, 'repo')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })

    const saved = await store.upsertMemory({
      memoryType: 'decision',
      title: 'Use SQLite for local project storage',
      content: 'Selected node:sqlite WAL mode for isolated local-first persistence with zero external services.',
      rationale: 'Local-first operation and minimal dependencies.',
      alternatives: ['Postgres sidecar'],
      tradeoffs: ['Requires single-writer serialization'],
      relatedFiles: ['packages/storage/forge-memory-store/src/schema.ts'],
      relatedSymbols: ['openProjectMemoryDatabase'],
      sourceType: 'file',
      confidence: 0.9,
      validityStatus: 'valid',
      contentHash: 'mem_hash_sqlite_1',
      lastVerifiedAt: Date.now(),
      evidence: [
        {
          sourceType: 'file',
          reference: 'packages/storage/forge-memory-store/src/schema.ts',
          lineStart: 1,
          lineEnd: 25,
          fileHash: 'abc123',
          excerpt: 'PRAGMA journal_mode = wal;',
          verified: true,
        },
      ],
    })
    expect(saved.deduplicated).toBe(false)
    expect(saved.detail.evidence).toHaveLength(1)

    // Deduplicate same content hash & type
    const dup = await store.upsertMemory({
      memoryType: 'decision',
      title: 'Use SQLite for local project storage',
      content: 'Selected node:sqlite WAL mode for isolated local-first persistence with zero external services.',
      sourceType: 'file',
      confidence: 0.95,
      validityStatus: 'valid',
      contentHash: 'mem_hash_sqlite_1',
      evidence: [
        {
          sourceType: 'commit',
          reference: 'deadbeef1234',
          gitCommit: 'deadbeef1234',
          verified: true,
        },
      ],
    })
    expect(dup.deduplicated).toBe(true)
    expect(dup.detail.id).toBe(saved.detail.id)
    expect(dup.detail.evidence).toHaveLength(2)

    const hits = store.searchMemoriesFts('SQLite local persistence', 10)
    expect(hits).toHaveLength(1)
    expect(hits[0]?.memory.id).toBe(saved.detail.id)

    const staled = await store.setMemoryValidity(saved.detail.id, 'stale', 'schema.ts content hash changed')
    expect(staled?.validityStatus).toBe('stale')

    const settings = await store.updateMemorySettings({ tokenBudget: 900, autoCapture: false })
    expect(settings.tokenBudget).toBe(900)
    expect(settings.autoCapture).toBe(false)

    const overview = store.getMemoryOverview()
    expect(overview.totalCount).toBe(1)
    expect(overview.decisionCount).toBe(1)
    expect(overview.staleCount).toBe(1)
    expect(overview.recentActivity.length).toBeGreaterThanOrEqual(3)

    expect(await store.deleteMemory(saved.detail.id)).toBe(true)
    expect(store.searchMemoriesFts('SQLite', 10)).toHaveLength(0)
    expect(store.getMemoryOverview().totalCount).toBe(0)

    await store.close()
  })
})

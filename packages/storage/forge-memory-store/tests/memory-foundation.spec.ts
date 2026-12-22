import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import ForgeMemoryStoreService, {
  FORGE_MEMORY_APPLICATION_ID,
  FORGE_MEMORY_SCHEMA_VERSION,
  ForgeMemoryStoreError,
  ProjectMemoryRepository,
  computeMemoryFingerprint,
  computeShannonEntropy,
  scanMemoryTextForSecrets,
  type CreateMemoryEntryInput,
} from '../src/index.ts'
import { computeProjectIdentity } from '../src/identity.ts'
import { ProjectMemoryStore } from '../src/store.ts'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function createV1Database(dbPath: string, projectId: string, rootPath: string): void {
  const db = new DatabaseSync(dbPath)
  const now = 1_700_000_000_000
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA application_id = ${FORGE_MEMORY_APPLICATION_ID};

    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL,
      description TEXT NOT NULL
    );
    INSERT INTO schema_migrations (version, applied_at, description)
    VALUES (1, ${now}, 'Initialize Phase 4 graph tables');

    CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      root_path TEXT NOT NULL,
      remote_url TEXT,
      display_name TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE files (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      relative_path TEXT NOT NULL,
      language TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      line_count INTEGER NOT NULL,
      mtime_ms INTEGER NOT NULL,
      indexed_at INTEGER NOT NULL,
      UNIQUE(project_id, relative_path)
    );

    CREATE TABLE symbols (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      symbol_type TEXT NOT NULL,
      name TEXT NOT NULL,
      qualified_name TEXT NOT NULL,
      signature TEXT NOT NULL,
      start_line INTEGER NOT NULL,
      end_line INTEGER NOT NULL,
      start_col INTEGER NOT NULL,
      end_col INTEGER NOT NULL,
      is_exported INTEGER NOT NULL DEFAULT 0,
      content_hash TEXT NOT NULL,
      UNIQUE(project_id, file_id, symbol_type, qualified_name)
    );

    CREATE TABLE external_modules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      module_name TEXT NOT NULL,
      ecosystem TEXT NOT NULL,
      UNIQUE(project_id, module_name, ecosystem)
    );

    CREATE TABLE graph_nodes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      node_kind TEXT NOT NULL CHECK (node_kind IN ('file', 'symbol', 'external_module')),
      ref_id TEXT NOT NULL,
      label TEXT NOT NULL,
      file_id TEXT REFERENCES files(id) ON DELETE CASCADE,
      UNIQUE(project_id, node_kind, ref_id)
    );

    CREATE TABLE relationships (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
      target_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
      relationship_type TEXT NOT NULL,
      edge_origin TEXT NOT NULL CHECK (edge_origin IN ('EXTRACTED', 'INFERRED')),
      resolution_status TEXT NOT NULL CHECK (resolution_status IN ('exact', 'heuristic', 'unresolved', 'ambiguous')),
      confidence REAL NOT NULL,
      evidence TEXT NOT NULL,
      source_file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      start_line INTEGER NOT NULL,
      end_line INTEGER NOT NULL
    );

    CREATE TABLE index_jobs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'cancelled', 'interrupted')),
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      files_scanned INTEGER NOT NULL DEFAULT 0,
      files_indexed INTEGER NOT NULL DEFAULT 0,
      files_removed INTEGER NOT NULL DEFAULT 0,
      error_message TEXT
    );

    CREATE TABLE index_versions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      schema_version INTEGER NOT NULL,
      parser_version TEXT NOT NULL,
      git_head TEXT,
      file_count INTEGER NOT NULL,
      symbol_count INTEGER NOT NULL,
      relationship_count INTEGER NOT NULL,
      recorded_at INTEGER NOT NULL
    );
  `)
  db.prepare(
    'INSERT INTO projects (id, root_path, remote_url, display_name, schema_version, created_at, updated_at) VALUES (?, ?, NULL, ?, 1, ?, ?);',
  ).run(projectId, rootPath, 'legacy-proj', now, now)
  db.prepare(
    'INSERT INTO files (id, project_id, relative_path, language, content_hash, size_bytes, line_count, mtime_ms, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);',
  ).run('file:legacy-1', projectId, 'src/auth.ts', 'typescript', 'abc123def456', 128, 12, now, now)
  db.prepare(
    'INSERT INTO symbols (id, project_id, file_id, symbol_type, name, qualified_name, signature, start_line, end_line, start_col, end_col, is_exported, content_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);',
  ).run(
    'sym:legacy-1',
    projectId,
    'file:legacy-1',
    'function',
    'verifyToken',
    'verifyToken',
    'export function verifyToken(token: string): boolean',
    1,
    10,
    0,
    1,
    1,
    'symhash1234',
  )
  db.close()
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('forge-memory-store Phase 5.1 persistent memory foundation', () => {
  it('safely upgrades a populated v1 memory.sqlite database to v2 while preserving Phase 4 graph rows', async () => {
    const base = makeTempDir('forge-mem-mig-')
    const repo = join(base, 'legacy-proj')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    mkdirSync(join(base, 'projects', identity.projectId), { recursive: true })

    createV1Database(identity.dbPath, identity.projectId, identity.canonicalRoot)

    const store = new ProjectMemoryStore({ identity })
    const migRow = store.db.prepare('SELECT MAX(version) AS v FROM schema_migrations;').get() as { v: number }
    expect(migRow.v).toBe(FORGE_MEMORY_SCHEMA_VERSION)
    expect(migRow.v).toBe(2)

    // Phase 4 rows must remain intact after upgrade
    expect(store.getProject()?.schemaVersion).toBe(2)
    expect(store.getFileByPath('src/auth.ts')?.id).toBe('file:legacy-1')
    expect(store.listSymbolsByFileId('file:legacy-1')[0]?.name).toBe('verifyToken')

    // Re-opening must be idempotent
    await store.close()
    const reopened = new ProjectMemoryStore({ identity })
    const migrations = reopened.db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC;').all() as Array<{ version: number }>
    expect(migrations.map(m => m.version)).toEqual([1, 2])
    expect(reopened.getFileByPath('src/auth.ts')?.id).toBe('file:legacy-1')
    await reopened.close()
  })

  it('rejects databases claiming an unsupported future schema version', () => {
    const base = makeTempDir('forge-mem-future-')
    const repo = join(base, 'future')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    mkdirSync(join(base, 'projects', identity.projectId), { recursive: true })

    const db = new DatabaseSync(identity.dbPath)
    db.exec(`
      PRAGMA application_id = ${FORGE_MEMORY_APPLICATION_ID};
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL, description TEXT NOT NULL);
      INSERT INTO schema_migrations VALUES (99, 0, 'future');
    `)
    db.close()

    expect(() => new ProjectMemoryStore({ identity })).toThrow(ForgeMemoryStoreError)
  })

  it('stores semantic, decision, and episodic memories backed by all four evidence sources and searches via FTS5', async () => {
    const base = makeTempDir('forge-mem-cats-')
    const repo = join(base, 'app')
    mkdirSync(repo, { recursive: true })
    const ctx = new Context()
    const fork = await ctx.plugin(ForgeMemoryStoreService, { storageBaseDir: base })
    const memory = await ctx.forgeMemoryStore.openMemoryRepository(repo, null)

    const semantic = await memory.recordMemory({
      category: 'semantic',
      title: 'Token verification entry point',
      content: 'verifyToken validates incoming session JWT signatures inside src/auth.ts.',
      summary: 'Auth verification entry point',
      scopeKey: 'module:src/auth',
      confidence: 0.95,
      tags: ['auth', 'security'],
      provenance: { actor: 'agent-with-evidence', sessionId: 'sess-1', turn: 2, toolName: 'read_file' },
      evidence: [
        {
          sourceType: 'file',
          sourceRef: 'src/auth.ts',
          excerpt: 'export function verifyToken(token: string): boolean',
          lineStart: 1,
          lineEnd: 10,
          expectedContentHash: '0123456789abcdef',
        },
      ],
    })
    expect(semantic.status).toBe('created')
    expect(semantic.entry.originKind).toBe('file')
    expect(semantic.entry.evidence).toHaveLength(1)

    const decision = await memory.recordMemory({
      category: 'decision',
      title: 'Prefer WAL mode for concurrent reads',
      content: 'Keep memory.sqlite in WAL journal mode so graph queries never block writer commits.',
      scopeKey: 'architecture:storage',
      confidence: 1.0,
      tags: ['sqlite', 'wal'],
      provenance: { actor: 'user', sessionId: 'sess-1', turn: 3 },
      evidence: [
        {
          sourceType: 'user',
          sourceRef: 'user-msg:u-3',
          excerpt: 'Always keep memory.sqlite in WAL mode for concurrent reads.',
        },
        {
          sourceType: 'commit',
          sourceRef: 'a1b2c3d4e5f6',
          excerpt: 'Enable WAL journal_mode default',
        },
      ],
    })
    expect(decision.status).toBe('created')
    expect(decision.entry.evidence).toHaveLength(2)

    const episodic = await memory.recordMemory({
      category: 'episodic',
      title: 'Fixed nested gitignore symlink leak',
      content: 'Added parent-segment .gitignore loading before evaluating in-repo symlink target ignores.',
      scopeKey: 'module:scanner',
      confidence: 0.9,
      provenance: { actor: 'system', sessionId: 'sess-2', turn: 4 },
      evidence: [
        {
          sourceType: 'event',
          sourceRef: 'session:sess-2/event:42',
          excerpt: 'verify-junctions passed with leakedNestedIgnoredTarget=false',
        },
      ],
    })
    expect(episodic.status).toBe('created')

    // FTS5 porter stemming should match "authenticating" / "validating"
    const searchHits = memory.searchMemories('validating signatures')
    expect(searchHits.map(h => h.entry.id)).toContain(semantic.entry.id)

    const decisionList = memory.listMemories({ category: 'decision', sourceType: 'commit' })
    expect(decisionList.map(e => e.id)).toEqual([decision.entry.id])

    const stats = memory.getMemoryStats()
    expect(stats.totalEntries).toBe(3)
    expect(stats.activeEntries).toBe(3)
    expect(stats.evidenceCount).toBe(4)
    expect(stats.byCategory).toEqual({ semantic: 1, decision: 1, episodic: 1 })

    // Verify FTS5 stays clean when deleting a memory entry
    expect(await memory.deleteMemory(episodic.entry.id)).toBe(true)
    expect(memory.searchMemories('nested gitignore')).toHaveLength(0)

    await fork.dispose()
  })

  it('rejects unverified model-generated statements, invalid sources, path traversal, and missing user excerpts', async () => {
    const base = makeTempDir('forge-mem-unverified-')
    const repo = join(base, 'repo')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })
    const memory = new ProjectMemoryRepository(store)

    const baseInput = {
      category: 'semantic' as const,
      title: 'Claim',
      content: 'Some unverified statement about authentication flow.',
      provenance: { actor: 'agent-with-evidence' as const },
    }

    // Empty evidence list
    await expect(
      memory.recordMemory({ ...baseInput, evidence: [] }),
    ).rejects.toThrow(ForgeMemoryStoreError)

    // Disallowed model-only source type
    await expect(
      memory.recordMemory({
        ...baseInput,
        evidence: [{ sourceType: 'model' as 'file', sourceRef: 'llm:guess' }],
      }),
    ).rejects.toThrow(/Unsupported or unverified memory evidence source/)

    // Disallowed provenance actor
    await expect(
      memory.recordMemory({
        ...baseInput,
        provenance: { actor: 'model-only' as 'user' },
        evidence: [{ sourceType: 'event', sourceRef: 'ev:1' }],
      }),
    ).rejects.toThrow(/Unverified model-only statements/)

    // Path traversal & absolute file path
    await expect(
      memory.recordMemory({
        ...baseInput,
        evidence: [{ sourceType: 'file', sourceRef: '../../etc/passwd' }],
      }),
    ).rejects.toThrow(/traverse outside/)
    await expect(
      memory.recordMemory({
        ...baseInput,
        evidence: [{ sourceType: 'file', sourceRef: '/etc/passwd' }],
      }),
    ).rejects.toThrow(/repository-relative/)

    // Invalid commit SHA
    await expect(
      memory.recordMemory({
        ...baseInput,
        evidence: [{ sourceType: 'commit', sourceRef: 'not-a-sha' }],
      }),
    ).rejects.toThrow(/hexadecimal Git commit SHA/)

    // Missing excerpt on explicit user statement
    await expect(
      memory.recordMemory({
        ...baseInput,
        evidence: [{ sourceType: 'user', sourceRef: 'user-msg:1' }],
      }),
    ).rejects.toThrow(/non-empty excerpt/)

    // SQLite CHECK constraint must also reject direct unverified source inserts
    await store.ensureProject()
    expect(() => {
      store.db.prepare(
        `INSERT INTO memory_entries (
           id, project_id, category, title, content, scope_key, fingerprint, confidence,
           validity_status, staleness_state, origin_kind, provenance_json, tags_json, created_at, updated_at
         ) VALUES ('mem:bad', ?, 'semantic', 't', 'c', 'project', 'fp', 0.5, 'active', 'fresh', 'model', '{}', '[]', 0, 0);`,
      ).run(identity.projectId)
    }).toThrow()

    expect(memory.getMemoryStats().totalEntries).toBe(0)
    await store.close()
  })

  it('detects active duplicates, optionally merges distinct evidence, and allows re-recording after supersede', async () => {
    const base = makeTempDir('forge-mem-dup-')
    const repo = join(base, 'repo')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })
    const memory = new ProjectMemoryRepository(store)

    const input: CreateMemoryEntryInput = {
      category: 'decision',
      title: 'Use SQLite FTS5',
      content: 'Use SQLite FTS5 with porter unicode61 tokenizer for project memory search.',
      scopeKey: 'storage:search',
      provenance: { actor: 'user' },
      evidence: [{ sourceType: 'user', sourceRef: 'msg:1', excerpt: 'Use FTS5 with porter tokenizer.' }],
    }

    const first = await memory.recordMemory(input)
    expect(first.status).toBe('created')

    // Normalized whitespace/casing/trailing punctuation matches as duplicate
    const dup = await memory.recordMemory({
      ...input,
      content: '  use sqlite fts5 with porter unicode61 tokenizer for project memory search!  ',
      mergeEvidenceOnDuplicate: true,
      evidence: [{ sourceType: 'commit', sourceRef: 'deadbeef1234', excerpt: 'Add FTS5 table' }],
    })
    expect(dup.status).toBe('duplicate')
    expect(dup.matchedBy).toBe('fingerprint')
    expect(dup.entry.id).toBe(first.entry.id)
    expect(dup.evidenceAdded).toBe(1)
    expect(dup.entry.evidence).toHaveLength(2)

    expect(memory.findDuplicate({ category: 'decision', content: input.content, scopeKey: input.scopeKey })?.id).toBe(first.entry.id)
    expect(computeMemoryFingerprint('decision', input.content, input.scopeKey)).toBe(first.entry.fingerprint)

    // Superseding marks old row inactive and links superseded_by_id, permitting the same fingerprint again
    const replacement = await memory.supersedeMemory(first.entry.id, {
      ...input,
      evidence: [{ sourceType: 'commit', sourceRef: 'feedface5678', excerpt: 'Re-verified FTS5 config' }],
    })
    expect(replacement.id).not.toBe(first.entry.id)
    const oldAfter = memory.getMemoryById(first.entry.id)
    expect(oldAfter?.validityStatus).toBe('superseded')
    expect(oldAfter?.supersededById).toBe(replacement.id)
    expect(memory.getMemoryStats().activeEntries).toBe(1)
    expect(memory.getMemoryStats().supersededEntries).toBe(1)

    await store.close()
  })

  it('rejects secret patterns, high-entropy tokens, and sensitive file paths without echoing secrets', async () => {
    const base = makeTempDir('forge-mem-sec-')
    const repo = join(base, 'repo')
    mkdirSync(repo, { recursive: true })
    const identity = computeProjectIdentity(repo, { remoteUrl: null, storageBaseDir: base })
    const store = new ProjectMemoryStore({ identity })
    const memory = new ProjectMemoryRepository(store)

    const fakeOpenAi = 'sk-proj-TestKey1234567890abcdefXYZ'
    const fakeHighEntropy = 'r9K2mP7xQ4vL8nW3zB6cJ1fH5tY0dG'
    const fakeUri = 'postgres://admin:SuperSecretPass99@db.internal:5432/prod'

    expect(computeShannonEntropy(fakeHighEntropy)).toBeGreaterThan(4.0)
    expect(scanMemoryTextForSecrets(`token=${fakeHighEntropy}`, 'content').some(f => f.kind === 'high_entropy')).toBe(true)

    // Pattern-matched API key must throw without leaking the key string
    let patternErr: unknown
    try {
      await memory.recordMemory({
        category: 'semantic',
        title: 'API key note',
        content: `Configured with ${fakeOpenAi}`,
        provenance: { actor: 'user' },
        evidence: [{ sourceType: 'user', sourceRef: 'msg:1', excerpt: 'Stored key note' }],
      })
    } catch (err: unknown) {
      patternErr = err
    }
    expect(patternErr).toBeInstanceOf(ForgeMemoryStoreError)
    expect((patternErr as ForgeMemoryStoreError).code).toBe('SECRET_DETECTED')
    expect((patternErr as Error).message).not.toContain(fakeOpenAi)

    // High-entropy opaque token must be rejected without echoing
    let entropyErr: unknown
    try {
      await memory.recordMemory({
        category: 'semantic',
        title: 'Opaque secret',
        content: `Opaque value is ${fakeHighEntropy}`,
        provenance: { actor: 'user' },
        evidence: [{ sourceType: 'user', sourceRef: 'msg:2', excerpt: 'Some note' }],
      })
    } catch (err: unknown) {
      entropyErr = err
    }
    expect(entropyErr).toBeInstanceOf(ForgeMemoryStoreError)
    expect((entropyErr as ForgeMemoryStoreError).code).toBe('SECRET_DETECTED')
    expect((entropyErr as Error).message).not.toContain(fakeHighEntropy)

    // URI credentials in evidence excerpt must be rejected
    await expect(
      memory.recordMemory({
        category: 'semantic',
        title: 'DB config',
        content: 'Connects to production postgres database.',
        provenance: { actor: 'user' },
        evidence: [{ sourceType: 'user', sourceRef: 'msg:3', excerpt: fakeUri }],
      }),
    ).rejects.toThrow(ForgeMemoryStoreError)

    // Sensitive file path reference must be rejected
    await expect(
      memory.recordMemory({
        category: 'semantic',
        title: 'Env file',
        content: 'Stores environment configuration values.',
        provenance: { actor: 'agent-with-evidence' },
        evidence: [{ sourceType: 'file', sourceRef: '.env.production' }],
      }),
    ).rejects.toThrow(/sensitive credential/)

    // Normal prose, file paths, and commit SHAs must NOT trigger false positives
    const clean = await memory.recordMemory({
      category: 'semantic',
      title: 'Normal architecture note',
      content: 'The module src/scanner/file-walker.ts validates canonical root containment before reading files.',
      provenance: { actor: 'agent-with-evidence' },
      evidence: [
        {
          sourceType: 'file',
          sourceRef: 'src/scanner/file-walker.ts',
          expectedContentHash: 'a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6',
        },
        {
          sourceType: 'commit',
          sourceRef: 'a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6',
        },
      ],
    })
    expect(clean.status).toBe('created')
    await store.close()
  })

  it('tracks staleness and invalidation transitions and enforces strict project isolation with cascade FTS cleanup', async () => {
    const base = makeTempDir('forge-mem-iso-')
    const repoA = join(base, 'repo-a')
    const repoB = join(base, 'repo-b')
    mkdirSync(repoA, { recursive: true })
    mkdirSync(repoB, { recursive: true })
    writeFileSync(join(repoA, 'a.ts'), 'export const a = 1\n')
    writeFileSync(join(repoB, 'b.ts'), 'export const b = 2\n')

    const idA = computeProjectIdentity(repoA, { remoteUrl: null, storageBaseDir: base })
    const idB = computeProjectIdentity(repoB, { remoteUrl: null, storageBaseDir: base })
    const storeA = new ProjectMemoryStore({ identity: idA })
    const storeB = new ProjectMemoryStore({ identity: idB })
    const memA = new ProjectMemoryRepository(storeA)
    const memB = new ProjectMemoryRepository(storeB)

    const entryA = await memA.recordMemory({
      category: 'semantic',
      title: 'Repo A auth contract',
      content: 'Repo A validates tokens using src/auth.ts.',
      provenance: { actor: 'agent-with-evidence' },
      evidence: [{ sourceType: 'file', sourceRef: 'src/auth.ts', lineStart: 1, lineEnd: 5 }],
    })

    // Cross-project guard on write must reject
    await expect(
      memB.recordMemory({
        projectId: idA.projectId,
        category: 'semantic',
        title: 'Wrong project',
        content: 'Should not write into project B using project A id.',
        provenance: { actor: 'user' },
        evidence: [{ sourceType: 'user', sourceRef: 'msg:1', excerpt: 'test' }],
      }),
    ).rejects.toThrow(/targeted project/)

    // Project B cannot see Project A entries
    expect(memB.getMemoryById(entryA.entry.id)).toBeNull()
    expect(memB.listMemories()).toHaveLength(0)
    expect(memB.searchMemories('auth')).toHaveLength(0)

    // Mark stale by source file change, then re-verify fresh, then invalidate
    const staleCount = await memA.markStalenessBySource('file', 'src/auth.ts', 'file hash changed', 2000)
    expect(staleCount).toBe(1)
    expect(memA.getMemoryById(entryA.entry.id)?.stalenessState).toBe('stale')
    expect(memA.getMemoryById(entryA.entry.id)?.staleReason).toBe('file hash changed')
    expect(memA.getMemoryStats().staleEntries).toBe(1)

    const fresh = await memA.markFresh(entryA.entry.id, 3000)
    expect(fresh.stalenessState).toBe('fresh')
    expect(fresh.staleReason).toBeNull()
    expect(fresh.verifiedAt).toBe(3000)

    const invalidated = await memA.invalidateMemory(entryA.entry.id, 'auth module replaced', 4000)
    expect(invalidated.validityStatus).toBe('invalidated')
    expect(invalidated.invalidatedReason).toBe('auth module replaced')
    expect(memA.searchMemories('auth')).toHaveLength(0)
    expect(memA.searchMemories('auth', { activeOnly: false })).toHaveLength(1)

    // Deleting the owning project must cascade delete entries, evidence, and FTS5 rows via recursive_triggers
    await storeA.enqueueWrite((db) => {
      db.prepare('DELETE FROM projects WHERE id = ?;').run(idA.projectId)
    })
    const remainingEntries = (storeA.db.prepare('SELECT COUNT(*) AS cnt FROM memory_entries;').get() as { cnt: number }).cnt
    const remainingEvidence = (storeA.db.prepare('SELECT COUNT(*) AS cnt FROM memory_evidence;').get() as { cnt: number }).cnt
    const remainingFts = (storeA.db.prepare('SELECT COUNT(*) AS cnt FROM memory_entries_fts;').get() as { cnt: number }).cnt
    expect(remainingEntries).toBe(0)
    expect(remainingEvidence).toBe(0)
    expect(remainingFts).toBe(0)

    await storeA.close()
    await storeB.close()
  })
})

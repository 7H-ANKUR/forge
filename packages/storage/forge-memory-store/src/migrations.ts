/**
 * Forward schema migrations for FORGE per-project `memory.sqlite` stores.
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import type { DatabaseSync } from 'node:sqlite'
import { ForgeMemoryStoreError } from './error.ts'

export interface MigrationStep {
  readonly version: number
  readonly description: string
  readonly upSql: string
}

const MIGRATIONS: readonly MigrationStep[] = [
  {
    version: 1,
    description: 'Initialize projects, files, symbols, external_modules, graph_nodes, relationships, index_jobs, index_versions',
    upSql: `
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        root_path TEXT NOT NULL,
        remote_url TEXT,
        display_name TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS files (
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

      CREATE TABLE IF NOT EXISTS symbols (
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

      CREATE TABLE IF NOT EXISTS external_modules (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        module_name TEXT NOT NULL,
        ecosystem TEXT NOT NULL,
        UNIQUE(project_id, module_name, ecosystem)
      );

      CREATE TABLE IF NOT EXISTS graph_nodes (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        node_kind TEXT NOT NULL CHECK (node_kind IN ('file', 'symbol', 'external_module')),
        ref_id TEXT NOT NULL,
        label TEXT NOT NULL,
        file_id TEXT REFERENCES files(id) ON DELETE CASCADE,
        UNIQUE(project_id, node_kind, ref_id)
      );

      CREATE TABLE IF NOT EXISTS relationships (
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

      CREATE TABLE IF NOT EXISTS index_jobs (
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

      CREATE TABLE IF NOT EXISTS index_versions (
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

      CREATE INDEX IF NOT EXISTS idx_files_project_hash ON files(project_id, content_hash);
      CREATE INDEX IF NOT EXISTS idx_files_project_path ON files(project_id, relative_path);
      CREATE INDEX IF NOT EXISTS idx_symbols_project_name ON symbols(project_id, name);
      CREATE INDEX IF NOT EXISTS idx_symbols_project_qualified ON symbols(project_id, qualified_name);
      CREATE INDEX IF NOT EXISTS idx_symbols_file ON symbols(file_id);
      CREATE INDEX IF NOT EXISTS idx_graph_nodes_project_kind ON graph_nodes(project_id, node_kind);
      CREATE INDEX IF NOT EXISTS idx_graph_nodes_label ON graph_nodes(project_id, label);
      CREATE INDEX IF NOT EXISTS idx_graph_nodes_file ON graph_nodes(file_id);
      CREATE INDEX IF NOT EXISTS idx_rels_source ON relationships(source_node_id);
      CREATE INDEX IF NOT EXISTS idx_rels_target ON relationships(target_node_id);
      CREATE INDEX IF NOT EXISTS idx_rels_file ON relationships(source_file_id);
      CREATE INDEX IF NOT EXISTS idx_rels_type ON relationships(project_id, relationship_type);
      CREATE INDEX IF NOT EXISTS idx_index_jobs_project_status ON index_jobs(project_id, status);
    `,
  },
  {
    version: 2,
    description: 'Add Phase 5 persistent project memory tables: memories, memories_fts, memory_evidence, memory_activity, memory_settings',
    upSql: `
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        memory_type TEXT NOT NULL CHECK (memory_type IN ('semantic', 'decision', 'episode')),
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        summary TEXT NOT NULL,
        rationale TEXT,
        alternatives_json TEXT NOT NULL DEFAULT '[]',
        tradeoffs_json TEXT NOT NULL DEFAULT '[]',
        related_files_json TEXT NOT NULL DEFAULT '[]',
        related_symbols_json TEXT NOT NULL DEFAULT '[]',
        session_id TEXT,
        source_type TEXT NOT NULL CHECK (source_type IN ('file', 'commit', 'event', 'user')),
        confidence REAL NOT NULL DEFAULT 0.7,
        validity_status TEXT NOT NULL CHECK (validity_status IN ('valid', 'stale', 'needs_verification', 'invalidated')) DEFAULT 'needs_verification',
        staleness_reason TEXT,
        content_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_verified_at INTEGER
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        memory_id UNINDEXED,
        project_id UNINDEXED,
        title,
        summary,
        content,
        rationale,
        tokenize='porter unicode61'
      );

      CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts(memory_id, project_id, title, summary, content, rationale)
        VALUES (new.id, new.project_id, new.title, new.summary, new.content, COALESCE(new.rationale, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
        DELETE FROM memories_fts WHERE memory_id = old.id;
      END;

      CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE OF title, summary, content, rationale ON memories BEGIN
        DELETE FROM memories_fts WHERE memory_id = old.id;
        INSERT INTO memories_fts(memory_id, project_id, title, summary, content, rationale)
        VALUES (new.id, new.project_id, new.title, new.summary, new.content, COALESCE(new.rationale, ''));
      END;

      CREATE TABLE IF NOT EXISTS memory_evidence (
        id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL CHECK (source_type IN ('file', 'commit', 'event', 'user')),
        reference TEXT NOT NULL,
        line_start INTEGER,
        line_end INTEGER,
        file_hash TEXT,
        git_commit TEXT,
        excerpt TEXT,
        verified INTEGER NOT NULL DEFAULT 0,
        is_stale INTEGER NOT NULL DEFAULT 0,
        stale_reason TEXT,
        created_at INTEGER NOT NULL,
        last_checked_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS memory_activity (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        memory_id TEXT,
        action TEXT NOT NULL CHECK (action IN ('created', 'updated', 'verified', 'marked_stale', 'needs_verification', 'invalidated', 'forgotten')),
        summary TEXT NOT NULL,
        timestamp INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memory_settings (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        auto_capture INTEGER NOT NULL DEFAULT 1,
        enable_retrieval INTEGER NOT NULL DEFAULT 1,
        review_before_save INTEGER NOT NULL DEFAULT 0,
        token_budget INTEGER NOT NULL DEFAULT 1200,
        max_results INTEGER NOT NULL DEFAULT 8,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memories_project_type ON memories(project_id, memory_type);
      CREATE INDEX IF NOT EXISTS idx_memories_project_validity ON memories(project_id, validity_status);
      CREATE INDEX IF NOT EXISTS idx_memories_project_hash ON memories(project_id, content_hash);
      CREATE INDEX IF NOT EXISTS idx_memories_project_updated ON memories(project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memory_evidence_memory ON memory_evidence(memory_id);
      CREATE INDEX IF NOT EXISTS idx_memory_evidence_project_source ON memory_evidence(project_id, source_type);
      CREATE INDEX IF NOT EXISTS idx_memory_activity_project_time ON memory_activity(project_id, timestamp DESC);
    `,
  },
]

const MAX_SUPPORTED_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 1

/**
 * Apply pending schema migrations inside immediate exclusive transactions.
 */
export function applyMigrations(db: DatabaseSync): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL,
      description TEXT NOT NULL
    );
  `)

  const currentRow = db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations;').get() as {
    version: number
  }
  const currentVersion = currentRow.version
  if (currentVersion > MAX_SUPPORTED_VERSION) {
    throw new ForgeMemoryStoreError(
      'SCHEMA_VERSION_UNSUPPORTED',
      `Database schema version ${currentVersion} is newer than supported version ${MAX_SUPPORTED_VERSION}`,
    )
  }

  for (const step of MIGRATIONS) {
    if (step.version <= currentVersion) continue
    db.exec('BEGIN IMMEDIATE;')
    try {
      db.exec(step.upSql)
      db.prepare('INSERT INTO schema_migrations (version, applied_at, description) VALUES (?, ?, ?);').run(
        step.version,
        Date.now(),
        step.description,
      )
      db.exec('COMMIT;')
    } catch (error: unknown) {
      db.exec('ROLLBACK;')
      throw error
    }
  }

  return MAX_SUPPORTED_VERSION
}

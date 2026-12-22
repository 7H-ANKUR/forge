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
    description: 'Add evidence-backed persistent project memory tables (memory_entries, memory_evidence, memory_entries_fts) and sync triggers',
    upSql: `
      CREATE TABLE IF NOT EXISTS memory_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        category TEXT NOT NULL CHECK (category IN ('semantic', 'decision', 'episodic')),
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        summary TEXT,
        scope_key TEXT NOT NULL DEFAULT 'project',
        fingerprint TEXT NOT NULL,
        confidence REAL NOT NULL CHECK (confidence >= 0.0 AND confidence <= 1.0),
        validity_status TEXT NOT NULL DEFAULT 'active' CHECK (validity_status IN ('active', 'superseded', 'invalidated', 'expired')),
        staleness_state TEXT NOT NULL DEFAULT 'fresh' CHECK (staleness_state IN ('fresh', 'stale', 'unknown')),
        stale_reason TEXT,
        stale_detected_at INTEGER,
        verified_at INTEGER,
        invalidated_at INTEGER,
        invalidated_reason TEXT,
        superseded_by_id TEXT REFERENCES memory_entries(id) ON DELETE SET NULL,
        origin_kind TEXT NOT NULL CHECK (origin_kind IN ('file', 'commit', 'event', 'user')),
        provenance_json TEXT NOT NULL DEFAULT '{}',
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_entries_active_fingerprint
        ON memory_entries(project_id, fingerprint)
        WHERE validity_status = 'active';
      CREATE INDEX IF NOT EXISTS idx_memory_entries_project_cat_valid
        ON memory_entries(project_id, category, validity_status);
      CREATE INDEX IF NOT EXISTS idx_memory_entries_project_stale
        ON memory_entries(project_id, staleness_state, validity_status);
      CREATE INDEX IF NOT EXISTS idx_memory_entries_project_updated
        ON memory_entries(project_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS memory_evidence (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        memory_id TEXT NOT NULL REFERENCES memory_entries(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL CHECK (source_type IN ('file', 'commit', 'event', 'user')),
        source_ref TEXT NOT NULL,
        excerpt TEXT,
        line_start INTEGER,
        line_end INTEGER,
        expected_content_hash TEXT,
        expected_commit TEXT,
        observed_at INTEGER NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        CHECK (line_start IS NULL OR line_start >= 1),
        CHECK (line_end IS NULL OR (line_start IS NOT NULL AND line_end >= line_start))
      );

      CREATE INDEX IF NOT EXISTS idx_memory_evidence_project_memory
        ON memory_evidence(project_id, memory_id);
      CREATE INDEX IF NOT EXISTS idx_memory_evidence_source
        ON memory_evidence(project_id, source_type, source_ref);

      CREATE VIRTUAL TABLE IF NOT EXISTS memory_entries_fts USING fts5(
        memory_id UNINDEXED,
        project_id UNINDEXED,
        category UNINDEXED,
        title,
        content,
        summary,
        tags_text,
        tokenize = 'porter unicode61'
      );

      CREATE TRIGGER IF NOT EXISTS trg_memory_entries_fts_ai
      AFTER INSERT ON memory_entries BEGIN
        INSERT INTO memory_entries_fts (memory_id, project_id, category, title, content, summary, tags_text)
        VALUES (
          new.id,
          new.project_id,
          new.category,
          new.title,
          new.content,
          COALESCE(new.summary, ''),
          new.tags_json
        );
      END;

      CREATE TRIGGER IF NOT EXISTS trg_memory_entries_fts_au
      AFTER UPDATE OF category, title, content, summary, tags_json ON memory_entries BEGIN
        DELETE FROM memory_entries_fts WHERE memory_id = old.id;
        INSERT INTO memory_entries_fts (memory_id, project_id, category, title, content, summary, tags_text)
        VALUES (
          new.id,
          new.project_id,
          new.category,
          new.title,
          new.content,
          COALESCE(new.summary, ''),
          new.tags_json
        );
      END;

      CREATE TRIGGER IF NOT EXISTS trg_memory_entries_fts_ad
      AFTER DELETE ON memory_entries BEGIN
        DELETE FROM memory_entries_fts WHERE memory_id = old.id;
      END;

      UPDATE projects SET schema_version = 2 WHERE schema_version < 2;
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

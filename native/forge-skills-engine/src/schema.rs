use crate::error::EngineResult;
use rusqlite::Connection;

pub const SCHEMA_VERSION: i64 = 2;

const MIGRATION_V1: &str = r#"
CREATE TABLE IF NOT EXISTS schema_version (
    version INTEGER PRIMARY KEY,
    applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS skills (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    version TEXT,
    license TEXT,
    compatibility TEXT,
    allowed_tools_json TEXT NOT NULL DEFAULT '[]',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    positive_cues_json TEXT NOT NULL DEFAULT '[]',
    negative_cues_json TEXT NOT NULL DEFAULT '[]',
    source_type TEXT NOT NULL,
    source_repository TEXT,
    source_path TEXT NOT NULL,
    source_revision TEXT,
    priority_rank INTEGER NOT NULL,
    trust_level TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    body_markdown TEXT NOT NULL,
    token_estimate INTEGER NOT NULL,
    has_scripts INTEGER NOT NULL DEFAULT 0,
    validation_status TEXT NOT NULL,
    validation_diagnostics_json TEXT NOT NULL DEFAULT '[]',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_skills_name_rank ON skills(name, priority_rank ASC);
CREATE INDEX IF NOT EXISTS idx_skills_source_path ON skills(source_path);
CREATE INDEX IF NOT EXISTS idx_skills_enabled_trust ON skills(enabled, trust_level);

CREATE TABLE IF NOT EXISTS skill_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    relative_path TEXT NOT NULL,
    kind TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    executable_flag INTEGER NOT NULL DEFAULT 0,
    UNIQUE(skill_id, relative_path)
);

CREATE TABLE IF NOT EXISTS skill_tags (
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY(skill_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_skill_tags_tag ON skill_tags(tag);

CREATE TABLE IF NOT EXISTS skill_usage (
    skill_id TEXT PRIMARY KEY REFERENCES skills(id) ON DELETE CASCADE,
    activation_count INTEGER NOT NULL DEFAULT 0,
    manual_count INTEGER NOT NULL DEFAULT 0,
    auto_count INTEGER NOT NULL DEFAULT 0,
    last_used_at INTEGER,
    success_count INTEGER NOT NULL DEFAULT 0,
    failure_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS skill_settings (
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(scope, key)
);

CREATE TABLE IF NOT EXISTS skill_sources (
    source_id TEXT PRIMARY KEY,
    source_type TEXT NOT NULL,
    location TEXT NOT NULL,
    revision TEXT,
    license TEXT,
    discovered_count INTEGER NOT NULL DEFAULT 0,
    imported_count INTEGER NOT NULL DEFAULT 0,
    rejected_count INTEGER NOT NULL DEFAULT 0,
    last_synced_at INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS skills_fts USING fts5(
    skill_id UNINDEXED,
    name,
    description,
    tags,
    positive_cues,
    body_excerpt,
    tokenize = 'porter unicode61'
);
"#;

const MIGRATION_V2: &str = r#"
CREATE TABLE IF NOT EXISTS session_skills (
    session_id TEXT NOT NULL,
    skill_name TEXT NOT NULL,
    state TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(session_id, skill_name)
);

CREATE INDEX IF NOT EXISTS idx_session_skills_session ON session_skills(session_id);
"#;

pub fn configure_connection(conn: &Connection) -> EngineResult<()> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(())
}

pub fn apply_migrations(conn: &Connection) -> EngineResult<()> {
    configure_connection(conn)?;
    let has_table: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='schema_version'",
        [],
        |row| row.get(0),
    )?;
    let current_version: i64 = if has_table > 0 {
        conn.query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_version",
            [],
            |row| row.get(0),
        )?
    } else {
        0
    };
    if current_version < 1 {
        conn.execute_batch(MIGRATION_V1)?;
        let now = unix_now();
        conn.execute(
            "INSERT OR IGNORE INTO schema_version(version, applied_at) VALUES (?1, ?2)",
            rusqlite::params![1_i64, now],
        )?;
    }
    if current_version < 2 {
        conn.execute_batch(MIGRATION_V2)?;
        let now = unix_now();
        conn.execute(
            "INSERT OR IGNORE INTO schema_version(version, applied_at) VALUES (?1, ?2)",
            rusqlite::params![SCHEMA_VERSION, now],
        )?;
    }
    Ok(())
}

pub fn unix_now() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

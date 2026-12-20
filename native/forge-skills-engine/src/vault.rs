use crate::error::{EngineError, EngineResult};
use crate::schema::{apply_migrations, unix_now};
use crate::security::{contain_relative_path, sha256_hex};
use crate::types::{
    ParsedSkill, RouterConfig, RoutingMode, SkillDetailRecord, SkillFileEntry, SkillFileKind,
    SkillSummaryRecord, SourceType, TrustLevel, ValidationDiagnostic, ValidationStatus,
};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct UpsertSkillInput {
    pub parsed: ParsedSkill,
    pub source_type: SourceType,
    pub source_repository: Option<String>,
    pub source_path: String,
    pub source_revision: Option<String>,
    pub extra_tags: Vec<String>,
    pub default_license: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpsertOutcome {
    Inserted,
    Updated,
    Unchanged,
}

#[derive(Debug, Clone)]
pub struct FtsHit {
    pub skill_id: String,
    pub name: String,
    pub raw_bm25: f64,
}

#[derive(Debug, Clone)]
pub struct SkillSourceRecord {
    pub source_id: String,
    pub source_type: SourceType,
    pub location: String,
}

pub struct SkillVault {
    conn: Connection,
}

impl SkillVault {
    /// Open (and migrate if needed) a persistent Vault database at `db_path`.
    pub fn open(db_path: &Path) -> EngineResult<Self> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|source| EngineError::Io {
                    path: parent.display().to_string(),
                    source,
                })?;
            }
        }
        let conn = Connection::open(db_path)?;
        apply_migrations(&conn)?;
        Ok(Self { conn })
    }

    /// Open an in-memory Vault database (useful for tests and ephemeral evaluations).
    pub fn open_in_memory() -> EngineResult<Self> {
        let conn = Connection::open_in_memory()?;
        apply_migrations(&conn)?;
        Ok(Self { conn })
    }

    pub fn project_scope(project_root: &str) -> String {
        let norm = project_root.replace('\\', "/").to_ascii_lowercase();
        format!("project:{}", &sha256_hex(norm.as_bytes())[..16])
    }

    /// Deterministic Vault record ID separating distinct sources while deduplicating identical paths.
    pub fn compute_skill_id(name: &str, source_type: SourceType, source_path: &str) -> String {
        let norm_path = source_path.replace('\\', "/");
        let suffix = &sha256_hex(format!("{}:{norm_path}", source_type.as_str()).as_bytes())[..10];
        format!("{name}#{suffix}")
    }

    /// Insert or incrementally update a validated skill in SQLite and its FTS5 index.
    pub fn upsert_skill(&mut self, input: UpsertSkillInput) -> EngineResult<(String, UpsertOutcome)> {
        let skill_id = Self::compute_skill_id(&input.parsed.name, input.source_type, &input.source_path);
        let existing: Option<(String, Option<String>, String)> = self
            .conn
            .query_row(
                "SELECT content_hash, source_revision, trust_level FROM skills WHERE id = ?1",
                params![skill_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;

        if let Some((prev_hash, prev_rev, _)) = &existing {
            if prev_hash == &input.parsed.content_hash && prev_rev == &input.source_revision {
                return Ok((skill_id, UpsertOutcome::Unchanged));
            }
        }

        let trust_level = match existing.as_ref().and_then(|(_, _, t)| TrustLevel::from_str(t)) {
            Some(prev_trust) => prev_trust,
            None => match input.source_type {
                SourceType::Builtin => TrustLevel::Builtin,
                SourceType::User | SourceType::Project => TrustLevel::UserTrusted,
                SourceType::OfficialCatalog | SourceType::Git | SourceType::Local => {
                    if input.parsed.validation_status == ValidationStatus::Invalid {
                        TrustLevel::Rejected
                    } else {
                        TrustLevel::ImportedUnreviewed
                    }
                }
            },
        };

        let now = unix_now();
        let license = input
            .parsed
            .license
            .clone()
            .or(input.default_license.clone());

        let mut merged_tags = input.parsed.tags.clone();
        for t in input.extra_tags {
            let norm = t.trim().to_ascii_lowercase();
            if !norm.is_empty() && !merged_tags.contains(&norm) {
                merged_tags.push(norm);
            }
        }
        merged_tags.sort();
        merged_tags.dedup();

        let allowed_tools_json = serde_json::to_string(&input.parsed.allowed_tools)?;
        let metadata_json = serde_json::to_string(&input.parsed.metadata)?;
        let positive_json = serde_json::to_string(&input.parsed.positive_cues)?;
        let negative_json = serde_json::to_string(&input.parsed.negative_cues)?;
        let diagnostics_json = serde_json::to_string(&input.parsed.diagnostics)?;

        let outcome = if existing.is_some() {
            UpsertOutcome::Updated
        } else {
            UpsertOutcome::Inserted
        };

        let tx = self.conn.transaction()?;
        tx.execute(
            "INSERT INTO skills (
                id, name, description, version, license, compatibility,
                allowed_tools_json, metadata_json, positive_cues_json, negative_cues_json,
                source_type, source_repository, source_path, source_revision,
                priority_rank, trust_level, content_hash, body_markdown,
                token_estimate, has_scripts, validation_status, validation_diagnostics_json,
                enabled, created_at, updated_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6,
                ?7, ?8, ?9, ?10,
                ?11, ?12, ?13, ?14,
                ?15, ?16, ?17, ?18,
                ?19, ?20, ?21, ?22,
                1, ?23, ?23
            )
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                version = excluded.version,
                license = excluded.license,
                compatibility = excluded.compatibility,
                allowed_tools_json = excluded.allowed_tools_json,
                metadata_json = excluded.metadata_json,
                positive_cues_json = excluded.positive_cues_json,
                negative_cues_json = excluded.negative_cues_json,
                source_type = excluded.source_type,
                source_repository = excluded.source_repository,
                source_path = excluded.source_path,
                source_revision = excluded.source_revision,
                priority_rank = excluded.priority_rank,
                trust_level = excluded.trust_level,
                content_hash = excluded.content_hash,
                body_markdown = excluded.body_markdown,
                token_estimate = excluded.token_estimate,
                has_scripts = excluded.has_scripts,
                validation_status = excluded.validation_status,
                validation_diagnostics_json = excluded.validation_diagnostics_json,
                updated_at = excluded.updated_at",
            params![
                skill_id,
                input.parsed.name,
                input.parsed.description,
                input.parsed.version,
                license,
                input.parsed.compatibility,
                allowed_tools_json,
                metadata_json,
                positive_json,
                negative_json,
                input.source_type.as_str(),
                input.source_repository,
                input.source_path.replace('\\', "/"),
                input.source_revision,
                input.source_type.priority_rank() as i64,
                trust_level.as_str(),
                input.parsed.content_hash,
                input.parsed.body_markdown,
                input.parsed.token_estimate as i64,
                if input.parsed.has_scripts { 1 } else { 0 },
                input.parsed.validation_status.as_str(),
                diagnostics_json,
                now,
            ],
        )?;

        tx.execute("DELETE FROM skill_files WHERE skill_id = ?1", params![skill_id])?;
        for file in &input.parsed.files {
            tx.execute(
                "INSERT INTO skill_files(skill_id, relative_path, kind, size_bytes, content_hash, executable_flag)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    skill_id,
                    file.relative_path,
                    file.kind.as_str(),
                    file.size_bytes as i64,
                    file.content_hash,
                    if file.executable_flag { 1 } else { 0 },
                ],
            )?;
        }

        tx.execute("DELETE FROM skill_tags WHERE skill_id = ?1", params![skill_id])?;
        for tag in &merged_tags {
            tx.execute(
                "INSERT OR IGNORE INTO skill_tags(skill_id, tag) VALUES (?1, ?2)",
                params![skill_id, tag],
            )?;
        }

        tx.execute("DELETE FROM skills_fts WHERE skill_id = ?1", params![skill_id])?;
        let excerpt: String = input
            .parsed
            .body_markdown
            .chars()
            .take(1500)
            .collect();
        let tags_joined = merged_tags.join(" ");
        let cues_joined = input.parsed.positive_cues.join(" ");
        tx.execute(
            "INSERT INTO skills_fts(skill_id, name, description, tags, positive_cues, body_excerpt)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                skill_id,
                input.parsed.name.replace('-', " "),
                input.parsed.description,
                tags_joined,
                cues_joined,
                excerpt,
            ],
        )?;

        tx.commit()?;
        Ok((skill_id, outcome))
    }

    pub fn record_source_sync(
        &self,
        source_id: &str,
        source_type: SourceType,
        location: &str,
        revision: Option<&str>,
        license: Option<&str>,
        discovered_count: usize,
        imported_count: usize,
        rejected_count: usize,
    ) -> EngineResult<()> {
        let now = unix_now();
        self.conn.execute(
            "INSERT INTO skill_sources(
                source_id, source_type, location, revision, license,
                discovered_count, imported_count, rejected_count, last_synced_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(source_id) DO UPDATE SET
                source_type = excluded.source_type,
                location = excluded.location,
                revision = excluded.revision,
                license = excluded.license,
                discovered_count = excluded.discovered_count,
                imported_count = excluded.imported_count,
                rejected_count = excluded.rejected_count,
                last_synced_at = excluded.last_synced_at",
            params![
                source_id,
                source_type.as_str(),
                location,
                revision,
                license,
                discovered_count as i64,
                imported_count as i64,
                rejected_count as i64,
                now,
            ],
        )?;
        Ok(())
    }

    pub fn remove_skill(&mut self, name_or_id: &str) -> EngineResult<usize> {
        let ids = self.matching_ids(name_or_id)?;
        if ids.is_empty() {
            return Ok(0);
        }
        let tx = self.conn.transaction()?;
        let mut deleted = 0;
        for id in &ids {
            tx.execute("DELETE FROM skills_fts WHERE skill_id = ?1", params![id])?;
            deleted += tx.execute("DELETE FROM skills WHERE id = ?1", params![id])?;
        }
        tx.commit()?;
        Ok(deleted)
    }

    pub fn set_enabled(&self, name_or_id: &str, enabled: bool) -> EngineResult<bool> {
        let Some(detail) = self.get_skill(name_or_id)? else {
            return Ok(false);
        };
        self.conn.execute(
            "UPDATE skills SET enabled = ?1, updated_at = ?2 WHERE id = ?3",
            params![if enabled { 1 } else { 0 }, unix_now(), detail.summary.id],
        )?;
        Ok(true)
    }

    pub fn set_trust_level(&self, name_or_id: &str, trust: TrustLevel) -> EngineResult<bool> {
        let Some(detail) = self.get_skill(name_or_id)? else {
            return Ok(false);
        };
        self.conn.execute(
            "UPDATE skills SET trust_level = ?1, updated_at = ?2 WHERE id = ?3",
            params![trust.as_str(), unix_now(), detail.summary.id],
        )?;
        Ok(true)
    }

    pub fn record_activation(&self, skill_id: &str, manual: bool, success: bool) -> EngineResult<()> {
        let now = unix_now();
        self.conn.execute(
            "INSERT INTO skill_usage(skill_id, activation_count, manual_count, auto_count, last_used_at, success_count, failure_count)
             VALUES (?1, 1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(skill_id) DO UPDATE SET
                activation_count = activation_count + 1,
                manual_count = manual_count + excluded.manual_count,
                auto_count = auto_count + excluded.auto_count,
                last_used_at = excluded.last_used_at,
                success_count = success_count + excluded.success_count,
                failure_count = failure_count + excluded.failure_count",
            params![
                skill_id,
                if manual { 1 } else { 0 },
                if manual { 0 } else { 1 },
                now,
                if success { 1 } else { 0 },
                if success { 0 } else { 1 },
            ],
        )?;
        Ok(())
    }

    pub fn list_skills(&self, filter: Option<&str>, include_disabled: bool) -> EngineResult<Vec<SkillSummaryRecord>> {
        let mut sql = String::from(
            "SELECT
                s.id, s.name, s.description, s.version, s.license, s.compatibility,
                s.source_type, s.source_repository, s.source_path, s.source_revision,
                s.trust_level, s.content_hash, s.token_estimate, s.has_scripts,
                s.validation_status, s.enabled, s.allowed_tools_json,
                COALESCE(u.activation_count, 0), COALESCE(u.manual_count, 0), COALESCE(u.auto_count, 0),
                u.last_used_at, s.created_at, s.updated_at
             FROM skills s
             LEFT JOIN skill_usage u ON u.skill_id = s.id
             WHERE 1=1",
        );
        if !include_disabled {
            sql.push_str(" AND s.enabled = 1 AND s.trust_level != 'rejected'");
        }
        if filter.is_some() {
            sql.push_str(" AND (LOWER(s.name) LIKE ?1 OR LOWER(s.description) LIKE ?1 OR LOWER(s.source_type) LIKE ?1)");
        }
        sql.push_str(" ORDER BY s.priority_rank ASC, s.name ASC");

        let tags_by_skill = self.load_all_tags()?;
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = if let Some(f) = filter {
            let pat = format!("%{}%", f.trim().to_ascii_lowercase());
            stmt.query_map(params![pat], |row| Self::map_summary_row(row))?
                .collect::<Result<Vec<_>, _>>()?
        } else {
            stmt.query_map([], |row| Self::map_summary_row(row))?
                .collect::<Result<Vec<_>, _>>()?
        };

        let mut winners = Vec::new();
        let mut seen_names = std::collections::HashSet::new();
        for mut item in rows {
            if let Some(t) = tags_by_skill.get(&item.id) {
                item.tags = t.clone();
            }
            if seen_names.insert(item.name.clone()) {
                winners.push(item);
            }
        }
        Ok(winners)
    }

    pub fn get_skill(&self, name_or_id: &str) -> EngineResult<Option<SkillDetailRecord>> {
        let sql = "SELECT
                s.id, s.name, s.description, s.version, s.license, s.compatibility,
                s.source_type, s.source_repository, s.source_path, s.source_revision,
                s.trust_level, s.content_hash, s.token_estimate, s.has_scripts,
                s.validation_status, s.enabled, s.allowed_tools_json,
                COALESCE(u.activation_count, 0), COALESCE(u.manual_count, 0), COALESCE(u.auto_count, 0),
                u.last_used_at, s.created_at, s.updated_at,
                s.body_markdown, s.positive_cues_json, s.negative_cues_json,
                s.metadata_json, s.validation_diagnostics_json
            FROM skills s
            LEFT JOIN skill_usage u ON u.skill_id = s.id
            WHERE s.id = ?1 OR s.name = ?1
            ORDER BY CASE WHEN s.id = ?1 THEN 0 ELSE 1 END, s.priority_rank ASC, s.updated_at DESC
            LIMIT 1";

        let maybe = self
            .conn
            .query_row(sql, params![name_or_id], |row| {
                let mut summary = Self::map_summary_row(row)?;
                let body_markdown: String = row.get(23)?;
                let pos_json: String = row.get(24)?;
                let neg_json: String = row.get(25)?;
                let meta_json: String = row.get(26)?;
                let diag_json: String = row.get(27)?;
                summary.tags = Vec::new();
                Ok((summary, body_markdown, pos_json, neg_json, meta_json, diag_json))
            })
            .optional()?;

        let Some((mut summary, body_markdown, pos_json, neg_json, meta_json, diag_json)) = maybe else {
            return Ok(None);
        };

        summary.tags = self.load_tags_for(&summary.id)?;
        let files = self.load_files_for(&summary.id)?;
        let positive_cues: Vec<String> = serde_json::from_str(&pos_json).unwrap_or_default();
        let negative_cues: Vec<String> = serde_json::from_str(&neg_json).unwrap_or_default();
        let metadata: BTreeMap<String, String> = serde_json::from_str(&meta_json).unwrap_or_default();
        let diagnostics: Vec<ValidationDiagnostic> = serde_json::from_str(&diag_json).unwrap_or_default();

        Ok(Some(SkillDetailRecord {
            summary,
            body_markdown,
            positive_cues,
            negative_cues,
            metadata,
            diagnostics,
            files,
        }))
    }

    /// Stage 4 progressive loader: safely read a referenced resource inside a skill's source folder.
    pub fn load_supporting_resource(&self, name_or_id: &str, relative_path: &str) -> EngineResult<String> {
        let Some(detail) = self.get_skill(name_or_id)? else {
            return Err(EngineError::NotFound(name_or_id.to_string()));
        };
        let skill_dir = PathBuf::from(&detail.summary.source_path);
        let safe_path = contain_relative_path(&skill_dir, relative_path)?;
        let bytes = fs::read(&safe_path).map_err(|source| EngineError::Io {
            path: safe_path.display().to_string(),
            source,
        })?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    /// FTS5 candidate search with BM25 column weighting (name, desc, tags, positive_cues, body).
    pub fn fts_search(
        &self,
        fts_query: &str,
        limit: usize,
        excluded_names: &[String],
    ) -> EngineResult<Vec<FtsHit>> {
        self.fts_search_with_options(fts_query, limit, excluded_names, false)
    }

    /// FTS5 candidate search with optional inclusion of disabled or non-activatable skills (for Vault UI search).
    pub fn fts_search_with_options(
        &self,
        fts_query: &str,
        limit: usize,
        excluded_names: &[String],
        include_disabled: bool,
    ) -> EngineResult<Vec<FtsHit>> {
        if fts_query.trim().is_empty() {
            return Ok(Vec::new());
        }
        let sql = if include_disabled {
            "SELECT
                f.skill_id,
                s.name,
                bm25(skills_fts, 5.0, 2.5, 3.5, 2.0, 1.0) AS score
            FROM skills_fts f
            JOIN skills s ON s.id = f.skill_id
            WHERE skills_fts MATCH ?1
              AND s.validation_status != 'invalid'
            ORDER BY score ASC, s.priority_rank ASC
            LIMIT ?2"
        } else {
            "SELECT
                f.skill_id,
                s.name,
                bm25(skills_fts, 5.0, 2.5, 3.5, 2.0, 1.0) AS score
            FROM skills_fts f
            JOIN skills s ON s.id = f.skill_id
            WHERE skills_fts MATCH ?1
              AND s.enabled = 1
              AND s.trust_level != 'rejected'
              AND s.validation_status != 'invalid'
            ORDER BY score ASC, s.priority_rank ASC
            LIMIT ?2"
        };

        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt
            .query_map(params![fts_query, (limit * 2).max(20) as i64], |row| {
                Ok(FtsHit {
                    skill_id: row.get(0)?,
                    name: row.get(1)?,
                    raw_bm25: row.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let excluded: std::collections::HashSet<&str> = excluded_names.iter().map(|s| s.as_str()).collect();
        let mut seen_names = std::collections::HashSet::new();
        let mut out = Vec::new();
        for hit in rows {
            if excluded.contains(hit.name.as_str()) {
                continue;
            }
            if seen_names.insert(hit.name.clone()) {
                out.push(hit);
                if out.len() >= limit {
                    break;
                }
            }
        }
        Ok(out)
    }

    pub fn list_sources(&self) -> EngineResult<Vec<SkillSourceRecord>> {
        let mut stmt = self.conn.prepare(
            "SELECT source_id, source_type, location FROM skill_sources ORDER BY last_synced_at DESC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                let raw_type: String = row.get(1)?;
                Ok(SkillSourceRecord {
                    source_id: row.get(0)?,
                    source_type: SourceType::from_str_lossy(&raw_type),
                    location: row.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_setting(&self, scope: &str, key: &str) -> EngineResult<Option<String>> {
        self.conn
            .query_row(
                "SELECT value FROM skill_settings WHERE scope = ?1 AND key = ?2",
                params![scope, key],
                |row| row.get(0),
            )
            .optional()
            .map_err(Into::into)
    }

    pub fn set_setting(&self, scope: &str, key: &str, value: &str) -> EngineResult<()> {
        self.conn.execute(
            "INSERT INTO skill_settings(scope, key, value, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(scope, key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at",
            params![scope, key, value, unix_now()],
        )?;
        Ok(())
    }

    pub fn effective_routing_mode(&self, project_root: Option<&str>) -> EngineResult<RoutingMode> {
        if let Some(root) = project_root {
            let scope = Self::project_scope(root);
            if let Some(val) = self.get_setting(&scope, "routing_mode")? {
                if let Some(mode) = RoutingMode::from_str(&val) {
                    return Ok(mode);
                }
            }
        }
        if let Some(val) = self.get_setting("global", "routing_mode")? {
            if let Some(mode) = RoutingMode::from_str(&val) {
                return Ok(mode);
            }
        }
        Ok(RoutingMode::Auto)
    }

    pub fn set_routing_mode(&self, mode: RoutingMode, project_root: Option<&str>) -> EngineResult<()> {
        let scope = match project_root {
            Some(root) => Self::project_scope(root),
            None => "global".to_string(),
        };
        self.set_setting(&scope, "routing_mode", mode.as_str())
    }

    pub fn clear_project_routing_mode(&self, project_root: &str) -> EngineResult<()> {
        let scope = Self::project_scope(project_root);
        self.conn.execute(
            "DELETE FROM skill_settings WHERE scope = ?1 AND key = 'routing_mode'",
            params![scope],
        )?;
        Ok(())
    }

    pub fn routing_mode_details(
        &self,
        project_root: Option<&str>,
    ) -> EngineResult<(RoutingMode, RoutingMode, Option<RoutingMode>)> {
        let global_mode = self
            .get_setting("global", "routing_mode")?
            .and_then(|val| RoutingMode::from_str(&val))
            .unwrap_or(RoutingMode::Auto);
        let project_mode = match project_root {
            Some(root) => {
                let scope = Self::project_scope(root);
                self.get_setting(&scope, "routing_mode")?
                    .and_then(|val| RoutingMode::from_str(&val))
            }
            None => None,
        };
        let effective = project_mode.unwrap_or(global_mode);
        Ok((effective, global_mode, project_mode))
    }

    pub fn router_config(&self) -> EngineResult<RouterConfig> {
        if let Some(raw) = self.get_setting("global", "router_config")? {
            if let Ok(cfg) = serde_json::from_str::<RouterConfig>(&raw) {
                return Ok(cfg);
            }
        }
        Ok(RouterConfig::default())
    }

    pub fn set_router_config(&self, cfg: &RouterConfig) -> EngineResult<()> {
        self.set_setting("global", "router_config", &serde_json::to_string(cfg)?)
    }

    pub fn project_pinned_skills(&self, project_root: Option<&str>) -> EngineResult<Vec<String>> {
        let mut pins = self.read_string_list("global", "pinned_skills")?;
        if let Some(root) = project_root {
            let scope = Self::project_scope(root);
            for p in self.read_string_list(&scope, "pinned_skills")? {
                if !pins.contains(&p) {
                    pins.push(p);
                }
            }
        }
        Ok(pins)
    }

    pub fn project_blocked_skills(&self, project_root: Option<&str>) -> EngineResult<Vec<String>> {
        let mut blocked = self.read_string_list("global", "blocked_skills")?;
        if let Some(root) = project_root {
            let scope = Self::project_scope(root);
            for b in self.read_string_list(&scope, "blocked_skills")? {
                if !blocked.contains(&b) {
                    blocked.push(b);
                }
            }
        }
        Ok(blocked)
    }

    pub fn update_string_list_setting(
        &self,
        scope: &str,
        key: &str,
        item: &str,
        add: bool,
    ) -> EngineResult<Vec<String>> {
        let mut items = self.read_string_list(scope, key)?;
        if add {
            if !items.iter().any(|x| x == item) {
                items.push(item.to_string());
            }
        } else {
            items.retain(|x| x != item);
        }
        self.set_setting(scope, key, &serde_json::to_string(&items)?)?;
        Ok(items)
    }

    fn read_string_list(&self, scope: &str, key: &str) -> EngineResult<Vec<String>> {
        match self.get_setting(scope, key)? {
            Some(raw) => Ok(serde_json::from_str::<Vec<String>>(&raw).unwrap_or_default()),
            None => Ok(Vec::new()),
        }
    }

    fn matching_ids(&self, name_or_id: &str) -> EngineResult<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id FROM skills WHERE id = ?1 OR name = ?1")?;
        let rows = stmt
            .query_map(params![name_or_id], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Persist a session-scoped skill assignment (`manual`, `approved`, or `excluded`).
    pub fn set_session_skill_state(
        &self,
        session_id: &str,
        skill_name: &str,
        state: &str,
    ) -> EngineResult<()> {
        let now = unix_now();
        self.conn.execute(
            "INSERT INTO session_skills(session_id, skill_name, state, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(session_id, skill_name) DO UPDATE SET
                state = excluded.state,
                updated_at = excluded.updated_at",
            params![session_id, skill_name, state, now],
        )?;
        Ok(())
    }

    /// Clear a session-scoped skill state entry for a specific skill.
    pub fn delete_session_skill(&self, session_id: &str, skill_name: &str) -> EngineResult<()> {
        self.conn.execute(
            "DELETE FROM session_skills WHERE session_id = ?1 AND skill_name = ?2",
            params![session_id, skill_name],
        )?;
        Ok(())
    }

    /// Load persisted manual, approved, and excluded skill names for a session.
    pub fn get_session_skills(
        &self,
        session_id: &str,
    ) -> EngineResult<(Vec<String>, Vec<String>, Vec<String>)> {
        let mut stmt = self.conn.prepare(
            "SELECT skill_name, state
             FROM session_skills
             WHERE session_id = ?1
             ORDER BY updated_at ASC, skill_name ASC",
        )?;
        let rows = stmt.query_map(params![session_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut manual = Vec::new();
        let mut approved = Vec::new();
        let mut excluded = Vec::new();
        for row in rows {
            let (name, state) = row?;
            match state.as_str() {
                "manual" => manual.push(name),
                "approved" => approved.push(name),
                "excluded" => excluded.push(name),
                _ => {}
            }
        }
        Ok((manual, approved, excluded))
    }

    fn load_tags_for(&self, skill_id: &str) -> EngineResult<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT tag FROM skill_tags WHERE skill_id = ?1 ORDER BY tag ASC")?;
        let tags = stmt
            .query_map(params![skill_id], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(tags)
    }

    fn load_all_tags(&self) -> EngineResult<HashMap<String, Vec<String>>> {
        let mut stmt = self
            .conn
            .prepare("SELECT skill_id, tag FROM skill_tags ORDER BY tag ASC")?;
        let mut map: HashMap<String, Vec<String>> = HashMap::new();
        let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
        for row in rows {
            let (id, tag) = row?;
            map.entry(id).or_default().push(tag);
        }
        Ok(map)
    }

    fn load_files_for(&self, skill_id: &str) -> EngineResult<Vec<SkillFileEntry>> {
        let mut stmt = self.conn.prepare(
            "SELECT relative_path, kind, size_bytes, content_hash, executable_flag
             FROM skill_files WHERE skill_id = ?1 ORDER BY relative_path ASC",
        )?;
        let entries = stmt
            .query_map(params![skill_id], |row| {
                let kind_str: String = row.get(1)?;
                let size_i64: i64 = row.get(2)?;
                let exec_i64: i64 = row.get(4)?;
                Ok(SkillFileEntry {
                    relative_path: row.get(0)?,
                    kind: SkillFileKind::from_str_lossy(&kind_str),
                    size_bytes: size_i64.max(0) as u64,
                    content_hash: row.get(3)?,
                    executable_flag: exec_i64 != 0,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(entries)
    }

    fn map_summary_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SkillSummaryRecord> {
        let src_type: String = row.get(6)?;
        let trust_str: String = row.get(10)?;
        let tok_i64: i64 = row.get(12)?;
        let has_scripts_i: i64 = row.get(13)?;
        let val_str: String = row.get(14)?;
        let enabled_i: i64 = row.get(15)?;
        let tools_json: String = row.get(16)?;
        let act_i: i64 = row.get(17)?;
        let man_i: i64 = row.get(18)?;
        let auto_i: i64 = row.get(19)?;
        Ok(SkillSummaryRecord {
            id: row.get(0)?,
            name: row.get(1)?,
            description: row.get(2)?,
            version: row.get(3)?,
            license: row.get(4)?,
            compatibility: row.get(5)?,
            source_type: SourceType::from_str_lossy(&src_type),
            source_repository: row.get(7)?,
            source_path: row.get(8)?,
            source_revision: row.get(9)?,
            trust_level: TrustLevel::from_str(&trust_str).unwrap_or(TrustLevel::ImportedUnreviewed),
            content_hash: row.get(11)?,
            token_estimate: tok_i64.max(0) as usize,
            has_scripts: has_scripts_i != 0,
            validation_status: ValidationStatus::from_str_lossy(&val_str),
            enabled: enabled_i != 0,
            tags: Vec::new(),
            allowed_tools: serde_json::from_str(&tools_json).unwrap_or_default(),
            activation_count: act_i.max(0) as u64,
            manual_count: man_i.max(0) as u64,
            auto_count: auto_i.max(0) as u64,
            last_used_at: row.get(20)?,
            created_at: row.get(21)?,
            updated_at: row.get(22)?,
        })
    }
}

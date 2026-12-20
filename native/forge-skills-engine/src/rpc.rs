use crate::error::EngineError;
use crate::ingestor::{ingest_directory, ingest_git_repository};
use crate::router::route_skills;
use crate::types::{RouteRequest, RouterConfig, RoutingMode, SourceType, TrustLevel};
use crate::validator::{validate_skill_dir, ValidatorLimits};
use crate::vault::SkillVault;
use serde::{Deserialize, Serialize};
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize)]
struct RpcRequest {
    id: serde_json::Value,
    method: String,
    #[serde(default)]
    params: serde_json::Value,
}

#[derive(Debug, Serialize)]
struct RpcResponse {
    id: serde_json::Value,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

/// Serve persistent NDJSON JSON-RPC over stdin/stdout against one Vault database.
pub fn run_stdio_worker(db_path: &Path, cache_root: &Path) -> crate::error::EngineResult<()> {
    let mut vault = SkillVault::open(db_path)?;
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());

    for line_res in stdin.lock().lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(e) => {
                return Err(EngineError::Io {
                    path: "stdin".to_string(),
                    source: e,
                })
            }
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: RpcRequest = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(err) => {
                let resp = RpcResponse {
                    id: serde_json::Value::Null,
                    ok: false,
                    result: None,
                    error: Some(format!("malformed RPC request: {err}")),
                };
                writeln!(out, "{}", serde_json::to_string(&resp)?)?;
                out.flush()?;
                continue;
            }
        };
        let id = req.id.clone();
        let resp = match dispatch_rpc(&mut vault, cache_root, &req.method, req.params) {
            Ok(result) => RpcResponse {
                id,
                ok: true,
                result: Some(result),
                error: None,
            },
            Err(err) => RpcResponse {
                id,
                ok: false,
                result: None,
                error: Some(err.to_string()),
            },
        };
        writeln!(out, "{}", serde_json::to_string(&resp)?)?;
        out.flush()?;
    }
    Ok(())
}

fn dispatch_rpc(
    vault: &mut SkillVault,
    cache_root: &Path,
    method: &str,
    params: serde_json::Value,
) -> crate::error::EngineResult<serde_json::Value> {
    let limits = ValidatorLimits::default();
    match method {
        "ping" => Ok(serde_json::json!({ "status": "ok", "engine": "forge-skills-engine" })),
        "validate" => {
            #[derive(Deserialize)]
            struct P {
                path: String,
            }
            let p: P = serde_json::from_value(params)?;
            let parsed = validate_skill_dir(Path::new(&p.path), &limits)?;
            Ok(serde_json::to_value(parsed)?)
        }
        "ingest_dir" => {
            #[derive(Deserialize)]
            struct P {
                path: String,
                #[serde(default = "default_local_source")]
                source_type: SourceType,
                #[serde(default)]
                source_repository: Option<String>,
                #[serde(default)]
                source_revision: Option<String>,
            }
            let p: P = serde_json::from_value(params)?;
            let report = ingest_directory(
                vault,
                Path::new(&p.path),
                p.source_type,
                p.source_repository.as_deref(),
                p.source_revision.as_deref(),
                &limits,
            )?;
            Ok(serde_json::to_value(report)?)
        }
        "ingest_git" => {
            #[derive(Deserialize)]
            struct P {
                url: String,
                #[serde(default = "default_git_source")]
                source_type: SourceType,
                #[serde(default)]
                cache_name: Option<String>,
            }
            let p: P = serde_json::from_value(params)?;
            let folder = p.cache_name.unwrap_or_else(|| {
                crate::security::sha256_hex(p.url.as_bytes())[..12].to_string()
            });
            let dest = cache_root.join("sources").join(folder);
            let report = ingest_git_repository(vault, &p.url, &dest, p.source_type, &limits)?;
            Ok(serde_json::to_value(report)?)
        }
        "list" => {
            #[derive(Deserialize, Default)]
            struct P {
                filter: Option<String>,
                #[serde(default)]
                include_disabled: bool,
            }
            let p: P = serde_json::from_value(params).unwrap_or_default();
            let list = vault.list_skills(p.filter.as_deref(), p.include_disabled)?;
            Ok(serde_json::to_value(list)?)
        }
        "search" => {
            #[derive(Deserialize)]
            struct P {
                query: String,
                #[serde(default = "default_search_limit")]
                limit: usize,
                #[serde(default)]
                include_disabled: bool,
            }
            let p: P = serde_json::from_value(params)?;
            let hits = vault.fts_search_with_options(
                &sanitize_user_search(&p.query),
                p.limit,
                &[],
                p.include_disabled,
            )?;
            let mut results = Vec::new();
            for h in hits {
                if let Some(detail) = vault.get_skill(&h.skill_id)? {
                    results.push(serde_json::json!({
                        "summary": detail.summary,
                        "score": (-h.raw_bm25).max(0.0),
                    }));
                }
            }
            Ok(serde_json::Value::Array(results))
        }
        "get" => {
            #[derive(Deserialize)]
            struct P {
                name_or_id: String,
            }
            let p: P = serde_json::from_value(params)?;
            Ok(serde_json::to_value(vault.get_skill(&p.name_or_id)?)?)
        }
        "load_resource" => {
            #[derive(Deserialize)]
            struct P {
                name_or_id: String,
                relative_path: String,
            }
            let p: P = serde_json::from_value(params)?;
            let content = vault.load_supporting_resource(&p.name_or_id, &p.relative_path)?;
            Ok(serde_json::json!({ "content": content }))
        }
        "remove" => {
            #[derive(Deserialize)]
            struct P {
                name_or_id: String,
            }
            let p: P = serde_json::from_value(params)?;
            let removed = vault.remove_skill(&p.name_or_id)?;
            Ok(serde_json::json!({ "removed": removed }))
        }
        "set_enabled" => {
            #[derive(Deserialize)]
            struct P {
                name_or_id: String,
                enabled: bool,
            }
            let p: P = serde_json::from_value(params)?;
            let updated = vault.set_enabled(&p.name_or_id, p.enabled)?;
            Ok(serde_json::json!({ "updated": updated }))
        }
        "set_trust" => {
            #[derive(Deserialize)]
            struct P {
                name_or_id: String,
                trust_level: TrustLevel,
            }
            let p: P = serde_json::from_value(params)?;
            let updated = vault.set_trust_level(&p.name_or_id, p.trust_level)?;
            Ok(serde_json::json!({ "updated": updated }))
        }
        "get_mode" => {
            #[derive(Deserialize, Default)]
            struct P {
                project_root: Option<String>,
            }
            let p: P = serde_json::from_value(params).unwrap_or_default();
            let (mode, global_mode, project_mode) =
                vault.routing_mode_details(p.project_root.as_deref())?;
            Ok(serde_json::json!({
                "mode": mode,
                "global_mode": global_mode,
                "project_mode": project_mode,
            }))
        }
        "set_mode" => {
            #[derive(Deserialize)]
            struct P {
                mode: RoutingMode,
                project_root: Option<String>,
            }
            let p: P = serde_json::from_value(params)?;
            vault.set_routing_mode(p.mode, p.project_root.as_deref())?;
            Ok(serde_json::json!({ "mode": p.mode }))
        }
        "clear_mode" => {
            #[derive(Deserialize)]
            struct P {
                project_root: String,
            }
            let p: P = serde_json::from_value(params)?;
            vault.clear_project_routing_mode(&p.project_root)?;
            let mode = vault.effective_routing_mode(None)?;
            Ok(serde_json::json!({ "mode": mode }))
        }
        "pin_skill" => {
            #[derive(Deserialize)]
            struct P {
                name: String,
                #[serde(default)]
                pinned: bool,
                project_root: Option<String>,
            }
            let p: P = serde_json::from_value(params)?;
            let scope = p
                .project_root
                .as_deref()
                .map(SkillVault::project_scope)
                .unwrap_or_else(|| "global".to_string());
            let items = vault.update_string_list_setting(&scope, "pinned_skills", &p.name, p.pinned)?;
            Ok(serde_json::json!({ "pinned_skills": items }))
        }
        "block_skill" => {
            #[derive(Deserialize)]
            struct P {
                name: String,
                #[serde(default)]
                blocked: bool,
                project_root: Option<String>,
            }
            let p: P = serde_json::from_value(params)?;
            let scope = p
                .project_root
                .as_deref()
                .map(SkillVault::project_scope)
                .unwrap_or_else(|| "global".to_string());
            let items = vault.update_string_list_setting(&scope, "blocked_skills", &p.name, p.blocked)?;
            Ok(serde_json::json!({ "blocked_skills": items }))
        }
        "get_router_config" => Ok(serde_json::to_value(vault.router_config()?)?),
        "set_router_config" => {
            let cfg: RouterConfig = serde_json::from_value(params)?;
            vault.set_router_config(&cfg)?;
            Ok(serde_json::to_value(cfg)?)
        }
        "route" => {
            let req: RouteRequest = serde_json::from_value(params)?;
            let resp = route_skills(vault, &req)?;
            Ok(serde_json::to_value(resp)?)
        }
        "record_activation" => {
            #[derive(Deserialize)]
            struct P {
                skill_id: String,
                manual: bool,
                #[serde(default = "default_true")]
                success: bool,
            }
            let p: P = serde_json::from_value(params)?;
            vault.record_activation(&p.skill_id, p.manual, p.success)?;
            Ok(serde_json::json!({ "ok": true }))
        }
        "session_get" => {
            #[derive(Deserialize)]
            struct P {
                session_id: String,
            }
            let p: P = serde_json::from_value(params)?;
            let (manual_skills, approved_skills, excluded_skills) =
                vault.get_session_skills(&p.session_id)?;
            Ok(serde_json::json!({
                "manual_skills": manual_skills,
                "approved_skills": approved_skills,
                "excluded_skills": excluded_skills,
            }))
        }
        "session_set_skill" => {
            #[derive(Deserialize)]
            struct P {
                session_id: String,
                skill_name: String,
                state: String,
            }
            let p: P = serde_json::from_value(params)?;
            match p.state.as_str() {
                "manual" | "approved" | "excluded" => {
                    vault.set_session_skill_state(&p.session_id, &p.skill_name, &p.state)?;
                    Ok(serde_json::json!({ "ok": true }))
                }
                other => Err(EngineError::InvalidRequest(format!(
                    "invalid session skill state: {other}"
                ))),
            }
        }
        "session_delete_skill" => {
            #[derive(Deserialize)]
            struct P {
                session_id: String,
                skill_name: String,
            }
            let p: P = serde_json::from_value(params)?;
            vault.delete_session_skill(&p.session_id, &p.skill_name)?;
            Ok(serde_json::json!({ "ok": true }))
        }
        "reload" => {
            #[derive(Deserialize, Default)]
            struct P {
                dirs: Vec<String>,
                #[serde(default)]
                builtin_dir: Option<String>,
            }
            let p: P = serde_json::from_value(params).unwrap_or_default();
            let mut reports = Vec::new();
            let mut seen_locations = std::collections::HashSet::new();

            if let Some(builtin) = &p.builtin_dir {
                let bpath = PathBuf::from(builtin);
                if bpath.is_dir() {
                    seen_locations.insert(builtin.clone());
                    reports.push(ingest_directory(
                        vault,
                        &bpath,
                        SourceType::Builtin,
                        Some("builtin://forge"),
                        None,
                        &limits,
                    )?);
                }
            }

            for d in &p.dirs {
                if !seen_locations.insert(d.clone()) {
                    continue;
                }
                let path = PathBuf::from(d);
                if path.exists() {
                    reports.push(ingest_directory(
                        vault,
                        &path,
                        SourceType::Local,
                        Some(d),
                        None,
                        &limits,
                    )?);
                }
            }

            for src in vault.list_sources()? {
                if src.source_type == SourceType::Builtin || src.location == "builtin://forge" {
                    continue;
                }
                if !seen_locations.insert(src.location.clone()) {
                    continue;
                }
                let is_git_loc = src.location.starts_with("https://")
                    || src.location.starts_with("ssh://")
                    || src.location.starts_with("git@");
                if is_git_loc {
                    if let Ok(_spec) = crate::ingestor::parse_git_source_spec(&src.location) {
                        let folder = crate::security::sha256_hex(src.location.as_bytes())[..12].to_string();
                        let dest = cache_root.join("sources").join(folder);
                        if dest.join(".git").exists() {
                            if let Ok(rep) = ingest_git_repository(vault, &src.location, &dest, src.source_type, &limits) {
                                reports.push(rep);
                            }
                        }
                    }
                } else {
                    let path = PathBuf::from(&src.location);
                    if path.exists() {
                        if let Ok(rep) = ingest_directory(vault, &path, src.source_type, Some(&src.location), None, &limits) {
                            reports.push(rep);
                        }
                    }
                }
            }
            Ok(serde_json::to_value(reports)?)
        }
        "reload_skill" => {
            #[derive(Deserialize)]
            struct P {
                name_or_id: String,
            }
            let p: P = serde_json::from_value(params)?;
            let Some(detail) = vault.get_skill(&p.name_or_id)? else {
                return Err(EngineError::NotFound(p.name_or_id));
            };
            let is_git_repo = detail
                .summary
                .source_repository
                .as_deref()
                .map(|r| r.starts_with("https://") || r.starts_with("ssh://") || r.starts_with("git@"))
                .unwrap_or(false);
            let report = if is_git_repo {
                let repo_url = detail.summary.source_repository.as_deref().unwrap_or_default();
                let folder = crate::security::sha256_hex(repo_url.as_bytes())[..12].to_string();
                let dest = cache_root.join("sources").join(folder);
                ingest_git_repository(vault, repo_url, &dest, detail.summary.source_type, &limits)?
            } else if detail.summary.source_type == SourceType::Builtin {
                ingest_directory(
                    vault,
                    Path::new(&detail.summary.source_path),
                    SourceType::Builtin,
                    Some("builtin://forge"),
                    None,
                    &limits,
                )?
            } else {
                ingest_directory(
                    vault,
                    Path::new(&detail.summary.source_path),
                    detail.summary.source_type,
                    detail.summary.source_repository.as_deref(),
                    None,
                    &limits,
                )?
            };
            Ok(serde_json::to_value(report)?)
        }
        other => Err(EngineError::InvalidRequest(format!("unknown RPC method: {other}"))),
    }
}

fn default_local_source() -> SourceType {
    SourceType::Local
}

fn default_git_source() -> SourceType {
    SourceType::OfficialCatalog
}

fn default_search_limit() -> usize {
    15
}

fn default_true() -> bool {
    true
}

fn sanitize_user_search(raw: &str) -> String {
    raw.split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(|t| t.to_ascii_lowercase())
        .filter(|t| t.len() >= 2 || t == "c" || t == "r")
        .map(|t| {
            if t.len() >= 2 {
                format!("(\"{t}\" OR {t}*)")
            } else {
                format!("\"{t}\"")
            }
        })
        .collect::<Vec<_>>()
        .join(" OR ")
}

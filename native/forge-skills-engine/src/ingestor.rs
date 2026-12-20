use crate::error::{EngineError, EngineResult};
use crate::security::sha256_hex;
use crate::types::{
    DiagnosticSeverity, IngestReport, RejectedSkillReport, SourceType, ValidationStatus,
};
use crate::validator::{validate_skill_dir, ValidatorLimits};
use crate::vault::{SkillVault, UpsertOutcome, UpsertSkillInput};
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Deserialize)]
struct AntigravityCatalog {
    #[serde(default)]
    skills: Vec<AntigravityCatalogEntry>,
}

#[derive(Debug, Deserialize)]
struct AntigravityCatalogEntry {
    name: String,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    triggers: Vec<String>,
}

/// Inspect a local checkout / directory for valid `SKILL.md` directories and ingest them into the Vault.
/// Never executes any script inside any candidate directory.
pub fn ingest_directory(
    vault: &mut SkillVault,
    root_dir: &Path,
    source_type: SourceType,
    source_repository: Option<&str>,
    source_revision: Option<&str>,
    limits: &ValidatorLimits,
) -> EngineResult<IngestReport> {
    let resolved_root = if root_dir.is_file() {
        let is_skill_doc = root_dir
            .file_name()
            .and_then(|s| s.to_str())
            .map(|n| n.eq_ignore_ascii_case("SKILL.md"))
            .unwrap_or(false);
        if !is_skill_doc {
            return Err(EngineError::InvalidRequest(format!(
                "Expected a SKILL.md file, a skill folder containing SKILL.md, a parent skills folder, or a Git URL (got file: {})",
                root_dir.display()
            )));
        }
        root_dir.parent().ok_or_else(|| {
            EngineError::InvalidRequest(format!(
                "Cannot determine parent directory for {}",
                root_dir.display()
            ))
        })?
    } else if root_dir.is_dir() {
        root_dir
    } else {
        return Err(EngineError::InvalidRequest(format!(
            "Skill source path does not exist (pass a folder containing SKILL.md, a parent skills folder, a SKILL.md file path, or a Git URL): {}",
            root_dir.display()
        )));
    };

    // Check if resolved_root contains a LICENSE file to record default attribution.
    let default_license = detect_repo_license(resolved_root)
        .or_else(|| resolved_root.parent().and_then(detect_repo_license));

    // Check if Antigravity-style catalog.json sits alongside or one level up for extra tags/triggers.
    let catalog_map = load_catalog_enrichment(resolved_root);

    let skills_root = if resolved_root.join("skills").is_dir() && !resolved_root.join("SKILL.md").is_file() {
        resolved_root.join("skills")
    } else {
        resolved_root.to_path_buf()
    };

    let candidate_dirs = collect_skill_dirs(&skills_root)?;
    let source_id = format!(
        "{}:{}",
        source_type.as_str(),
        &sha256_hex(
            source_repository
                .unwrap_or(&skills_root.to_string_lossy())
                .as_bytes()
        )[..12]
    );

    let mut report = IngestReport {
        source_id: source_id.clone(),
        source_type,
        discovered: candidate_dirs.len(),
        imported: 0,
        updated: 0,
        unchanged: 0,
        rejected: 0,
        warnings: 0,
        revision: source_revision.map(|s| s.to_string()),
        license: default_license.clone(),
        rejections: Vec::new(),
    };

    for dir in candidate_dirs {
        let parsed = match validate_skill_dir(&dir, limits) {
            Ok(p) => p,
            Err(err) => {
                report.rejected += 1;
                report.rejections.push(RejectedSkillReport {
                    path: dir.display().to_string(),
                    name: dir.file_name().and_then(|s| s.to_str()).map(ToOwned::to_owned),
                    reasons: vec![err.to_string()],
                });
                continue;
            }
        };

        if parsed.validation_status == ValidationStatus::Invalid {
            report.rejected += 1;
            let reasons = parsed
                .diagnostics
                .iter()
                .filter(|d| d.severity == DiagnosticSeverity::Error)
                .map(|d| format!("[{}] {}", d.code, d.message))
                .collect();
            report.rejections.push(RejectedSkillReport {
                path: dir.display().to_string(),
                name: Some(parsed.name.clone()),
                reasons,
            });
            continue;
        }

        if parsed.validation_status == ValidationStatus::Warning {
            report.warnings += 1;
        }

        let extra_tags = catalog_map
            .get(&parsed.name)
            .cloned()
            .unwrap_or_default();

        let (_id, outcome) = vault.upsert_skill(UpsertSkillInput {
            parsed,
            source_type,
            source_repository: source_repository.map(|s| s.to_string()),
            source_path: dir.to_string_lossy().into_owned(),
            source_revision: source_revision.map(|s| s.to_string()),
            extra_tags,
            default_license: default_license.clone(),
        })?;

        match outcome {
            UpsertOutcome::Inserted => report.imported += 1,
            UpsertOutcome::Updated => report.updated += 1,
            UpsertOutcome::Unchanged => report.unchanged += 1,
        }
    }

    vault.record_source_sync(
        &source_id,
        source_type,
        source_repository.unwrap_or(&skills_root.to_string_lossy()),
        source_revision,
        default_license.as_deref(),
        report.discovered,
        report.imported + report.updated + report.unchanged,
        report.rejected,
    )?;

    Ok(report)
}

/// Parsed Git clone specification supporting full repositories and browser subdirectory URLs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitSourceSpec {
    pub clone_url: String,
    pub branch: Option<String>,
    pub subdir: Option<String>,
}

/// Parse a Git URL or browser tree URL (`https://github.com/owner/repo/tree/<branch>/<subdir>`,
/// `https://gitlab.com/owner/repo/-/tree/<branch>/<subdir>`, or `<repo>#<subdir>`) safely.
pub fn parse_git_source_spec(raw: &str) -> EngineResult<GitSourceSpec> {
    let trimmed = raw.trim();
    validate_git_source_url(trimmed)?;

    // Support explicit `#subdir` fragment syntax
    if let Some((base, frag)) = trimmed.split_once('#') {
        let subdir = normalize_git_subdir(frag)?;
        return Ok(GitSourceSpec {
            clone_url: base.trim().trim_end_matches('/').to_string(),
            branch: None,
            subdir,
        });
    }

    // Support GitHub / GitLab tree URLs: https://github.com/owner/repo/tree/main/skills/foo
    if let Some(scheme_end) = trimmed.find("://") {
        let after_scheme = &trimmed[scheme_end + 3..];
        let parts: Vec<&str> = after_scheme.split('/').filter(|p| !p.is_empty()).collect();
        // parts[0] = host, parts[1] = owner, parts[2] = repo
        if parts.len() >= 5 {
            let tree_idx = if parts[3] == "tree" {
                Some(3)
            } else if parts.len() >= 6 && parts[3] == "-" && parts[4] == "tree" {
                Some(4)
            } else {
                None
            };
            if let Some(idx) = tree_idx {
                if let Some(&branch) = parts.get(idx + 1) {
                    if branch.starts_with('-') || branch == ".." {
                        return Err(EngineError::Security(format!(
                            "rejected unsafe git branch in URL: {raw}"
                        )));
                    }
                    let scheme = &trimmed[..scheme_end + 3];
                    let clone_url = format!("{scheme}{}/{}/{}.git", parts[0], parts[1], parts[2]);
                    let raw_sub = parts[idx + 2..].join("/");
                    let subdir = normalize_git_subdir(&raw_sub)?;
                    return Ok(GitSourceSpec {
                        clone_url,
                        branch: Some(branch.to_string()),
                        subdir,
                    });
                }
            }
        }
    }

    Ok(GitSourceSpec {
        clone_url: trimmed.trim_end_matches('/').to_string(),
        branch: None,
        subdir: None,
    })
}

fn normalize_git_subdir(raw: &str) -> EngineResult<Option<String>> {
    let trimmed = raw.trim().trim_matches('/');
    if trimmed.is_empty() {
        return Ok(None);
    }
    let mut clean = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." || seg.contains('\\') || seg.starts_with('-') {
            return Err(EngineError::Security(format!(
                "rejected unsafe repository subdirectory path: {raw}"
            )));
        }
        clean.push(seg);
    }
    if clean.is_empty() {
        Ok(None)
    } else {
        Ok(Some(clean.join("/")))
    }
}

/// Clone or fast-forward a Git repository safely (using direct argv — never a shell)
/// into `cache_dir` and ingest its validated skills into the Vault.
pub fn ingest_git_repository(
    vault: &mut SkillVault,
    repo_url: &str,
    cache_dir: &Path,
    source_type: SourceType,
    limits: &ValidatorLimits,
) -> EngineResult<IngestReport> {
    let spec = parse_git_source_spec(repo_url)?;
    if let Some(parent) = cache_dir.parent() {
        fs::create_dir_all(parent).map_err(|source| EngineError::Io {
            path: parent.display().to_string(),
            source,
        })?;
    }

    if cache_dir.join(".git").exists() {
        if let Some(branch) = &spec.branch {
            run_git(&[
                "-C",
                &cache_dir.to_string_lossy(),
                "fetch",
                "--depth",
                "1",
                "origin",
                branch,
            ])?;
        } else {
            run_git(&["-C", &cache_dir.to_string_lossy(), "fetch", "--depth", "1", "origin"])?;
        }
        run_git(&["-C", &cache_dir.to_string_lossy(), "reset", "--hard", "FETCH_HEAD"])?;
    } else {
        if cache_dir.exists() {
            fs::remove_dir_all(cache_dir).map_err(|source| EngineError::Io {
                path: cache_dir.display().to_string(),
                source,
            })?;
        }
        if let Some(branch) = &spec.branch {
            run_git(&[
                "clone",
                "--depth",
                "1",
                "--branch",
                branch,
                &spec.clone_url,
                &cache_dir.to_string_lossy(),
            ])?;
        } else {
            run_git(&["clone", "--depth", "1", &spec.clone_url, &cache_dir.to_string_lossy()])?;
        }
    }

    let ingest_root = match &spec.subdir {
        Some(sub) => {
            let joined = cache_dir.join(sub);
            if !joined.exists() {
                return Err(EngineError::InvalidRequest(format!(
                    "Subdirectory \"{sub}\" was not found in Git repository {}",
                    spec.clone_url
                )));
            }
            joined
        }
        None => cache_dir.to_path_buf(),
    };

    let rev = git_rev_parse(cache_dir);
    ingest_directory(
        vault,
        &ingest_root,
        source_type,
        Some(repo_url.trim()),
        rev.as_deref(),
        limits,
    )
}

/// Restrict git sources to safe HTTPS / SSH / file remotes without argument injection.
pub fn validate_git_source_url(url: &str) -> EngineResult<()> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return Err(EngineError::Security(format!(
            "rejected potentially unsafe git source URL: {url}"
        )));
    }
    let allowed = trimmed.starts_with("https://")
        || trimmed.starts_with("ssh://")
        || trimmed.starts_with("git@");
    if !allowed {
        return Err(EngineError::Security(format!(
            "git source must use https://, ssh://, or git@ scheme: {url}"
        )));
    }
    Ok(())
}

fn run_git(args: &[&str]) -> EngineResult<String> {
    let out = Command::new("git")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .output()
        .map_err(|source| EngineError::Io {
            path: "git".to_string(),
            source,
        })?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let lower = stderr.to_ascii_lowercase();
        let hint = if lower.contains("authentication failed")
            || lower.contains("could not read username")
            || lower.contains("permission denied")
            || lower.contains("terminal prompts disabled")
        {
            "Git authentication failed or repository requires credentials"
        } else if lower.contains("could not resolve host")
            || lower.contains("failed to connect")
            || lower.contains("unable to access")
            || lower.contains("timed out")
        {
            "Network error reaching Git remote"
        } else if lower.contains("remote branch") || lower.contains("couldn't find remote ref") {
            "Requested branch was not found in repository"
        } else if lower.contains("repository not found") || lower.contains("not found") {
            "Git repository was not found"
        } else {
            "Git command failed"
        };
        return Err(EngineError::Command(format!(
            "{hint}: {stderr}"
        )));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn git_rev_parse(repo_dir: &Path) -> Option<String> {
    run_git(&["-C", &repo_dir.to_string_lossy(), "rev-parse", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn collect_skill_dirs(root: &Path) -> EngineResult<Vec<PathBuf>> {
    let mut dirs = Vec::new();
    collect_skill_dirs_recursive(root, 0, &mut dirs)?;
    dirs.sort();
    dirs.dedup();
    Ok(dirs)
}

fn collect_skill_dirs_recursive(root: &Path, depth: usize, dirs: &mut Vec<PathBuf>) -> EngineResult<()> {
    if depth > 4 {
        return Ok(());
    }
    if root.join("SKILL.md").is_file() {
        dirs.push(root.to_path_buf());
        return Ok(());
    }
    let entries = fs::read_dir(root).map_err(|source| EngineError::Io {
        path: root.display().to_string(),
        source,
    })?;
    for entry in entries {
        let entry = entry.map_err(|source| EngineError::Io {
            path: root.display().to_string(),
            source,
        })?;
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() || !file_type.is_dir() {
            continue;
        }
        let fname = entry.file_name();
        let name_str = fname.to_string_lossy();
        if name_str.starts_with('.') || name_str == "node_modules" || name_str == "target" {
            continue;
        }
        collect_skill_dirs_recursive(&entry.path(), depth + 1, dirs)?;
    }
    Ok(())
}

fn detect_repo_license(root: &Path) -> Option<String> {
    for candidate in ["LICENSE", "LICENSE.md", "LICENSE.txt"] {
        let path = root.join(candidate);
        if path.is_file() {
            if let Ok(text) = fs::read_to_string(&path) {
                let head = text.lines().take(5).collect::<Vec<_>>().join(" ");
                if head.contains("MIT License") {
                    return Some("MIT".to_string());
                }
                if head.contains("Apache License") {
                    return Some("Apache-2.0".to_string());
                }
                return Some(candidate.to_string());
            }
        }
    }
    None
}

fn load_catalog_enrichment(root: &Path) -> HashMap<String, Vec<String>> {
    let mut map = HashMap::new();
    for candidate in [root.join("catalog.json"), root.parent().map(|p| p.join("catalog.json")).unwrap_or_default()] {
        if !candidate.is_file() {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&candidate) {
            if let Ok(parsed) = serde_json::from_str::<AntigravityCatalog>(&raw) {
                for entry in parsed.skills {
                    let mut tags = Vec::new();
                    if let Some(cat) = entry.category {
                        let c = cat.trim().to_ascii_lowercase();
                        if !c.is_empty() && c != "general" {
                            tags.push(c);
                        }
                    }
                    tags.extend(entry.tags.into_iter().map(|t| t.trim().to_ascii_lowercase()));
                    tags.extend(
                        entry
                            .triggers
                            .into_iter()
                            .take(6)
                            .map(|t| t.trim().to_ascii_lowercase()),
                    );
                    tags.retain(|t| t.len() >= 2);
                    tags.sort();
                    tags.dedup();
                    map.insert(entry.name, tags);
                }
                break;
            }
        }
    }
    map
}

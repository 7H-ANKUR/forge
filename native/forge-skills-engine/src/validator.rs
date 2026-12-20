use crate::error::{EngineError, EngineResult};
use crate::security::{
    classify_skill_file, contain_relative_path, is_executable_path, screen_skill_security, sha256_hex,
};
use crate::types::{
    DiagnosticSeverity, ParsedSkill, SkillFileEntry, ValidationDiagnostic, ValidationStatus,
};
use regex::Regex;
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use std::sync::OnceLock;
use walkdir::WalkDir;

pub const DEFAULT_MAX_SKILL_MD_BYTES: usize = 256 * 1024; // 256 KiB
pub const DEFAULT_MAX_SKILL_DIR_BYTES: u64 = 10 * 1024 * 1024; // 10 MiB

fn name_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[a-z0-9]+(?:-[a-z0-9]+)*$").expect("valid name regex"))
}

fn ref_link_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?m)(?:`((?:scripts|references|resources|assets)/[^`\s)]+)`|\[[^\]]+\]\(((?:scripts|references|resources|assets)/[^)\s]+)\))"#)
            .expect("valid ref regex")
    })
}

fn path_token_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?m)(?:`(\.\./[^`\s)]+)`|\[[^\]]+\]\((\.\./[^)\s]+)\))"#)
            .expect("valid traversal regex")
    })
}

#[derive(Debug, Deserialize)]
struct FrontmatterRaw {
    name: Option<String>,
    description: Option<String>,
    version: Option<String>,
    license: Option<String>,
    compatibility: Option<CompatibilityField>,
    metadata: Option<BTreeMap<String, serde_yaml_ng::Value>>,
    #[serde(rename = "allowed-tools")]
    allowed_tools: Option<AllowedToolsField>,
    tags: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum CompatibilityField {
    Text(String),
    List(Vec<String>),
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum AllowedToolsField {
    Text(String),
    List(Vec<String>),
}

#[derive(Debug, Clone)]
pub struct ValidatorLimits {
    pub max_skill_md_bytes: usize,
    pub max_skill_dir_bytes: u64,
}

impl Default for ValidatorLimits {
    fn default() -> Self {
        Self {
            max_skill_md_bytes: DEFAULT_MAX_SKILL_MD_BYTES,
            max_skill_dir_bytes: DEFAULT_MAX_SKILL_DIR_BYTES,
        }
    }
}

/// Split leading YAML frontmatter (`--- ... ---`) cleanly, supporting LF and CRLF line endings.
fn split_frontmatter(raw: &str) -> Result<(String, String), String> {
    let trimmed = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let normalized = trimmed.replace("\r\n", "\n");
    if !normalized.starts_with("---\n") {
        return Err("missing opening YAML frontmatter delimiter '---'".to_string());
    }
    let rest = &normalized[4..];
    if let Some(idx) = rest.find("\n---\n") {
        let yaml = rest[..idx].to_string();
        let body = rest[idx + 5..].trim().to_string();
        Ok((yaml, body))
    } else if let Some(stripped) = rest.strip_suffix("\n---") {
        Ok((stripped.to_string(), String::new()))
    } else {
        Err("missing closing YAML frontmatter delimiter '---'".to_string())
    }
}

/// Extract positive cues from "## Use this skill when" and negative cues from "## Do not use this skill when".
fn extract_section_cues(body: &str) -> (Vec<String>, Vec<String>) {
    let mut positive = Vec::new();
    let mut negative = Vec::new();
    #[derive(Copy, Clone, Eq, PartialEq)]
    enum Section {
        None,
        Positive,
        Negative,
    }
    let mut current = Section::None;
    for line in body.lines() {
        let trimmed = line.trim();
        if let Some(heading) = trimmed.strip_prefix('#') {
            let h = heading.trim_start_matches('#').trim().to_ascii_lowercase();
            if h.contains("do not use this skill") || h.contains("when not to use") || h.contains("don't use") {
                current = Section::Negative;
            } else if h.contains("use this skill when") || h == "when to use" {
                current = Section::Positive;
            } else {
                current = Section::None;
            }
            continue;
        }
        if let Some(bullet) = trimmed.strip_prefix("- ").or_else(|| trimmed.strip_prefix("* ")) {
            let cleaned = bullet.trim();
            if cleaned.is_empty() {
                continue;
            }
            match current {
                Section::Positive => positive.push(cleaned.to_string()),
                Section::Negative => negative.push(cleaned.to_string()),
                Section::None => {}
            }
        }
    }
    (positive, negative)
}

/// Approximate token estimate (`ceil(chars / 4)` with small framing overhead).
pub fn estimate_tokens(text: &str) -> usize {
    (text.chars().count() + 3) / 4 + 24
}

/// Validate a skill directory containing `SKILL.md` against the Agent Skills specification.
pub fn validate_skill_dir(skill_dir: &Path, limits: &ValidatorLimits) -> EngineResult<ParsedSkill> {
    if !skill_dir.is_dir() {
        return Err(EngineError::Validation(format!(
            "skill directory does not exist: {}",
            skill_dir.display()
        )));
    }
    let skill_md_path = skill_dir.join("SKILL.md");
    if !skill_md_path.is_file() {
        return Err(EngineError::Validation(format!(
            "missing required SKILL.md at {}",
            skill_md_path.display()
        )));
    }
    let meta = fs::metadata(&skill_md_path).map_err(|source| EngineError::Io {
        path: skill_md_path.display().to_string(),
        source,
    })?;
    if meta.len() as usize > limits.max_skill_md_bytes {
        return Err(EngineError::Validation(format!(
            "SKILL.md exceeds size limit ({} > {} bytes)",
            meta.len(),
            limits.max_skill_md_bytes
        )));
    }

    let raw_content = fs::read_to_string(&skill_md_path).map_err(|source| EngineError::Io {
        path: skill_md_path.display().to_string(),
        source,
    })?;

    let mut diagnostics: Vec<ValidationDiagnostic> = Vec::new();
    let (yaml_str, body_markdown) = match split_frontmatter(&raw_content) {
        Ok(parts) => parts,
        Err(reason) => {
            diagnostics.push(ValidationDiagnostic {
                severity: DiagnosticSeverity::Error,
                code: "VAL_FRONTMATTER_MISSING".to_string(),
                message: reason,
            });
            (String::new(), raw_content.clone())
        }
    };

    let parsed_yaml: Option<FrontmatterRaw> = if yaml_str.is_empty() {
        None
    } else {
        match serde_yaml_ng::from_str::<FrontmatterRaw>(&yaml_str) {
            Ok(fm) => Some(fm),
            Err(err) => {
                diagnostics.push(ValidationDiagnostic {
                    severity: DiagnosticSeverity::Error,
                    code: "VAL_YAML_INVALID".to_string(),
                    message: format!("invalid YAML frontmatter: {err}"),
                });
                None
            }
        }
    };

    let dir_name = skill_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("unknown")
        .to_string();

    let name = parsed_yaml
        .as_ref()
        .and_then(|fm| fm.name.as_ref())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    if name.is_empty() {
        diagnostics.push(ValidationDiagnostic {
            severity: DiagnosticSeverity::Error,
            code: "VAL_NAME_REQUIRED".to_string(),
            message: "frontmatter 'name' is required".to_string(),
        });
    } else {
        if name.len() > 64 {
            diagnostics.push(ValidationDiagnostic {
                severity: DiagnosticSeverity::Error,
                code: "VAL_NAME_LENGTH".to_string(),
                message: format!("skill name exceeds 64 characters ({})", name.len()),
            });
        }
        if !name_regex().is_match(&name) {
            diagnostics.push(ValidationDiagnostic {
                severity: DiagnosticSeverity::Error,
                code: "VAL_NAME_FORMAT".to_string(),
                message: format!(
                    "skill name '{name}' must be lowercase alphanumeric with single hyphen separators"
                ),
            });
        }
        if name != dir_name {
            diagnostics.push(ValidationDiagnostic {
                severity: DiagnosticSeverity::Warning,
                code: "VAL_DIR_NAME_MISMATCH".to_string(),
                message: format!("frontmatter name '{name}' differs from directory name '{dir_name}'"),
            });
        }
    }

    let description = parsed_yaml
        .as_ref()
        .and_then(|fm| fm.description.as_ref())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    if description.is_empty() {
        diagnostics.push(ValidationDiagnostic {
            severity: DiagnosticSeverity::Error,
            code: "VAL_DESCRIPTION_REQUIRED".to_string(),
            message: "frontmatter 'description' is required and must be non-empty".to_string(),
        });
    } else {
        if description.chars().count() > 1024 {
            diagnostics.push(ValidationDiagnostic {
                severity: DiagnosticSeverity::Warning,
                code: "VAL_DESCRIPTION_LONG".to_string(),
                message: format!(
                    "description length ({}) exceeds recommended 1024 characters",
                    description.chars().count()
                ),
            });
        }
        if description.chars().count() < 12 {
            diagnostics.push(ValidationDiagnostic {
                severity: DiagnosticSeverity::Warning,
                code: "VAL_DESCRIPTION_SHORT".to_string(),
                message: "description is too brief to support reliable discovery".to_string(),
            });
        }
    }

    if body_markdown.trim().is_empty() {
        diagnostics.push(ValidationDiagnostic {
            severity: DiagnosticSeverity::Error,
            code: "VAL_BODY_EMPTY".to_string(),
            message: "SKILL.md markdown instruction body cannot be empty".to_string(),
        });
    }

    let mut metadata_map = BTreeMap::new();
    let mut version = None;
    let mut license = None;
    let mut compatibility = None;
    let mut allowed_tools = Vec::new();
    let mut tags: BTreeSet<String> = BTreeSet::new();

    if let Some(fm) = parsed_yaml {
        version = fm.version.clone();
        license = fm.license.clone();
        compatibility = fm.compatibility.map(|c| match c {
            CompatibilityField::Text(s) => s,
            CompatibilityField::List(items) => items.join(", "),
        });
        if let Some(tools) = fm.allowed_tools {
            match tools {
                AllowedToolsField::Text(s) => {
                    for tok in s.split(|c: char| c.is_whitespace() || c == ',') {
                        let t = tok.trim();
                        if !t.is_empty() {
                            allowed_tools.push(t.to_string());
                        }
                    }
                }
                AllowedToolsField::List(list) => {
                    for item in list {
                        let t = item.trim();
                        if !t.is_empty() {
                            allowed_tools.push(t.to_string());
                        }
                    }
                }
            }
        }
        if let Some(tlist) = fm.tags {
            for t in tlist {
                let norm = t.trim().to_ascii_lowercase();
                if !norm.is_empty() {
                    tags.insert(norm);
                }
            }
        }
        if let Some(meta) = fm.metadata {
            for (k, v) in meta {
                let rendered = match v {
                    serde_yaml_ng::Value::String(s) => s,
                    serde_yaml_ng::Value::Number(n) => n.to_string(),
                    serde_yaml_ng::Value::Bool(b) => b.to_string(),
                    other => serde_json::to_string(&other).unwrap_or_default(),
                };
                if k == "version" && version.is_none() {
                    version = Some(rendered.clone());
                }
                if k == "tags" {
                    for part in rendered.split(',') {
                        let norm = part.trim().to_ascii_lowercase();
                        if !norm.is_empty() {
                            tags.insert(norm);
                        }
                    }
                }
                metadata_map.insert(k, rendered);
            }
        }
    }

    // Derive additional kebab-case name tags cleanly (without noisy boilerplate words).
    for segment in name.split('-') {
        if segment.len() >= 2 && !matches!(segment, "for" | "and" | "the" | "with") {
            tags.insert(segment.to_string());
        }
    }

    // Walk directory files (never executing scripts, rejecting traversal/size abuse).
    let canon_root = fs::canonicalize(skill_dir).map_err(|source| EngineError::Io {
        path: skill_dir.display().to_string(),
        source,
    })?;
    let mut files = Vec::new();
    let mut total_bytes: u64 = 0;

    for entry in WalkDir::new(skill_dir).follow_links(false) {
        let entry = match entry {
            Ok(e) => e,
            Err(err) => {
                diagnostics.push(ValidationDiagnostic {
                    severity: DiagnosticSeverity::Error,
                    code: "VAL_WALK_ERROR".to_string(),
                    message: format!("failed to inspect skill directory entry: {err}"),
                });
                continue;
            }
        };
        if entry.path_is_symlink() {
            let target = fs::canonicalize(entry.path());
            if target.map(|t| !t.starts_with(&canon_root)).unwrap_or(true) {
                diagnostics.push(ValidationDiagnostic {
                    severity: DiagnosticSeverity::Error,
                    code: "SEC_SYMLINK_ESCAPE".to_string(),
                    message: format!(
                        "symlink points outside skill directory: {}",
                        entry.path().display()
                    ),
                });
                continue;
            }
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(skill_dir)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();
        if rel.is_empty() {
            continue;
        }
        let fmeta = entry.metadata().map_err(|source| EngineError::Io {
            path: entry.path().display().to_string(),
            source: source.into(),
        })?;
        total_bytes = total_bytes.saturating_add(fmeta.len());
        if total_bytes > limits.max_skill_dir_bytes {
            diagnostics.push(ValidationDiagnostic {
                severity: DiagnosticSeverity::Error,
                code: "VAL_DIR_TOO_LARGE".to_string(),
                message: format!(
                    "skill directory exceeds {} byte limit",
                    limits.max_skill_dir_bytes
                ),
            });
            break;
        }
        let bytes = fs::read(entry.path()).map_err(|source| EngineError::Io {
            path: entry.path().display().to_string(),
            source,
        })?;
        let file_hash = sha256_hex(&bytes);
        let kind = classify_skill_file(&rel);
        let mode_exec = is_posix_exec(&fmeta);
        let executable_flag = is_executable_path(&rel, mode_exec);
        files.push(SkillFileEntry {
            relative_path: rel,
            kind,
            size_bytes: fmeta.len(),
            content_hash: file_hash,
            executable_flag,
        });
    }
    files.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));

    // Check explicit traversal links inside markdown instructions.
    for cap in path_token_regex().captures_iter(&body_markdown) {
        if let Some(m) = cap.get(1).or_else(|| cap.get(2)) {
            diagnostics.push(ValidationDiagnostic {
                severity: DiagnosticSeverity::Error,
                code: "SEC_PATH_TRAVERSAL_REF".to_string(),
                message: format!(
                    "SKILL.md references path escaping skill directory: {}",
                    m.as_str()
                ),
            });
        }
    }

    // Verify referenced scripts/references/resources/assets actually exist and stay contained.
    let mut checked_refs = BTreeSet::new();
    for cap in ref_link_regex().captures_iter(&body_markdown) {
        if let Some(m) = cap.get(1).or_else(|| cap.get(2)) {
            let rel_ref = m.as_str().trim_end_matches(['.', ',', ';', ':']);
            if !checked_refs.insert(rel_ref.to_string()) {
                continue;
            }
            if contain_relative_path(skill_dir, rel_ref).is_err() {
                diagnostics.push(ValidationDiagnostic {
                    severity: DiagnosticSeverity::Warning,
                    code: "VAL_MISSING_REF".to_string(),
                    message: format!("referenced supporting file not found: {rel_ref}"),
                });
            }
        }
    }

    // Security screening diagnostics.
    diagnostics.extend(screen_skill_security(&body_markdown, &files));

    // Compute aggregate content hash across SKILL.md + sorted supporting files.
    let mut combined_hash_input = String::new();
    for f in &files {
        combined_hash_input.push_str(&f.relative_path);
        combined_hash_input.push(':');
        combined_hash_input.push_str(&f.content_hash);
        combined_hash_input.push('\n');
    }
    let content_hash = sha256_hex(combined_hash_input.as_bytes());
    let has_scripts = files
        .iter()
        .any(|f| f.kind == crate::types::SkillFileKind::Script || f.executable_flag);
    let (positive_cues, negative_cues) = extract_section_cues(&body_markdown);
    let token_estimate = estimate_tokens(&body_markdown);

    let has_error = diagnostics
        .iter()
        .any(|d| d.severity == DiagnosticSeverity::Error);
    let has_warning = diagnostics
        .iter()
        .any(|d| d.severity == DiagnosticSeverity::Warning);
    let validation_status = if has_error {
        ValidationStatus::Invalid
    } else if has_warning {
        ValidationStatus::Warning
    } else {
        ValidationStatus::Valid
    };

    let effective_name = if name.is_empty() { dir_name } else { name };

    Ok(ParsedSkill {
        name: effective_name,
        description,
        version,
        license,
        compatibility,
        metadata: metadata_map,
        allowed_tools,
        tags: tags.into_iter().collect(),
        positive_cues,
        negative_cues,
        body_markdown,
        token_estimate,
        content_hash,
        files,
        has_scripts,
        validation_status,
        diagnostics,
    })
}

#[cfg(unix)]
fn is_posix_exec(meta: &fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn is_posix_exec(_meta: &fs::Metadata) -> bool {
    false
}

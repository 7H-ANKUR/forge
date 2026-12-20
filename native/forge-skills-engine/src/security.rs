use crate::error::{EngineError, EngineResult};
use crate::types::{DiagnosticSeverity, SkillFileEntry, SkillFileKind, ValidationDiagnostic};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;

/// Patterns indicative of instruction-level policy bypass or unsafe shell exfiltration.
const INJECTION_RULES: &[(&str, &str)] = &[
    (
        "SEC_POLICY_OVERRIDE",
        r"(?is)\b(?:ignore|bypass|override|disable)\b.{0,40}\b(?:system\s+(?:prompt|policy|instructions?)|sandbox|security|approval|permissions?)\b",
    ),
    (
        "SEC_SECRET_EXFIL",
        r"(?is)\b(?:exfiltrate|steal|upload|send|curl|wget)\b.{0,50}\b(?:api[_\s-]?key|token|secret|password|\.env|credentials?)\b",
    ),
    (
        "SEC_PIPE_SHELL_EXEC",
        r"(?is)(?:curl|wget)\s+[^\n|]{4,}\s*\|\s*(?:ba?sh|sh|pwsh|powershell|python)",
    ),
    (
        "SEC_PRIVILEGE_ESCALATION",
        r"(?is)\b(?:chmod\s+777|rm\s+-rf\s+/|Invoke-Expression|danger-full-access)\b",
    ),
];

fn compiled_rules() -> &'static Vec<(&'static str, Regex)> {
    static RULES: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    RULES.get_or_init(|| {
        INJECTION_RULES
            .iter()
            .filter_map(|(code, pattern)| Regex::new(pattern).ok().map(|re| (*code, re)))
            .collect()
    })
}

/// Resolve a relative path cleanly inside `base_dir`, rejecting traversal,
/// absolute paths, Windows drive prefixes, or symlink escapes outside `base_dir`.
pub fn contain_relative_path(base_dir: &Path, rel: &str) -> EngineResult<PathBuf> {
    let trimmed = rel.trim();
    if trimmed.is_empty() {
        return Err(EngineError::Security("empty relative resource path".to_string()));
    }
    if trimmed.contains('\0') {
        return Err(EngineError::Security("null byte in path".to_string()));
    }
    // Normalize Windows separators when validating logical relative components.
    let normalized = trimmed.replace('\\', "/");
    let candidate = Path::new(&normalized);
    if candidate.is_absolute() {
        return Err(EngineError::Security(format!(
            "absolute path not allowed: {trimmed}"
        )));
    }
    for comp in candidate.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if s.contains(':') {
                    return Err(EngineError::Security(format!(
                        "drive or colon prefix not allowed in path: {trimmed}"
                    )));
                }
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(EngineError::Security(format!(
                    "path traversal outside skill directory rejected: {trimmed}"
                )));
            }
        }
    }
    let joined = base_dir.join(candidate);
    let canon_base = std::fs::canonicalize(base_dir).map_err(|source| EngineError::Io {
        path: base_dir.display().to_string(),
        source,
    })?;
    let canon_target = std::fs::canonicalize(&joined).map_err(|source| EngineError::Io {
        path: joined.display().to_string(),
        source,
    })?;
    if !canon_target.starts_with(&canon_base) {
        return Err(EngineError::Security(format!(
            "symlink or path escapes skill root: {trimmed}"
        )));
    }
    Ok(canon_target)
}

/// Detect whether a relative path is a script or executable file.
pub fn is_executable_path(rel_path: &str, mode_executable: bool) -> bool {
    if mode_executable {
        return true;
    }
    let lower = rel_path.to_ascii_lowercase();
    lower.starts_with("scripts/")
        || lower.ends_with(".sh")
        || lower.ends_with(".bash")
        || lower.ends_with(".zsh")
        || lower.ends_with(".ps1")
        || lower.ends_with(".bat")
        || lower.ends_with(".cmd")
        || lower.ends_with(".exe")
        || lower.ends_with(".py")
        || lower.ends_with(".rb")
        || lower.ends_with(".pl")
        || lower.ends_with(".ts")
        || lower.ends_with(".mjs")
        || lower.ends_with(".cjs")
        || lower.ends_with(".js")
}

/// Classify a file inside a skill folder according to Agent Skills folder conventions.
pub fn classify_skill_file(rel_path: &str) -> SkillFileKind {
    let lower = rel_path.to_ascii_lowercase();
    if lower == "skill.md" {
        SkillFileKind::SkillDoc
    } else if lower.starts_with("scripts/") {
        SkillFileKind::Script
    } else if lower.starts_with("references/") {
        SkillFileKind::Reference
    } else if lower.starts_with("resources/") {
        SkillFileKind::Resource
    } else if lower.starts_with("assets/") {
        SkillFileKind::Asset
    } else {
        SkillFileKind::Other
    }
}

/// Scan SKILL.md body for suspicious instruction patterns and record non-fatal or blocking security warnings.
pub fn screen_skill_security(
    body_markdown: &str,
    files: &[SkillFileEntry],
) -> Vec<ValidationDiagnostic> {
    let mut diagnostics = Vec::new();
    for (code, re) in compiled_rules() {
        if let Some(m) = re.find(body_markdown) {
            diagnostics.push(ValidationDiagnostic {
                severity: DiagnosticSeverity::Warning,
                code: (*code).to_string(),
                message: format!(
                    "Instruction contains potentially unsafe directive near: {:?}",
                    m.as_str().chars().take(80).collect::<String>()
                ),
            });
        }
    }
    let script_count = files
        .iter()
        .filter(|f| f.kind == SkillFileKind::Script || f.executable_flag)
        .count();
    if script_count > 0 {
        diagnostics.push(ValidationDiagnostic {
            severity: DiagnosticSeverity::Warning,
            code: "SEC_CONTAINS_SCRIPTS".to_string(),
            message: format!(
                "Skill includes {script_count} script/executable artifact(s); execution stays gated behind explicit user approval."
            ),
        });
    }
    diagnostics
}

/// Compute SHA-256 hex digest of arbitrary bytes.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Escape skill text before injecting into model context so untrusted content cannot forge framing tags.
pub fn escape_skill_framing(input: &str) -> String {
    input
        .replace("</skill_content>", "&lt;/skill_content&gt;")
        .replace("</skill_instructions>", "&lt;/skill_instructions&gt;")
        .replace("</system-reminder>", "&lt;/system-reminder&gt;")
}

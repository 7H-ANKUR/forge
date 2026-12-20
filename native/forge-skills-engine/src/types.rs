use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Supported skill source provenance types.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceType {
    Builtin,
    OfficialCatalog,
    Git,
    Local,
    Project,
    User,
}

impl SourceType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Builtin => "builtin",
            Self::OfficialCatalog => "official_catalog",
            Self::Git => "git",
            Self::Local => "local",
            Self::Project => "project",
            Self::User => "user",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw {
            "builtin" => Self::Builtin,
            "official_catalog" => Self::OfficialCatalog,
            "git" => Self::Git,
            "project" => Self::Project,
            "user" => Self::User,
            _ => Self::Local,
        }
    }

    /// Resolution precedence rank (lower wins duplicate skill IDs).
    pub fn priority_rank(self) -> u8 {
        match self {
            Self::Project => 1,
            Self::User => 2,
            Self::Builtin => 3,
            Self::Local => 4,
            Self::OfficialCatalog => 5,
            Self::Git => 6,
        }
    }
}

/// Trust tier assigned to each skill in the Vault.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrustLevel {
    Builtin,
    UserTrusted,
    ImportedReviewed,
    ImportedUnreviewed,
    Rejected,
}

impl TrustLevel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Builtin => "builtin",
            Self::UserTrusted => "user_trusted",
            Self::ImportedReviewed => "imported_reviewed",
            Self::ImportedUnreviewed => "imported_unreviewed",
            Self::Rejected => "rejected",
        }
    }

    pub fn from_str(raw: &str) -> Option<Self> {
        match raw {
            "builtin" => Some(Self::Builtin),
            "user_trusted" => Some(Self::UserTrusted),
            "imported_reviewed" => Some(Self::ImportedReviewed),
            "imported_unreviewed" => Some(Self::ImportedUnreviewed),
            "rejected" => Some(Self::Rejected),
            _ => None,
        }
    }

    pub fn requires_script_approval(self) -> bool {
        !matches!(self, Self::Builtin | Self::UserTrusted)
    }

    pub fn is_activatable(self) -> bool {
        !matches!(self, Self::Rejected)
    }
}

/// Automatic skill selection modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RoutingMode {
    Off,
    Suggest,
    Auto,
}

impl Default for RoutingMode {
    fn default() -> Self {
        Self::Auto
    }
}

impl RoutingMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Suggest => "suggest",
            Self::Auto => "auto",
        }
    }

    pub fn from_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "off" => Some(Self::Off),
            "suggest" => Some(Self::Suggest),
            "auto" => Some(Self::Auto),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ValidationStatus {
    Valid,
    Warning,
    Invalid,
}

impl ValidationStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Valid => "valid",
            Self::Warning => "warning",
            Self::Invalid => "invalid",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw {
            "valid" => Self::Valid,
            "warning" => Self::Warning,
            _ => Self::Invalid,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticSeverity {
    Error,
    Warning,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ValidationDiagnostic {
    pub severity: DiagnosticSeverity,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SkillFileKind {
    SkillDoc,
    Script,
    Reference,
    Resource,
    Asset,
    Other,
}

impl SkillFileKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::SkillDoc => "skill_doc",
            Self::Script => "script",
            Self::Reference => "reference",
            Self::Resource => "resource",
            Self::Asset => "asset",
            Self::Other => "other",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw {
            "skill_doc" => Self::SkillDoc,
            "script" => Self::Script,
            "reference" => Self::Reference,
            "resource" => Self::Resource,
            "asset" => Self::Asset,
            _ => Self::Other,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillFileEntry {
    pub relative_path: String,
    pub kind: SkillFileKind,
    pub size_bytes: u64,
    pub content_hash: String,
    pub executable_flag: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedSkill {
    pub name: String,
    pub description: String,
    pub version: Option<String>,
    pub license: Option<String>,
    pub compatibility: Option<String>,
    pub metadata: BTreeMap<String, String>,
    pub allowed_tools: Vec<String>,
    pub tags: Vec<String>,
    pub positive_cues: Vec<String>,
    pub negative_cues: Vec<String>,
    pub body_markdown: String,
    pub token_estimate: usize,
    pub content_hash: String,
    pub files: Vec<SkillFileEntry>,
    pub has_scripts: bool,
    pub validation_status: ValidationStatus,
    pub diagnostics: Vec<ValidationDiagnostic>,
}

/// Lightweight Stage 1 summary stored in Vault and returned to callers.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillSummaryRecord {
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: Option<String>,
    pub license: Option<String>,
    pub compatibility: Option<String>,
    pub source_type: SourceType,
    pub source_repository: Option<String>,
    pub source_path: String,
    pub source_revision: Option<String>,
    pub trust_level: TrustLevel,
    pub content_hash: String,
    pub token_estimate: usize,
    pub has_scripts: bool,
    pub validation_status: ValidationStatus,
    pub enabled: bool,
    pub tags: Vec<String>,
    pub allowed_tools: Vec<String>,
    pub activation_count: u64,
    pub manual_count: u64,
    pub auto_count: u64,
    pub last_used_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Full Stage 3 skill record including instructions, files, and diagnostics.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillDetailRecord {
    pub summary: SkillSummaryRecord,
    pub body_markdown: String,
    pub positive_cues: Vec<String>,
    pub negative_cues: Vec<String>,
    pub metadata: BTreeMap<String, String>,
    pub diagnostics: Vec<ValidationDiagnostic>,
    pub files: Vec<SkillFileEntry>,
}

/// Centralized router tuning & constraint parameters.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouterConfig {
    pub max_selected_skills: usize,
    pub max_injected_tokens: usize,
    pub min_relevance_score: f64,
    pub jaccard_diversity_threshold: f64,
    pub fts_candidate_limit: usize,
}

impl Default for RouterConfig {
    fn default() -> Self {
        Self {
            max_selected_skills: 3,
            max_injected_tokens: 2500,
            min_relevance_score: 0.38,
            jaccard_diversity_threshold: 0.65,
            fts_candidate_limit: 24,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteRequest {
    pub query: String,
    pub project_root: Option<String>,
    pub active_files: Vec<String>,
    pub manual_skills: Vec<String>,
    pub excluded_skills: Vec<String>,
    pub approved_skills: Vec<String>,
    pub mode_override: Option<RoutingMode>,
    pub include_bodies: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RankedSkillCandidate {
    pub skill_id: String,
    pub name: String,
    pub description: String,
    pub source_type: SourceType,
    pub source_path: String,
    pub trust_level: TrustLevel,
    pub has_scripts: bool,
    pub allowed_tools: Vec<String>,
    pub token_estimate: usize,
    pub bm25_score: f64,
    pub stack_boost: f64,
    pub intent_boost: f64,
    pub specificity_bonus: f64,
    pub negative_penalty: f64,
    pub final_score: f64,
    pub matched_terms: Vec<String>,
    pub stack_signals: Vec<String>,
    pub manual_override: bool,
    pub requires_approval: bool,
    pub body_markdown: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteResponse {
    pub effective_mode: RoutingMode,
    pub detected_stack: Vec<String>,
    pub detected_intents: Vec<String>,
    pub selected: Vec<RankedSkillCandidate>,
    pub suggested: Vec<RankedSkillCandidate>,
    pub skipped_conflicts: Vec<String>,
    pub skipped_exclusions: Vec<String>,
    pub summary_line: String,
    pub total_tokens: usize,
    pub latency_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IngestReport {
    pub source_id: String,
    pub source_type: SourceType,
    pub discovered: usize,
    pub imported: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub rejected: usize,
    pub warnings: usize,
    pub revision: Option<String>,
    pub license: Option<String>,
    pub rejections: Vec<RejectedSkillReport>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RejectedSkillReport {
    pub path: String,
    pub name: Option<String>,
    pub reasons: Vec<String>,
}

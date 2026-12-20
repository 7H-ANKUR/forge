/** Pure types and Remote contracts for `@deepseek-ai/dsh-forge-skills`. @module */

import type { SessionId } from '@deepseek-ai/dsh-session/types'

export type SkillSourceType = 'builtin' | 'official_catalog' | 'git' | 'local' | 'project' | 'user'

export type SkillTrustLevel =
  | 'builtin'
  | 'user_trusted'
  | 'imported_reviewed'
  | 'imported_unreviewed'
  | 'rejected'

export type SkillRoutingMode = 'off' | 'suggest' | 'auto'

export type SkillValidationStatus = 'valid' | 'warning' | 'invalid'

export interface SkillValidationDiagnostic {
  readonly severity: 'error' | 'warning'
  readonly code: string
  readonly message: string
}

export interface SkillFileEntry {
  readonly relative_path: string
  readonly kind: 'skill_doc' | 'script' | 'reference' | 'resource' | 'asset' | 'other'
  readonly size_bytes: number
  readonly content_hash: string
  readonly executable_flag: boolean
}

export interface VaultSkillSummary {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly version: string | null
  readonly license: string | null
  readonly compatibility: string | null
  readonly source_type: SkillSourceType
  readonly source_repository: string | null
  readonly source_path: string
  readonly source_revision: string | null
  readonly trust_level: SkillTrustLevel
  readonly content_hash: string
  readonly token_estimate: number
  readonly has_scripts: boolean
  readonly validation_status: SkillValidationStatus
  readonly enabled: boolean
  readonly tags: readonly string[]
  readonly allowed_tools: readonly string[]
  readonly activation_count: number
  readonly manual_count: number
  readonly auto_count: number
  readonly last_used_at: number | null
  readonly created_at: number
  readonly updated_at: number
}

export interface VaultSkillDetail {
  readonly summary: VaultSkillSummary
  readonly body_markdown: string
  readonly positive_cues: readonly string[]
  readonly negative_cues: readonly string[]
  readonly metadata: Readonly<Record<string, string>>
  readonly diagnostics: readonly SkillValidationDiagnostic[]
  readonly files: readonly SkillFileEntry[]
}

export interface RankedSkillCandidate {
  readonly skill_id: string
  readonly name: string
  readonly description: string
  readonly source_type: SkillSourceType
  readonly source_path: string
  readonly trust_level: SkillTrustLevel
  readonly has_scripts: boolean
  readonly allowed_tools: readonly string[]
  readonly token_estimate: number
  readonly bm25_score: number
  readonly stack_boost: number
  readonly intent_boost: number
  readonly specificity_bonus: number
  readonly negative_penalty: number
  readonly final_score: number
  readonly matched_terms: readonly string[]
  readonly stack_signals: readonly string[]
  readonly manual_override: boolean
  readonly requires_approval: boolean
  readonly body_markdown: string | null
}

export interface SkillRouteResponse {
  readonly effective_mode: SkillRoutingMode
  readonly detected_stack: readonly string[]
  readonly detected_intents: readonly string[]
  readonly selected: readonly RankedSkillCandidate[]
  readonly suggested: readonly RankedSkillCandidate[]
  readonly skipped_conflicts: readonly string[]
  readonly skipped_exclusions: readonly string[]
  readonly summary_line: string
  readonly total_tokens: number
  readonly latency_ms: number
}

export interface SkillSearchResult {
  readonly summary: VaultSkillSummary
  readonly score: number
}

export interface SkillIngestReport {
  readonly source_id: string
  readonly source_type: SkillSourceType
  readonly discovered: number
  readonly imported: number
  readonly updated: number
  readonly unchanged: number
  readonly rejected: number
  readonly warnings: number
  readonly revision: string | null
  readonly license: string | null
  readonly rejections: readonly {
    readonly path: string
    readonly name: string | null
    readonly reasons: readonly string[]
  }[]
}

export interface SkillRouterConfig {
  readonly max_selected_skills: number
  readonly max_injected_tokens: number
  readonly min_relevance_score: number
  readonly jaccard_diversity_threshold: number
  readonly fts_candidate_limit: number
}

export interface SessionSkillState {
  readonly sessionId: SessionId
  readonly mode: SkillRoutingMode
  readonly manualSkills: readonly string[]
  readonly excludedSkills: readonly string[]
  readonly approvedSkills: readonly string[]
  readonly autoSelectedSkills?: readonly string[]
  readonly activeSkills: readonly string[]
  readonly pendingSuggestions: readonly RankedSkillCandidate[]
  readonly lastTrace: SkillRouteResponse | null
}

export interface ForgeSkillsOverview {
  readonly mode: SkillRoutingMode
  readonly globalMode?: SkillRoutingMode
  readonly projectMode?: SkillRoutingMode | null
  readonly projectRoot?: string | null
  readonly totalCount: number
  readonly enabledCount: number
  readonly skills: readonly VaultSkillSummary[]
  readonly routerConfig: SkillRouterConfig
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** Emitted when Vault skills, trust/enable flags, or routing mode change. @mode emit */
    'forge-skills/changed'(): void
  }
}

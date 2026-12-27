/**
 * Pure, client-safe types and Typert Remote contracts for `@deepseek-ai/dsh-forge-memory`.
 * @module @deepseek-ai/dsh-forge-memory
 */

export type MemoryType = 'semantic' | 'decision' | 'episode'

export type MemorySourceType = 'file' | 'commit' | 'event' | 'user'

export type MemoryValidityStatus = 'valid' | 'stale' | 'needs_verification' | 'invalidated'

export type MemoryActivityAction =
  | 'created'
  | 'updated'
  | 'verified'
  | 'marked_stale'
  | 'needs_verification'
  | 'invalidated'
  | 'forgotten'

export type MemorySortOrder =
  | 'recent'
  | 'oldest'
  | 'confidence_desc'
  | 'confidence_asc'
  | 'verified_recent'

export interface MemoryEvidenceDto {
  readonly id: string
  readonly memoryId: string
  readonly projectId: string
  readonly sourceType: MemorySourceType
  readonly reference: string
  readonly lineStart: number | null
  readonly lineEnd: number | null
  readonly fileHash: string | null
  readonly gitCommit: string | null
  readonly excerpt: string | null
  readonly verified: boolean
  readonly isStale: boolean
  readonly staleReason: string | null
  readonly createdAt: number
  readonly lastCheckedAt: number | null
}

export interface MemoryRecordDto {
  readonly id: string
  readonly projectId: string
  readonly memoryType: MemoryType
  readonly title: string
  readonly content: string
  readonly summary: string
  readonly rationale: string | null
  readonly alternatives: readonly string[]
  readonly tradeoffs: readonly string[]
  readonly relatedFiles: readonly string[]
  readonly relatedSymbols: readonly string[]
  readonly sessionId: string | null
  readonly sourceType: MemorySourceType
  readonly confidence: number
  readonly validityStatus: MemoryValidityStatus
  readonly stalenessReason: string | null
  readonly contentHash: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly lastVerifiedAt: number | null
  readonly evidenceCount: number
  readonly primaryEvidence: MemoryEvidenceDto | null
}

export interface MemoryDetailDto extends MemoryRecordDto {
  readonly evidence: readonly MemoryEvidenceDto[]
}

export interface MemoryActivityDto {
  readonly id: string
  readonly projectId: string
  readonly memoryId: string | null
  readonly action: MemoryActivityAction
  readonly summary: string
  readonly timestamp: number
}

export interface MemorySettingsDto {
  readonly projectId: string
  readonly autoCapture: boolean
  readonly enableRetrieval: boolean
  readonly reviewBeforeSave: boolean
  readonly tokenBudget: number
  readonly maxResults: number
  readonly updatedAt: number
}

export interface MemorySettingsPatchDto {
  readonly autoCapture?: boolean
  readonly enableRetrieval?: boolean
  readonly reviewBeforeSave?: boolean
  readonly tokenBudget?: number
  readonly maxResults?: number
}

export interface MemoryOverviewDto {
  readonly projectId: string
  readonly displayName: string
  readonly rootPath: string
  readonly totalCount: number
  readonly semanticCount: number
  readonly decisionCount: number
  readonly episodeCount: number
  readonly validCount: number
  readonly staleCount: number
  readonly needsVerificationCount: number
  readonly invalidatedCount: number
  readonly lastUpdatedAt: number | null
  readonly lastVerifiedAt: number | null
  readonly recentActivity: readonly MemoryActivityDto[]
  readonly settings: MemorySettingsDto
}

export interface MemoryListFilterDto {
  readonly memoryType?: MemoryType
  readonly validityStatus?: MemoryValidityStatus
  readonly sourceType?: MemorySourceType
  readonly search?: string
  readonly sort?: MemorySortOrder
  readonly limit?: number
  readonly offset?: number
}

export interface RememberEvidenceInputDto {
  readonly sourceType: MemorySourceType
  readonly reference: string
  readonly lineStart?: number | null
  readonly lineEnd?: number | null
  readonly excerpt?: string | null
}

export interface RememberMemoryInputDto {
  readonly memoryType: MemoryType
  readonly title: string
  readonly content: string
  readonly summary?: string
  readonly rationale?: string | null
  readonly alternatives?: readonly string[]
  readonly tradeoffs?: readonly string[]
  readonly relatedFiles?: readonly string[]
  readonly relatedSymbols?: readonly string[]
  readonly sessionId?: string | null
  readonly confidence?: number
  readonly evidence?: readonly RememberEvidenceInputDto[]
}

export interface RememberMemoryResultDto {
  readonly memory: MemoryDetailDto
  readonly deduplicated: boolean
  readonly rejectedEvidence: readonly string[]
}

export interface MemoryRetrievalTraceDto {
  readonly memoryId: string
  readonly ftsScore: number
  readonly graphBoost: number
  readonly recencyScore: number
  readonly confidenceScore: number
  readonly validityMultiplier: number
  readonly finalScore: number
  readonly matchedViaGraph: readonly string[]
}

export interface MemorySearchHitDto {
  readonly memory: MemoryRecordDto
  readonly score: number
  readonly trace: MemoryRetrievalTraceDto
}

export interface MemorySearchResultDto {
  readonly query: string
  readonly hits: readonly MemorySearchHitDto[]
  readonly totalCandidates: number
  readonly tokenBudgetUsed: number
  readonly tokenBudgetLimit: number
  readonly truncated: boolean
  readonly partial: boolean
  readonly note: string | null
}

export interface StaleRecheckResultDto {
  readonly checkedCount: number
  readonly validCount: number
  readonly staleCount: number
  readonly needsVerificationCount: number
  readonly updatedMemoryIds: readonly string[]
}

export interface SessionMemoryReferenceDto {
  readonly id: string
  readonly title: string
  readonly memoryType: MemoryType
  readonly validityStatus: MemoryValidityStatus
  readonly score: number
  readonly sourceType: MemorySourceType
}

export interface SessionMemoryStateDto {
  readonly sessionId: string
  readonly projectRoot: string | null
  readonly retrievalEnabled: boolean
  readonly tokenBudgetLimit: number
  readonly tokenBudgetUsed: number
  readonly lastQuery: string | null
  readonly lastUpdatedAt: number | null
  readonly memories: readonly SessionMemoryReferenceDto[]
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** Emitted when memories, validity statuses, activity, or settings change. @mode emit */
    'forge-memory/changed'(): void
  }
}

/**
 * Browser-safe wire types and `RemoteErrorDetailsMap` augmentations for
 * `@deepseek-ai/dsh-api-forge-controller`.
 * @module @deepseek-ai/dsh-api-forge-controller/types
 */

import type { IndexWorkspaceSummary } from '@deepseek-ai/dsh-forge-code-graph'
import type { BudgetConfig } from '@deepseek-ai/dsh-forge-usage'
import type { ForgeTaskClass } from '@deepseek-ai/dsh-forge-model-router'
import type { SkillRoutingMode } from '@deepseek-ai/dsh-forge-skills'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** A required underlying Cordis service is not mounted in the active profile. */
    'forge/unavailable': { readonly service: string }
    /** A subsystem rejected a validated request. */
    'forge/rejected': { readonly subsystem: string; readonly code: string }
    /** Requested job, server, memory, template, or resource was not found. */
    'forge/not-found': { readonly resource: string; readonly id: string }
    /** Caller violated project boundaries or permission rules. */
    'forge/permission-denied': { readonly resource: string; readonly reason: string }
    /** Long-running operation was cancelled before completion. */
    'forge/cancelled': { readonly jobId: string }
  }
}

/** Availability status of one shared Cordis subsystem singleton. */
export interface ForgeServiceAvailability {
  readonly available: boolean
  readonly serviceKey: string
}

/** Aggregated runtime status shared across Desktop, Web, and CLI. */
export interface ForgeRuntimeStatus {
  readonly timestamp: number
  readonly services: {
    readonly skills: ForgeServiceAvailability
    readonly memoryStore: ForgeServiceAvailability
    readonly codeGraph: ForgeServiceAvailability
    readonly memory: ForgeServiceAvailability
    readonly modelRouter: ForgeServiceAvailability
    readonly usage: ForgeServiceAvailability
    readonly mcpManager: ForgeServiceAvailability
    readonly mcpTemplates: ForgeServiceAvailability
  }
  readonly activeIndexJobs: number
  readonly allowedProjectRoots: readonly string[]
}

/** Lifecycle status of a long-running code graph indexing job. */
export type ForgeIndexJobStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed'

/** Wire snapshot of one indexing job. */
export interface ForgeIndexJobView {
  readonly jobId: string
  readonly projectId: string
  readonly projectRoot: string
  readonly status: ForgeIndexJobStatus
  readonly phase: 'queued' | 'scanning-and-indexing' | 'completed' | 'cancelled' | 'failed'
  readonly forceFullReindex: boolean
  readonly createdAt: number
  readonly startedAt: number | null
  readonly finishedAt: number | null
  readonly summary?: IndexWorkspaceSummary
  readonly error?: string
}

/** Project-level model override stored in `.forge/project.json`. */
export interface ForgeProjectModelOverride {
  readonly taskClass: ForgeTaskClass | 'default'
  readonly provider: string
  readonly model: string
  readonly requireToolCalling?: boolean
  readonly requireStructuredOutput?: boolean
  readonly requireVision?: boolean
}

/** Shared non-secret project configuration persisted at `<projectRoot>/.forge/project.json`. */
export interface ForgeProjectConfig {
  readonly version: 1
  readonly projectKey?: string
  readonly skills?: {
    readonly defaultRoutingMode?: SkillRoutingMode
  }
  readonly codeGraph?: {
    readonly enableWatcher?: boolean
    readonly maxFileSizeBytes?: number
    readonly extraIgnoredDirs?: readonly string[]
  }
  readonly memory?: {
    readonly enablePreStepContext?: boolean
    readonly enableTurnEpisodes?: boolean
    readonly maxMemoryTokens?: number
  }
  readonly modelRouter?: {
    readonly overrides?: readonly ForgeProjectModelOverride[]
  }
  readonly budgets?: BudgetConfig
  readonly mcp?: {
    readonly presetPath?: string
  }
  readonly updatedAt?: number
}

/** Snapshot returned after reading or saving project configuration. */
export interface ForgeProjectConfigView {
  readonly projectRoot: string
  readonly projectId: string
  readonly configPath: string
  readonly exists: boolean
  readonly config: ForgeProjectConfig
}

/** Summary of coordinated runtime shutdown. */
export interface ForgeShutdownResult {
  readonly cancelledJobs: number
  readonly mcpDisposed: boolean
  readonly codeGraphDisposed: boolean
  readonly memoryStoreClosed: boolean
}

/** Request targeting a single authorized project root. */
export interface ForgeProjectRootRequest {
  readonly projectRoot: string
}

/** Request persisting non-secret project configuration. */
export interface ForgeSaveProjectConfigRequest {
  readonly projectRoot: string
  readonly config: Omit<ForgeProjectConfig, 'version'> & { readonly version?: 1 }
}

/** Request starting or coalescing a code graph indexing job. */
export interface ForgeStartIndexJobRequest {
  readonly projectRoot: string
  readonly forceFullReindex?: boolean
  readonly maxFileSizeBytes?: number
  readonly extraIgnoredDirs?: string[]
}

/** Request searching installed/indexed skills. */
export interface ForgeSkillsSearchRequest {
  readonly query: string
  readonly limit?: number
  readonly includeDisabled?: boolean
}

/** Request updating active skills routing mode. */
export interface ForgeSkillsSetModeRequest {
  readonly mode: SkillRoutingMode
  readonly projectRoot?: string
}

/** Request searching symbols inside the code graph. */
export interface ForgeGraphFindSymbolsRequest {
  readonly projectRoot: string
  readonly query?: string
  readonly kind?: string
  readonly language?: string
  readonly filePath?: string
  readonly exportedOnly?: boolean
  readonly limit?: number
}

/** Request traversing code graph dependencies or impact. */
export interface ForgeGraphTraversalRequest {
  readonly projectRoot: string
  readonly target: string
  readonly maxDepth?: number
  readonly limit?: number
  readonly includeInferred?: boolean
}

/** Request finding shortest dependency path between two graph nodes. */
export interface ForgeGraphPathRequest {
  readonly projectRoot: string
  readonly fromTarget: string
  readonly toTarget: string
  readonly maxDepth?: number
  readonly directed?: boolean
}

/** Request summarizing top module boundaries. */
export interface ForgeGraphBoundariesRequest {
  readonly projectRoot: string
  readonly limit?: number
}

/** Request detecting dependency cycles. */
export interface ForgeGraphCyclesRequest {
  readonly projectRoot: string
  readonly maxDepth?: number
  readonly limit?: number
}

/** Evidence item passed to `forgeMemory/remember`. */
export interface ForgeMemoryEvidenceInput {
  readonly sourceType: 'file' | 'commit' | 'event' | 'user'
  readonly sourceRef: string
  readonly excerpt: string
  readonly symbolName?: string
  readonly lineStart?: number
  readonly lineEnd?: number
}

/** Request recording an evidence-backed project memory. */
export interface ForgeMemoryRememberRequest {
  readonly projectRoot: string
  readonly agentId?: string
  readonly turn?: number | null
  readonly category: 'semantic' | 'decision' | 'episodic'
  readonly title: string
  readonly content: string
  readonly summary?: string
  readonly scopeKey?: string
  readonly confidence?: number
  readonly tags?: string[]
  readonly evidence: ForgeMemoryEvidenceInput[]
  readonly mergeEvidenceOnDuplicate?: boolean
}

/** Request searching persistent project memory. */
export interface ForgeMemorySearchRequest {
  readonly projectRoot: string
  readonly query: string
  readonly category?: 'semantic' | 'decision' | 'episodic'
  readonly seedFiles?: string[]
  readonly seedSymbols?: string[]
  readonly maxGraphDepth?: number
  readonly limit?: number
  readonly minConfidence?: number
  readonly includeStale?: boolean
  readonly memoryTokenBudget?: number
}

/** Request invalidating or deleting a project memory entry. */
export interface ForgeMemoryForgetRequest {
  readonly projectRoot: string
  readonly memoryId: string
  readonly reason: string
  readonly mode: 'invalidate' | 'delete'
}

/** Request cleaning up stale or duplicate memories. */
export interface ForgeMemoryCleanupRequest {
  readonly projectRoot: string
  readonly maxInactiveAgeDays?: number
}

/** Provider and model pair for router overrides. */
export interface ForgeRouteTargetInput {
  readonly provider: string
  readonly model: string
}

/** Request refreshing discovered models across providers. */
export interface ForgeModelSyncRequest {
  readonly providerIds?: string[]
}

/** Request classifying a prompt into a task class. */
export interface ForgeModelClassifyRequest {
  readonly prompt: string
  readonly hasTools?: boolean
}

/** Request selecting a capability-aware model route. */
export interface ForgeModelRouteRequest {
  readonly prompt: string
  readonly taskClass?: ForgeTaskClass
  readonly projectId?: string
  readonly requireToolCalling?: boolean
  readonly requireStructuredOutput?: boolean
  readonly requireVision?: boolean
  readonly estimatedInputTokens?: number
  readonly explicitRoute?: ForgeRouteTargetInput
}

/** Request setting project-scoped model routing overrides. */
export interface ForgeModelProjectOverrideRequest {
  readonly projectKey: string
  readonly defaultRoute?: ForgeRouteTargetInput
  readonly lockExplicitModel?: boolean
  readonly taskOverrides?: Partial<Record<ForgeTaskClass, ForgeRouteTargetInput>>
}

/** Request checking health of one or all providers. */
export interface ForgeModelHealthRequest {
  readonly provider?: string
}

/** Filter parameters for usage log and summary queries. */
export interface ForgeUsageFilterRequest {
  readonly provider?: string
  readonly model?: string
  readonly projectId?: string
  readonly sessionId?: string
  readonly taskId?: string
  readonly sinceMs?: number
  readonly untilMs?: number
  readonly limit?: number
}

/** Request recording one model usage event. */
export interface ForgeUsageRecordRequest {
  readonly requestKey: string
  readonly provider: string
  readonly model: string
  readonly attempt?: number
  readonly taskId?: string | null
  readonly sessionId?: string | null
  readonly projectId?: string | null
  readonly taskClass?: string | null
  readonly promptTokens?: number | null
  readonly completionTokens?: number | null
  readonly cacheReadTokens?: number | null
  readonly cacheWriteTokens?: number | null
  readonly reasoningTokens?: number | null
  readonly totalTokens?: number | null
  readonly measuredCostAmount?: number | null
  readonly measuredCostCurrency?: string | null
  readonly succeeded?: boolean
  readonly timestamp?: number
}

/** Request checking INR budget thresholds. */
export interface ForgeUsageBudgetCheckRequest {
  readonly taskId?: string | null
  readonly projectId?: string | null
  readonly nowMs?: number
}

/** Request updating INR spending budget configuration. */
export interface ForgeUsageBudgetConfigRequest {
  readonly dailyLimitInr?: number
  readonly taskLimitInr?: number
  readonly projectLimitInr?: number
  readonly enforceHardLimit?: boolean
}

/** Request updating FX exchange rates to INR. */
export interface ForgeUsageExchangeRatesRequest {
  readonly ratesToInr: Record<string, number>
  readonly source?: string
}

/** Pricing rule payload for one provider/model route. */
export interface ForgeUsagePricingRuleRequest {
  readonly provider: string
  readonly model: string
  readonly unit: 'per_1m_tokens' | 'per_1k_tokens' | 'per_token' | 'per_request'
  readonly inputRate: number
  readonly outputRate: number
  readonly cacheReadRate?: number
  readonly cacheWriteRate?: number
  readonly reasoningRate?: number
  readonly flatFeePerRequest?: number
  readonly currency: string
  readonly billingKind?: 'api_metered' | 'local_free' | 'consumer_subscription_unverified'
}

/** Request searching curated MCP server templates. */
export interface ForgeMcpSearchTemplatesRequest {
  readonly query?: string
  readonly category?: 'filesystem' | 'source-control' | 'database' | 'web' | 'browser' | 'custom'
}

/** Request installing an MCP server template into a project preset. */
export interface ForgeMcpInstallTemplateRequest {
  readonly projectKey: string
  readonly templateId: string
  readonly serverName?: string
  readonly parameters?: Record<string, string>
  readonly credentialBindings?: Record<string, string>
  readonly permissionLevel?: 'read-only' | 'workspace-write' | 'privileged'
  readonly allowedTools?: string[]
  readonly deniedTools?: string[]
  readonly toolLoading?: 'eager' | 'on-demand'
  readonly enabled?: boolean
  readonly approved?: boolean
  readonly projectRoot?: string
}

/** Request enabling or disabling a managed MCP server. */
export interface ForgeMcpToggleServerRequest {
  readonly projectKey: string
  readonly serverName: string
  readonly enabled: boolean
}

/** Request identifying one managed MCP server within a project. */
export interface ForgeMcpServerRefRequest {
  readonly projectKey: string
  readonly serverName: string
}

/** Request listing managed MCP servers. */
export interface ForgeMcpListServersRequest {
  readonly projectKey?: string
}

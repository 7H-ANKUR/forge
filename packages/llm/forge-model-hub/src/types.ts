/**
 * Pure, client-safe types and event declarations for `@deepseek-ai/dsh-forge-model-hub`.
 * @module @deepseek-ai/dsh-forge-model-hub
 */

export type ModelRoutingMode =
  | 'manual'
  | 'auto'
  | 'budget'
  | 'performance'
  | 'local_first'

export type ModelTaskClass =
  | 'simple'
  | 'code_explain'
  | 'long_context'
  | 'debug'
  | 'tools'
  | 'vision'
  | 'planning'
  | 'routine'

export type LocalRuntimeKind =
  | 'ollama'
  | 'lmstudio'
  | 'vllm'
  | 'llamacpp'
  | 'custom_local'

export type CapabilitySource = 'provider_documented' | 'forge_tested' | 'unknown'

export type BudgetAction = 'warn' | 'block_cloud' | 'switch_budget' | 'prefer_local'

export interface ModelRefDto {
  readonly provider: string
  readonly model: string
}

export interface CloudProviderCatalogEntryDto {
  readonly id: string
  readonly displayName: string
  readonly apiFormat: 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai' | 'cohere-compatible'
  readonly defaultBaseURL: string
  readonly keyEnvHint: string
  readonly requiresApiKey: boolean
  readonly docsUrl: string
  readonly isLocal: boolean
  readonly supportsDiscovery: boolean
  readonly description: string
}

export interface LocalRuntimeDescriptorDto {
  readonly kind: LocalRuntimeKind
  readonly displayName: string
  readonly defaultEndpoint: string
  readonly discoveryPath: string
  readonly supportsPull: boolean
  readonly supportsDelete: boolean
  readonly description: string
}

export interface DiscoveredLocalModelDto {
  readonly id: string
  readonly name: string
  readonly runtime: LocalRuntimeKind
  readonly endpoint: string
  readonly contextWindow: number | null
  readonly sizeBytes: number | null
  readonly capabilitySource: CapabilitySource
}

export interface LocalDiscoveryResultDto {
  readonly runtime: LocalRuntimeKind
  readonly endpoint: string
  readonly reachable: boolean
  readonly insecureHttpWarning: boolean
  readonly latencyMs: number | null
  readonly models: readonly DiscoveredLocalModelDto[]
  readonly error: string | null
  readonly checkedAt: number
}

export interface EndpointTestResultDto {
  readonly endpoint: string
  readonly ok: boolean
  readonly insecureHttpWarning: boolean
  readonly latencyMs: number
  readonly modelCount: number
  readonly sampleModels: readonly string[]
  readonly error: string | null
}

export interface ModelCapabilityDto {
  readonly provider: string
  readonly model: string
  readonly isLocal: boolean
  readonly chat: boolean | null
  readonly streaming: boolean | null
  readonly toolCalling: boolean | null
  readonly structuredOutput: boolean | null
  readonly vision: boolean | null
  readonly longContext: boolean | null
  readonly reasoning: boolean | null
  readonly embeddings: boolean | null
  readonly contextWindow: number | null
  readonly maxOutputTokens: number | null
  readonly source: CapabilitySource
  readonly updatedAt: number
}

export interface ModelProfileDto {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly primary: ModelRefDto
  readonly fallback: ModelRefDto | null
  readonly routingMode: ModelRoutingMode
  readonly temperature: number | null
  readonly requireTools: boolean
  readonly maxDailyBudgetInr: number | null
  readonly updatedAt: number
}

export interface SaveModelProfileInputDto {
  readonly id?: string
  readonly name: string
  readonly description?: string
  readonly primary: ModelRefDto
  readonly fallback?: ModelRefDto | null
  readonly routingMode: ModelRoutingMode
  readonly temperature?: number | null
  readonly requireTools?: boolean
  readonly maxDailyBudgetInr?: number | null
}

export interface ModelRoutingConfigDto {
  readonly mode: ModelRoutingMode
  readonly defaultModel: ModelRefDto | null
  readonly lockedModel: ModelRefDto | null
  readonly localOnly: boolean
  readonly allowCloudFallback: boolean
  readonly autoFallback: boolean
  readonly fallbackChain: readonly ModelRefDto[]
  readonly taskRules: Readonly<Partial<Record<ModelTaskClass, ModelRefDto>>>
  readonly updatedAt: number
}

export interface ModelRoutingPatchDto {
  readonly mode?: ModelRoutingMode
  readonly defaultModel?: ModelRefDto | null
  readonly lockedModel?: ModelRefDto | null
  readonly localOnly?: boolean
  readonly allowCloudFallback?: boolean
  readonly autoFallback?: boolean
  readonly fallbackChain?: readonly ModelRefDto[]
  readonly taskRules?: Readonly<Partial<Record<ModelTaskClass, ModelRefDto>>>
}

export interface RoutingDecisionDto {
  readonly requestedProvider: string
  readonly requestedModel: string
  readonly selectedProvider: string
  readonly selectedModel: string
  readonly mode: ModelRoutingMode
  readonly taskClass: ModelTaskClass
  readonly reason: string
  readonly fallbackUsed: boolean
  readonly fallbackFrom: ModelRefDto | null
  readonly blockedByBudget: boolean
  readonly blockedByLocalOnly: boolean
  readonly timestamp: number
}

export interface ModelPricingEntryDto {
  readonly provider: string
  readonly model: string
  readonly inputPerMillionUsd: number
  readonly outputPerMillionUsd: number
  readonly source: string
  readonly currency: 'USD' | 'INR'
  readonly updatedAt: number
}

export interface UpdatePricingInputDto {
  readonly provider: string
  readonly model: string
  readonly inputPerMillionUsd: number
  readonly outputPerMillionUsd: number
  readonly source?: string
  readonly currency?: 'USD' | 'INR'
}

export interface ModelUsageEntryDto {
  readonly id: string
  readonly provider: string
  readonly model: string
  readonly projectId: string | null
  readonly sessionId: string | null
  readonly timestamp: number
  readonly inputTokens: number | null
  readonly outputTokens: number | null
  readonly cachedTokens: number | null
  readonly reasoningTokens: number | null
  readonly durationMs: number
  readonly costUsd: number | null
  readonly costInr: number | null
  readonly isEstimated: boolean
  readonly isLocal: boolean
  readonly usageAvailable: boolean
  readonly success: boolean
  readonly errorCode: string | null
  readonly routingMode: ModelRoutingMode
  readonly fallbackFrom: string | null
}

export interface UsageBreakdownRowDto {
  readonly key: string
  readonly requests: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly costInr: number
  readonly isLocal: boolean
  readonly missingUsageCount: number
}

export interface UsageSummaryDto {
  readonly usdToInrRate: number
  readonly fxSource: string
  readonly totalRequests: number
  readonly failedRequests: number
  readonly localRequests: number
  readonly missingUsageRequests: number
  readonly dailyInr: number
  readonly monthlyInr: number
  readonly totalInputTokens: number
  readonly totalOutputTokens: number
  readonly byProvider: readonly UsageBreakdownRowDto[]
  readonly byModel: readonly UsageBreakdownRowDto[]
  readonly recent: readonly ModelUsageEntryDto[]
}

export interface ModelBudgetConfigDto {
  readonly dailyLimitInr: number | null
  readonly monthlyLimitInr: number | null
  readonly projectLimitInr: number | null
  readonly sessionLimitInr: number | null
  readonly warnThresholdPct: number
  readonly hardThresholdPct: number
  readonly actionAtLimit: BudgetAction
  readonly usdToInrRate: number
  readonly fxSource: string
  readonly updatedAt: number
}

export interface ModelBudgetPatchDto {
  readonly dailyLimitInr?: number | null
  readonly monthlyLimitInr?: number | null
  readonly projectLimitInr?: number | null
  readonly sessionLimitInr?: number | null
  readonly warnThresholdPct?: number
  readonly hardThresholdPct?: number
  readonly actionAtLimit?: BudgetAction
  readonly usdToInrRate?: number
  readonly fxSource?: string
}

export interface BudgetStatusDto {
  readonly dailySpentInr: number
  readonly monthlySpentInr: number
  readonly dailyPct: number | null
  readonly monthlyPct: number | null
  readonly level: 'ok' | 'warn' | 'limit'
  readonly actionAtLimit: BudgetAction
}

export interface ModelHubOverviewDto {
  readonly activeProviders: readonly string[]
  readonly availableModelCount: number
  readonly cloudCatalogCount: number
  readonly localRuntimeCount: number
  readonly routing: ModelRoutingConfigDto
  readonly budgetStatus: BudgetStatusDto
  readonly usageSummary: UsageSummaryDto
  readonly lastDecision: RoutingDecisionDto | null
  readonly profileCount: number
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** Emitted when routing config, profiles, pricing, budgets, or usage change. @mode emit */
    'forge-model-hub/changed'(): void
  }
}

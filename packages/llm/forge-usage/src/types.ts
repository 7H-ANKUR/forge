/**
 * Pure type contracts for FORGE Phase 6B Usage Tracking and INR Budget Engine.
 * @module @deepseek-ai/dsh-forge-usage
 */

/** Provider-specific pricing units supported by configurable model price tables. */
export type PricingUnit = 'per_1m_tokens' | 'per_1k_tokens' | 'per_token' | 'per_request'

/** Distinguishes API-metered, local zero-cost, and consumer-subscription routes. */
export type BillingModelKind = 'api_metered' | 'local_free' | 'consumer_subscription_unverified'

/** Tracks whether a stored monetary figure was measured by the provider or estimated locally. */
export type CostOrigin = 'measured' | 'estimated' | 'missing_pricing' | 'local_zero'

/** Currency code (ISO 4217 uppercase, e.g. `USD`, `INR`, `EUR`). */
export type CurrencyCode = string

/** Configurable pricing rule for one provider/model route (or wildcard `model: '*'`). */
export interface ModelPricingRule {
  readonly provider: string
  /** Exact model ID, or `'*'` as a provider-wide fallback rule. */
  readonly model: string
  /** Pricing unit for token rates (`per_1m_tokens`, `per_1k_tokens`, `per_token`, `per_request`). */
  readonly unit: PricingUnit
  /** Rate per unit in `currency` for input/prompt tokens. */
  readonly inputRate: number
  /** Rate per unit in `currency` for output/completion tokens. */
  readonly outputRate: number
  /** Optional rate per unit for cache-read prompt tokens (defaults to `inputRate`). */
  readonly cacheReadRate?: number | undefined
  /** Optional rate per unit for cache-write prompt tokens (defaults to `inputRate`). */
  readonly cacheWriteRate?: number | undefined
  /** Optional rate per unit for reasoning tokens (defaults to `outputRate`). */
  readonly reasoningRate?: number | undefined
  /** Optional fixed per-request fee in `currency` (used alone for `per_request` or added to token charges). */
  readonly flatFeePerRequest?: number | undefined
  /** Billing currency of the rates (e.g. `'USD'`, `'INR'`). */
  readonly currency: CurrencyCode
  /** Explicitly separates API-metered routes from local or consumer-subscription routes. */
  readonly billingKind?: BillingModelKind | undefined
  /** Optional effective date/note describing the user-configured price table entry. */
  readonly note?: string | undefined
}

/** Configurable exchange rates to INR (never hardcoded silently when unknown). */
export interface ExchangeRateConfig {
  /** Map of source currency code -> INR per 1 unit (e.g. `{ USD: 84.5, EUR: 91.2, INR: 1 }`). */
  readonly ratesToInr: Readonly<Record<string, number>>
  /** Optional provenance note (e.g. `'manual-config'`, `'rbi-reference'`). */
  readonly source?: string | undefined
  /** Optional timestamp (ms) when rates were updated. */
  readonly updatedAt?: number | undefined
}

/** Budget limit configuration evaluated in INR. */
export interface BudgetConfig {
  /** Daily aggregate spending limit in INR across all projects. */
  readonly dailyLimitInr?: number | undefined
  /** Default per-task spending limit in INR. */
  readonly perTaskLimitInr?: number | undefined
  /** Project-specific aggregate spending limits in INR keyed by project ID or key. */
  readonly projectLimitsInr?: Readonly<Record<string, number>> | undefined
  /** Optional fallback project budget in INR when no project-specific limit is set. */
  readonly defaultProjectLimitInr?: number | undefined
  /** Warning threshold ratio (default `0.8` = 80%). */
  readonly warningThresholdRatio?: number | undefined
  /** Hard threshold ratio (default `1.0` = 100%). */
  readonly hardLimitRatio?: number | undefined
  /** When true, pre-flight `assertWithinBudget()` throws `BUDGET_EXCEEDED` at 100%. */
  readonly enforceHardLimit?: boolean | undefined
}

/** Scope level for budget tracking and notifications. */
export type BudgetScope = 'daily' | 'task' | 'project'

/** Threshold tier emitted by budget notifications. */
export type BudgetAlertThreshold = 'warning_80' | 'limit_100'

/** Persistent budget alert emitted when spend crosses 80% or 100%. */
export interface BudgetAlertRecord {
  readonly id: string
  readonly scope: BudgetScope
  readonly scopeKey: string
  readonly threshold: BudgetAlertThreshold
  readonly spentInr: number
  readonly limitInr: number
  readonly ratio: number
  readonly message: string
  readonly triggeredAt: number
}

/** Authoritative provider-reported monetary cost when supplied by an API response. */
export interface MeasuredProviderCost {
  readonly amount: number
  readonly currency: CurrencyCode
}

/** Input payload for recording one logical model invocation (deduplicated across retries). */
export interface UsageLogInput {
  /** Stable idempotency key for deduplicating retries (e.g. `session:turn:step`). */
  readonly requestKey: string
  /** 1-based attempt number for this logical request (default 1). */
  readonly attempt?: number | undefined
  readonly provider: string
  readonly model: string
  readonly taskId?: string | null | undefined
  readonly sessionId?: string | null | undefined
  readonly projectId?: string | null | undefined
  readonly taskClass?: string | null | undefined
  /** Prompt/input tokens (null/undefined when provider omitted usage). */
  readonly promptTokens?: number | null | undefined
  /** Completion/output tokens (null/undefined when provider omitted usage). */
  readonly completionTokens?: number | null | undefined
  readonly cacheReadTokens?: number | null | undefined
  readonly cacheWriteTokens?: number | null | undefined
  readonly reasoningTokens?: number | null | undefined
  /** Total tokens if reported by provider. */
  readonly totalTokens?: number | null | undefined
  /** Authoritative provider-measured cost, if available. */
  readonly measuredCost?: MeasuredProviderCost | null | undefined
  /** Explicit billing classification for routes without configured pricing. */
  readonly billingKind?: BillingModelKind | undefined
  /** Whether the attempt succeeded (default true). */
  readonly succeeded?: boolean | undefined
  /** Optional timestamp (ms) override (defaults to `Date.now()`). */
  readonly timestamp?: number | undefined
}

/** Persisted row inside `usage_events`. */
export interface UsageLogRecord {
  readonly id: string
  readonly requestKey: string
  readonly attempt: number
  readonly provider: string
  readonly model: string
  readonly taskId: string | null
  readonly sessionId: string | null
  readonly projectId: string | null
  readonly taskClass: string | null
  readonly promptTokens: number | null
  readonly completionTokens: number | null
  readonly cacheReadTokens: number | null
  readonly cacheWriteTokens: number | null
  readonly reasoningTokens: number | null
  readonly totalTokens: number | null
  readonly usageMissing: boolean
  readonly costOrigin: CostOrigin
  readonly billingKind: BillingModelKind
  readonly costCurrency: CurrencyCode | null
  readonly costAmount: number | null
  readonly costInr: number | null
  readonly fxRateToInr: number | null
  readonly pricingUnit: PricingUnit | null
  readonly succeeded: boolean
  readonly warningNote: string | null
  readonly createdAt: number
  readonly updatedAt: number
}

/** Query filter for `usage_log` and `usage_summary`. */
export interface UsageQueryFilter {
  readonly provider?: string | undefined
  readonly model?: string | undefined
  readonly taskId?: string | undefined
  readonly sessionId?: string | undefined
  readonly projectId?: string | undefined
  readonly costOrigin?: CostOrigin | undefined
  /** Inclusive lower timestamp bound (ms). */
  readonly sinceMs?: number | undefined
  /** Inclusive upper timestamp bound (ms). */
  readonly untilMs?: number | undefined
  readonly limit?: number | undefined
  readonly offset?: number | undefined
}

/** Breakdown bucket returned inside {@link UsageSummaryResult}. */
export interface UsageBreakdownBucket {
  readonly key: string
  readonly requests: number
  readonly promptTokens: number
  readonly completionTokens: number
  readonly totalTokens: number
  readonly measuredInr: number
  readonly estimatedInr: number
  readonly totalInr: number
  readonly missingUsageCount: number
  readonly missingPricingCount: number
}

/** Aggregate usage and spending report returned by `usage_summary`. */
export interface UsageSummaryResult {
  readonly totalRequests: number
  readonly promptTokens: number
  readonly completionTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly reasoningTokens: number
  readonly totalTokens: number
  readonly missingUsageRequests: number
  readonly measuredRequests: number
  readonly estimatedRequests: number
  readonly missingPricingRequests: number
  readonly localZeroRequests: number
  readonly measuredCostInr: number
  readonly estimatedCostInr: number
  readonly totalCostInr: number
  readonly byProviderModel: UsageBreakdownBucket[]
  readonly byProject: UsageBreakdownBucket[]
  readonly bySession: UsageBreakdownBucket[]
  readonly byTask: UsageBreakdownBucket[]
  readonly alerts: BudgetAlertRecord[]
}

/** Budget evaluation snapshot for one scope (`daily`, `task`, or `project`). */
export interface BudgetScopeStatus {
  readonly scope: BudgetScope
  readonly scopeKey: string
  readonly spentInr: number
  readonly limitInr: number
  readonly ratio: number
  readonly state: 'ok' | 'warning_80' | 'limit_100'
}

/** Result of evaluating all active budget scopes. */
export interface BudgetCheckResult {
  readonly statuses: BudgetScopeStatus[]
  readonly newAlerts: BudgetAlertRecord[]
  readonly blocked: boolean
}

/** Result of recording one usage event and evaluating budget thresholds. */
export interface RecordUsageResult {
  readonly record: UsageLogRecord
  readonly deduplicated: boolean
  readonly newAlerts: BudgetAlertRecord[]
}

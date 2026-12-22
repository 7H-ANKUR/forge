/**
 * Configurable multi-unit API pricing, INR currency conversion, exact rounding,
 * and credential-safety validation for FORGE usage records.
 * @module @deepseek-ai/dsh-forge-usage
 */

import { ForgeUsageError } from './error.ts'
import type {
  BillingModelKind,
  CostOrigin,
  CurrencyCode,
  ExchangeRateConfig,
  ModelPricingRule,
  PricingUnit,
  UsageLogInput,
} from './types.ts'

const UNIT_DIVISOR: Readonly<Record<PricingUnit, number>> = {
  per_1m_tokens: 1_000_000,
  per_1k_tokens: 1_000,
  per_token: 1,
  per_request: 1,
}

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\bsk-(?:proj|ant|live|test|svcacct)?[-_A-Za-z0-9]{12,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bBearer\s+[a-z0-9._-]{16,}\b/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
]

const FORBIDDEN_CREDENTIAL_KEY_RE = /^(?:api[_-]?key|secret|token|authorization|password|credential|client[_-]?secret)$/i

/** Decimal-safe rounding avoiding binary float drift (default 6 decimals for micro-costs, 2 for INR display). */
export function roundCurrency(value: number, decimals: number = 6): number {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** Math.max(0, Math.min(10, Math.trunc(decimals)))
  return Math.round((value + Number.EPSILON) * factor) / factor
}

/** Validate a user-configured {@link ModelPricingRule}. */
export function validatePricingRule(rule: ModelPricingRule): ModelPricingRule {
  if (!rule.provider.trim() || !rule.model.trim()) {
    throw new ForgeUsageError('INVALID_PRICING', 'Pricing rule requires non-empty provider and model')
  }
  const currency = rule.currency.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new ForgeUsageError('INVALID_PRICING', `Invalid ISO currency code "${rule.currency}"`)
  }
  const rates: Array<[string, number | undefined]> = [
    ['inputRate', rule.inputRate],
    ['outputRate', rule.outputRate],
    ['cacheReadRate', rule.cacheReadRate],
    ['cacheWriteRate', rule.cacheWriteRate],
    ['reasoningRate', rule.reasoningRate],
    ['flatFeePerRequest', rule.flatFeePerRequest],
  ]
  for (const [name, value] of rates) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
      throw new ForgeUsageError('INVALID_PRICING', `Pricing rule ${name} must be a non-negative finite number`)
    }
  }
  return {
    ...rule,
    provider: rule.provider.trim(),
    model: rule.model.trim(),
    currency,
  }
}

/** Reject accidental credential keys or raw secret values in usage metadata/IDs without echoing them. */
export function assertNoCredentialData(input: UsageLogInput): void {
  const rawObj = input as unknown as Record<string, unknown>
  for (const key of Object.keys(rawObj)) {
    if (FORBIDDEN_CREDENTIAL_KEY_RE.test(key)) {
      throw new ForgeUsageError(
        'SECRET_DETECTED',
        `Refusing to store credential field "${key}" inside usage records`,
      )
    }
  }
  const stringFields: Array<[string, string | null | undefined]> = [
    ['requestKey', input.requestKey],
    ['provider', input.provider],
    ['model', input.model],
    ['taskId', input.taskId],
    ['sessionId', input.sessionId],
    ['projectId', input.projectId],
    ['taskClass', input.taskClass],
  ]
  for (const [field, value] of stringFields) {
    if (!value) continue
    for (const pattern of SECRET_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        throw new ForgeUsageError(
          'SECRET_DETECTED',
          `Rejected usage record: field "${field}" matched a credential/secret pattern`,
        )
      }
    }
  }
}

/** Match exact `provider + model` first, then provider wildcard `provider + '*'`. */
export function findPricingRule(
  rules: readonly ModelPricingRule[],
  provider: string,
  model: string,
): ModelPricingRule | undefined {
  const p = provider.trim().toLowerCase()
  const m = model.trim()
  let wildcard: ModelPricingRule | undefined
  for (const rule of rules) {
    if (rule.provider.trim().toLowerCase() !== p) continue
    if (rule.model === m) return rule
    if (rule.model === '*') wildcard = rule
  }
  return wildcard
}

/** Convert an amount in `currency` to INR using explicitly configured exchange rates. */
export function convertToInr(
  amount: number,
  currency: CurrencyCode,
  fxConfig: ExchangeRateConfig,
): { amountInr: number; fxRateToInr: number } {
  const code = currency.trim().toUpperCase()
  if (code === 'INR') {
    return { amountInr: roundCurrency(amount, 6), fxRateToInr: 1 }
  }
  const rawRate = fxConfig.ratesToInr[code]
  if (typeof rawRate !== 'number' || !Number.isFinite(rawRate) || rawRate <= 0) {
    throw new ForgeUsageError(
      'INVALID_FX_RATE',
      `No valid INR exchange rate configured for currency "${code}"`,
    )
  }
  return {
    amountInr: roundCurrency(amount * rawRate, 6),
    fxRateToInr: rawRate,
  }
}

export interface CostCalculationResult {
  readonly usageMissing: boolean
  readonly costOrigin: CostOrigin
  readonly billingKind: BillingModelKind
  readonly costCurrency: CurrencyCode | null
  readonly costAmount: number | null
  readonly costInr: number | null
  readonly fxRateToInr: number | null
  readonly pricingUnit: PricingUnit | null
  readonly warningNote: string | null
}

/**
 * Calculate cost for one model invocation:
 * 1. Provider-measured cost (`measuredCost`) always takes precedence and is tagged `'measured'`.
 * 2. Local zero-cost routes (`billingKind === 'local_free'`) record `'local_zero'` at 0 INR.
 * 3. Consumer subscriptions (`consumer_subscription_unverified`) NEVER assume free API credits.
 * 4. Configured rules compute `'estimated'` cost across token/request units with decimal-safe rounding.
 * 5. Missing pricing or missing token counts degrade gracefully without fabricating numbers.
 */
export function calculateUsageCost(
  input: UsageLogInput,
  pricingRules: readonly ModelPricingRule[],
  fxConfig: ExchangeRateConfig,
): CostCalculationResult {
  const rule = findPricingRule(pricingRules, input.provider, input.model)
  const billingKind: BillingModelKind =
    input.billingKind ?? rule?.billingKind ?? 'api_metered'

  const prompt = typeof input.promptTokens === 'number' && Number.isFinite(input.promptTokens)
    ? Math.max(0, Math.trunc(input.promptTokens))
    : null
  const completion = typeof input.completionTokens === 'number' && Number.isFinite(input.completionTokens)
    ? Math.max(0, Math.trunc(input.completionTokens))
    : null
  const usageMissing = prompt === null || completion === null

  // 1. Authoritative provider-measured cost always wins
  if (input.measuredCost) {
    const { amount, currency } = input.measuredCost
    if (!Number.isFinite(amount) || amount < 0) {
      throw new ForgeUsageError('INVALID_USAGE_INPUT', 'measuredCost.amount must be a non-negative finite number')
    }
    const cleanCurrency = currency.trim().toUpperCase()
    const cleanAmount = roundCurrency(amount, 6)
    const fx = tryConvertToInr(cleanAmount, cleanCurrency, fxConfig)
    return {
      usageMissing,
      costOrigin: 'measured',
      billingKind,
      costCurrency: cleanCurrency,
      costAmount: cleanAmount,
      costInr: fx.amountInr,
      fxRateToInr: fx.fxRateToInr,
      pricingUnit: rule?.unit ?? null,
      warningNote: fx.warning ?? (usageMissing ? 'Provider reported cost without full token breakdown.' : null),
    }
  }

  // 2. Explicit local zero-cost route (e.g. Ollama on localhost)
  if (billingKind === 'local_free') {
    return {
      usageMissing,
      costOrigin: 'local_zero',
      billingKind,
      costCurrency: 'INR',
      costAmount: 0,
      costInr: 0,
      fxRateToInr: 1,
      pricingUnit: rule?.unit ?? null,
      warningNote: usageMissing ? 'Token usage missing for local execution.' : null,
    }
  }

  // 3. Consumer subscription warning: NEVER assume free API credits
  if (billingKind === 'consumer_subscription_unverified' && !rule) {
    return {
      usageMissing,
      costOrigin: 'missing_pricing',
      billingKind,
      costCurrency: null,
      costAmount: null,
      costInr: null,
      fxRateToInr: null,
      pricingUnit: null,
      warningNote:
        'Consumer subscription detected without verified API pricing: never assume subscriptions include free API credits.',
    }
  }

  // 4. Missing pricing rule
  if (!rule) {
    return {
      usageMissing,
      costOrigin: 'missing_pricing',
      billingKind,
      costCurrency: null,
      costAmount: null,
      costInr: null,
      fxRateToInr: null,
      pricingUnit: null,
      warningNote: `No pricing rule configured for "${input.provider}/${input.model}".`,
    }
  }

  // 5. Flat per-request pricing works even when token counts are missing
  if (rule.unit === 'per_request') {
    const fee = roundCurrency(rule.flatFeePerRequest ?? rule.inputRate, 6)
    const fx = tryConvertToInr(fee, rule.currency, fxConfig)
    return {
      usageMissing,
      costOrigin: 'estimated',
      billingKind,
      costCurrency: rule.currency,
      costAmount: fee,
      costInr: fx.amountInr,
      fxRateToInr: fx.fxRateToInr,
      pricingUnit: rule.unit,
      warningNote: fx.warning ?? (usageMissing ? 'Token counts missing; billed using flat per_request rate.' : null),
    }
  }

  // 6. Token-based pricing requires prompt & completion tokens
  if (usageMissing) {
    return {
      usageMissing: true,
      costOrigin: 'missing_pricing',
      billingKind,
      costCurrency: rule.currency,
      costAmount: null,
      costInr: null,
      fxRateToInr: null,
      pricingUnit: rule.unit,
      warningNote: `Token usage missing for "${input.provider}/${input.model}"; cost cannot be estimated accurately.`,
    }
  }

  const divisor = UNIT_DIVISOR[rule.unit]
  const cacheRead = Math.max(0, Math.trunc(input.cacheReadTokens ?? 0))
  const cacheWrite = Math.max(0, Math.trunc(input.cacheWriteTokens ?? 0))
  const reasoning = Math.max(0, Math.trunc(input.reasoningTokens ?? 0))

  const cacheReadRate = rule.cacheReadRate ?? rule.inputRate
  const cacheWriteRate = rule.cacheWriteRate ?? rule.inputRate
  const reasoningRate = rule.reasoningRate ?? rule.outputRate
  const flatFee = rule.flatFeePerRequest ?? 0

  const rawCost =
    (prompt / divisor) * rule.inputRate
    + (cacheRead / divisor) * cacheReadRate
    + (cacheWrite / divisor) * cacheWriteRate
    + (completion / divisor) * rule.outputRate
    + (reasoning / divisor) * reasoningRate
    + flatFee

  const costAmount = roundCurrency(rawCost, 6)
  const fx = tryConvertToInr(costAmount, rule.currency, fxConfig)
  const subNote = billingKind === 'consumer_subscription_unverified'
    ? 'Estimated at API rates (do not assume consumer subscription includes free API credits).'
    : null

  return {
    usageMissing: false,
    costOrigin: 'estimated',
    billingKind,
    costCurrency: rule.currency,
    costAmount,
    costInr: fx.amountInr,
    fxRateToInr: fx.fxRateToInr,
    pricingUnit: rule.unit,
    warningNote: fx.warning ?? subNote,
  }
}

function tryConvertToInr(
  amount: number,
  currency: CurrencyCode,
  fxConfig: ExchangeRateConfig,
): { amountInr: number | null; fxRateToInr: number | null; warning: string | null } {
  try {
    const res = convertToInr(amount, currency, fxConfig)
    return { amountInr: res.amountInr, fxRateToInr: res.fxRateToInr, warning: null }
  } catch (error: unknown) {
    return {
      amountInr: null,
      fxRateToInr: null,
      warning: error instanceof Error ? error.message : `Missing INR FX rate for ${currency}`,
    }
  }
}

/**
 * Typert `@Remote` controller for `forgeUsage` backed strictly by the shared
 * `ctx.forgeUsage` singleton.
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  BudgetAlertRecord,
  BudgetCheckResult,
  RecordUsageResult,
  UsageLogRecord,
  UsageSummaryResult,
} from '@deepseek-ai/dsh-forge-usage'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { runForgeAction, unavailableServiceError } from '../errors.ts'
import type {
  ForgeUsageBudgetCheckRequest,
  ForgeUsageBudgetConfigRequest,
  ForgeUsageExchangeRatesRequest,
  ForgeUsageFilterRequest,
  ForgeUsagePricingRuleRequest,
  ForgeUsageRecordRequest,
} from '../types.ts'
import { parseRequest } from '../validation.ts'

const filterSchema = z.object({
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  taskId: z.string().min(1).optional(),
  sinceMs: z.number().int().nonnegative().optional(),
  untilMs: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(500).optional(),
})

const recordUsageSchema = z.object({
  requestKey: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  attempt: z.number().int().positive().optional(),
  taskId: z.string().nullable().optional(),
  sessionId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  taskClass: z.string().nullable().optional(),
  promptTokens: z.number().int().nonnegative().nullable().optional(),
  completionTokens: z.number().int().nonnegative().nullable().optional(),
  cacheReadTokens: z.number().int().nonnegative().nullable().optional(),
  cacheWriteTokens: z.number().int().nonnegative().nullable().optional(),
  reasoningTokens: z.number().int().nonnegative().nullable().optional(),
  totalTokens: z.number().int().nonnegative().nullable().optional(),
  measuredCostAmount: z.number().nonnegative().nullable().optional(),
  measuredCostCurrency: z.string().length(3).nullable().optional(),
  succeeded: z.boolean().optional(),
  timestamp: z.number().int().nonnegative().optional(),
})

const budgetCheckSchema = z.object({
  taskId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  nowMs: z.number().int().nonnegative().optional(),
})

const budgetConfigSchema = z.object({
  dailyLimitInr: z.number().positive().optional(),
  taskLimitInr: z.number().positive().optional(),
  projectLimitInr: z.number().positive().optional(),
  enforceHardLimit: z.boolean().optional(),
})

const exchangeRatesSchema = z.object({
  ratesToInr: z.record(z.string().min(3).max(3), z.number().positive()),
  source: z.string().min(1).optional(),
})

const pricingRuleSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  unit: z.enum(['per_1m_tokens', 'per_1k_tokens', 'per_token', 'per_request']),
  inputRate: z.number().nonnegative(),
  outputRate: z.number().nonnegative(),
  cacheReadRate: z.number().nonnegative().optional(),
  cacheWriteRate: z.number().nonnegative().optional(),
  reasoningRate: z.number().nonnegative().optional(),
  flatFeePerRequest: z.number().nonnegative().optional(),
  currency: z.string().length(3),
  billingKind: z.enum(['api_metered', 'local_free', 'consumer_subscription_unverified']).optional(),
})

/** Remote controller exposing `forgeUsage` over the existing singleton service. */
export class ForgeUsageController extends TypertRemoteService {
  constructor(ctx: Context) {
    super(ctx, 'forgeUsageController', { namespace: 'forgeUsage' })
  }

  private requireService() {
    const service = this.ctx.get('forgeUsage')
    if (!service) throw unavailableServiceError('forgeUsage')
    return service
  }

  @Remote('recordUsage')
  recordUsage(request: ForgeUsageRecordRequest): Promise<RecordUsageResult> {
    return runForgeAction('usage', () => {
      const input = parseRequest(recordUsageSchema, request, 'forgeUsage.recordUsage')
      return this.requireService().recordUsage({
        requestKey: input.requestKey,
        provider: input.provider,
        model: input.model,
        ...(input.attempt !== undefined ? { attempt: input.attempt } : {}),
        ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
        ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
        ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
        ...(input.taskClass !== undefined ? { taskClass: input.taskClass } : {}),
        ...(input.promptTokens !== undefined ? { promptTokens: input.promptTokens } : {}),
        ...(input.completionTokens !== undefined ? { completionTokens: input.completionTokens } : {}),
        ...(input.cacheReadTokens !== undefined ? { cacheReadTokens: input.cacheReadTokens } : {}),
        ...(input.cacheWriteTokens !== undefined ? { cacheWriteTokens: input.cacheWriteTokens } : {}),
        ...(input.reasoningTokens !== undefined ? { reasoningTokens: input.reasoningTokens } : {}),
        ...(input.totalTokens !== undefined ? { totalTokens: input.totalTokens } : {}),
        ...(input.measuredCostAmount !== undefined ? { measuredCostAmount: input.measuredCostAmount } : {}),
        ...(input.measuredCostCurrency !== undefined ? { measuredCostCurrency: input.measuredCostCurrency } : {}),
        ...(input.succeeded !== undefined ? { succeeded: input.succeeded } : {}),
        ...(input.timestamp !== undefined ? { timestamp: input.timestamp } : {}),
      })
    })
  }

  @Remote('usageLog')
  usageLog(request?: ForgeUsageFilterRequest): UsageLogRecord[] {
    const input = request === undefined ? {} : parseRequest(filterSchema, request, 'forgeUsage.usageLog')
    return this.requireService().usageLog({
      ...(input.provider !== undefined ? { provider: input.provider } : {}),
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
      ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
      ...(input.sinceMs !== undefined ? { sinceMs: input.sinceMs } : {}),
      ...(input.untilMs !== undefined ? { untilMs: input.untilMs } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    })
  }

  @Remote('usageSummary')
  usageSummary(request?: ForgeUsageFilterRequest): UsageSummaryResult {
    const input = request === undefined ? {} : parseRequest(filterSchema, request, 'forgeUsage.usageSummary')
    return this.requireService().usageSummary({
      ...(input.provider !== undefined ? { provider: input.provider } : {}),
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
      ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
      ...(input.sinceMs !== undefined ? { sinceMs: input.sinceMs } : {}),
      ...(input.untilMs !== undefined ? { untilMs: input.untilMs } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    })
  }

  @Remote('checkBudget')
  checkBudget(request?: ForgeUsageBudgetCheckRequest): BudgetCheckResult {
    const input = request === undefined ? {} : parseRequest(budgetCheckSchema, request, 'forgeUsage.checkBudget')
    return this.requireService().checkBudget(input)
  }

  @Remote('setBudgets')
  setBudgets(request: ForgeUsageBudgetConfigRequest): Promise<{ ok: true }> {
    return runForgeAction('usage', () => {
      const input = parseRequest(budgetConfigSchema, request, 'forgeUsage.setBudgets')
      this.requireService().setBudgets(input)
      return { ok: true as const }
    })
  }

  @Remote('setExchangeRates')
  setExchangeRates(request: ForgeUsageExchangeRatesRequest): Promise<{ ok: true }> {
    return runForgeAction('usage', () => {
      const input = parseRequest(exchangeRatesSchema, request, 'forgeUsage.setExchangeRates')
      this.requireService().setExchangeRates(input)
      return { ok: true as const }
    })
  }

  @Remote('setPricingRules')
  setPricingRules(rules: ForgeUsagePricingRuleRequest[]): Promise<{ ok: true; count: number }> {
    return runForgeAction('usage', () => {
      const parsed = parseRequest(z.array(pricingRuleSchema), rules, 'forgeUsage.setPricingRules')
      this.requireService().setPricingRules(parsed)
      return { ok: true as const, count: parsed.length }
    })
  }

  @Remote({ mode: 'stream' })
  async *watchAlerts(signal: AbortSignal): AsyncIterable<BudgetAlertRecord> {
    const service = this.requireService()
    const queue: BudgetAlertRecord[] = []
    let wake = Promise.withResolvers<void>()
    const dispose = service.onBudgetAlert((alert) => {
      queue.push(alert)
      wake.resolve()
    })
    const onAbort = (): void => { wake.resolve() }
    signal.addEventListener('abort', onAbort, { once: true })
    const aborted = (): boolean => signal.aborted
    try {
      while (!aborted()) {
        if (queue.length === 0) {
          await wake.promise
          wake = Promise.withResolvers<void>()
        }
        while (queue.length > 0 && !aborted()) {
          const item = queue.shift()
          if (item !== undefined) yield item
        }
      }
    } finally {
      dispose()
      signal.removeEventListener('abort', onAbort)
    }
  }
}

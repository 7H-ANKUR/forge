/**
 * FORGE Usage Tracking and INR Budget Engine Cordis service (`ctx.forgeUsage`).
 *
 * Records prompt/completion tokens and measured vs estimated costs inside an
 * isolated `$DSH_HOME/forge-usage/usage.sqlite` database, deduplicates retries,
 * converts configured currencies to INR, emits deduplicated 80%/100% budget alerts,
 * and exposes `usage_log` / `usage_summary` tools and `/usage` commands.
 *
 * @module @deepseek-ai/dsh-forge-usage
 */

import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-commands'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { evaluateBudgets, validateBudgetConfig } from './budgets.ts'
import { ForgeUsageError, type ForgeUsageErrorCode } from './error.ts'
import {
  assertNoCredentialData,
  calculateUsageCost,
  convertToInr,
  findPricingRule,
  roundCurrency,
  validatePricingRule,
} from './pricing.ts'
import { FORGE_USAGE_APPLICATION_ID, FORGE_USAGE_SCHEMA_VERSION, UsageLedgerStore } from './store.ts'
import type {
  BudgetAlertRecord,
  BudgetCheckResult,
  BudgetConfig,
  ExchangeRateConfig,
  ModelPricingRule,
  RecordUsageResult,
  UsageLogInput,
  UsageLogRecord,
  UsageQueryFilter,
  UsageSummaryResult,
} from './types.ts'

export type * from './types.ts'
export { ForgeUsageError, type ForgeUsageErrorCode }
export {
  assertNoCredentialData,
  calculateUsageCost,
  convertToInr,
  findPricingRule,
  roundCurrency,
  validatePricingRule,
}
export { evaluateBudgets, validateBudgetConfig }
export { FORGE_USAGE_APPLICATION_ID, FORGE_USAGE_SCHEMA_VERSION, UsageLedgerStore }

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeUsage: ForgeUsageService
  }
  interface Events {
    /** Emitted whenever spending crosses a configured 80% warning or 100% limit threshold. */
    'forge-usage/budget-alert'(alert: BudgetAlertRecord): void
  }
}

/** Plugin configuration for `forge-usage`. */
export interface Config {
  /** Override SQLite ledger file path (defaults to `$DSH_HOME/forge-usage/usage.sqlite`). */
  dbPath?: string
  /** User-configured model pricing rules (zero hardcoded prices). */
  pricingRules?: ModelPricingRule[]
  /** Explicit exchange rate table for converting currencies to INR. */
  exchangeRates?: ExchangeRateConfig
  /** Daily, per-task, and project-level INR budget limits. */
  budgets?: BudgetConfig
  /** Automatically listen to `session/event` (`assistant/message`) usage metrics (default true). */
  autoRecordSessionUsage?: boolean
}

const ForgeUsageConfig: z<Config> = z.object({
  dbPath: z.string(),
  autoRecordSessionUsage: z.boolean().default(true),
})

/** Cordis service managing usage metering, pricing, INR conversion, and budget alerts. */
export class ForgeUsageService extends Service {
  static readonly inject: readonly string[] = []

  static readonly Config = ForgeUsageConfig

  readonly store: UsageLedgerStore
  private pricingRules: ModelPricingRule[]
  private exchangeRates: ExchangeRateConfig
  private budgets: BudgetConfig
  private readonly alertListeners = new Set<(alert: BudgetAlertRecord) => void>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeUsage')
    const dbPath = config.dbPath ?? join(resolveDshHome(), 'forge-usage', 'usage.sqlite')
    this.store = new UsageLedgerStore(dbPath)
    this.pricingRules = (config.pricingRules ?? []).map(validatePricingRule)
    this.exchangeRates = config.exchangeRates ?? { ratesToInr: { INR: 1 }, source: 'default-inr-only' }
    this.budgets = validateBudgetConfig(config.budgets ?? {})

    ctx.effect(() => () => {
      this.alertListeners.clear()
      this.store.close()
    }, 'forge-usage.store')

    if (config.autoRecordSessionUsage ?? true) {
      const disposeSession = ctx.on('session/event', (session, event) => {
        if (event.type !== 'assistant/message') return
        const source = event.data.message.source as { kind?: string; provider?: string; model?: string } | undefined
        const provider = source?.provider ?? 'unknown'
        const model = source?.model ?? 'unknown'
        const usage = event.data.usage
        const requestKey = `${session.id}:turn:${event.data.turn}:step:${event.data.step}`
        try {
          this.recordUsage({
            requestKey,
            provider,
            model,
            sessionId: session.id,
            taskId: `${session.id}:turn:${event.data.turn}`,
            projectId: session.header.cwd ?? null,
            promptTokens: usage?.inputTokens ?? null,
            completionTokens: usage?.outputTokens ?? null,
            cacheReadTokens: usage?.cacheReadTokens ?? null,
            cacheWriteTokens: usage?.cacheWriteTokens ?? null,
            reasoningTokens: usage?.reasoningTokens ?? null,
            totalTokens: usage?.totalTokens ?? null,
            succeeded: true,
          })
        } catch {
          // Fail-open: never interrupt session event delivery due to usage metering issues.
        }
      })
      ctx.effect(() => disposeSession, 'forge-usage.session-listener')
    }

    this.registerToolsIfAvailable()
    this.registerCommandsIfAvailable()
  }

  /** Replace configured model pricing rules. */
  setPricingRules(rules: readonly ModelPricingRule[]): void {
    this.pricingRules = rules.map(validatePricingRule)
  }

  /** Replace configured exchange rates to INR. */
  setExchangeRates(config: ExchangeRateConfig): void {
    const cleanRates: Record<string, number> = {}
    for (const [k, v] of Object.entries(config.ratesToInr)) {
      const code = k.trim().toUpperCase()
      if (!/^[A-Z]{3}$/.test(code) || !Number.isFinite(v) || v <= 0) {
        throw new ForgeUsageError('INVALID_FX_RATE', `Invalid FX rate for currency "${k}"`)
      }
      cleanRates[code] = v
    }
    this.exchangeRates = {
      ratesToInr: cleanRates,
      ...(config.source !== undefined ? { source: config.source } : {}),
      updatedAt: config.updatedAt ?? Date.now(),
    }
  }

  /** Replace daily, per-task, and project INR budget settings. */
  setBudgets(config: BudgetConfig): void {
    this.budgets = validateBudgetConfig(config)
  }

  /** Subscribe directly to newly emitted 80% / 100% budget alerts. */
  onBudgetAlert(listener: (alert: BudgetAlertRecord) => void): () => void {
    this.alertListeners.add(listener)
    return () => {
      this.alertListeners.delete(listener)
    }
  }

  /** Record one logical invocation with retry deduplication and budget threshold evaluation. */
  recordUsage(input: UsageLogInput): RecordUsageResult {
    assertNoCredentialData(input)
    if (!input.requestKey.trim()) {
      throw new ForgeUsageError('INVALID_USAGE_INPUT', 'requestKey must be a non-empty string')
    }
    if (!input.provider.trim() || !input.model.trim()) {
      throw new ForgeUsageError('INVALID_USAGE_INPUT', 'provider and model must be non-empty strings')
    }

    const timestamp = Math.trunc(input.timestamp ?? Date.now())
    const attempt = Math.max(1, Math.trunc(input.attempt ?? 1))
    const cost = calculateUsageCost(input, this.pricingRules, this.exchangeRates)

    const promptTokens = typeof input.promptTokens === 'number' && Number.isFinite(input.promptTokens)
      ? Math.max(0, Math.trunc(input.promptTokens))
      : null
    const completionTokens = typeof input.completionTokens === 'number' && Number.isFinite(input.completionTokens)
      ? Math.max(0, Math.trunc(input.completionTokens))
      : null
    const totalTokens = typeof input.totalTokens === 'number' && Number.isFinite(input.totalTokens)
      ? Math.max(0, Math.trunc(input.totalTokens))
      : (promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null)

    const { record, deduplicated } = this.store.upsertUsage({
      requestKey: input.requestKey.trim(),
      attempt,
      provider: input.provider.trim(),
      model: input.model.trim(),
      taskId: input.taskId ?? null,
      sessionId: input.sessionId ?? null,
      projectId: input.projectId ?? null,
      taskClass: input.taskClass ?? null,
      promptTokens,
      completionTokens,
      cacheReadTokens: input.cacheReadTokens ?? null,
      cacheWriteTokens: input.cacheWriteTokens ?? null,
      reasoningTokens: input.reasoningTokens ?? null,
      totalTokens,
      usageMissing: cost.usageMissing,
      costOrigin: cost.costOrigin,
      billingKind: cost.billingKind,
      costCurrency: cost.costCurrency,
      costAmount: cost.costAmount,
      costInr: cost.costInr,
      fxRateToInr: cost.fxRateToInr,
      pricingUnit: cost.pricingUnit,
      succeeded: input.succeeded ?? true,
      warningNote: cost.warningNote,
      timestamp,
    })

    const budgetCheck = evaluateBudgets(this.store, this.budgets, {
      taskId: record.taskId,
      projectId: record.projectId,
      nowMs: timestamp,
      persistAlerts: true,
    })

    for (const alert of budgetCheck.newAlerts) {
      this.ctx.emit('forge-usage/budget-alert', alert)
      for (const listener of this.alertListeners) {
        try {
          listener(alert)
        } catch {
          // Alert listener errors must not corrupt usage persistence.
        }
      }
    }

    return { record, deduplicated, newAlerts: budgetCheck.newAlerts }
  }

  /** Retrieve usage ledger entries (`usage_log`). */
  usageLog(filter?: UsageQueryFilter): UsageLogRecord[] {
    return this.store.queryUsageLog(filter)
  }

  /** Compute aggregated usage & INR spending breakdown (`usage_summary`). */
  usageSummary(filter?: UsageQueryFilter): UsageSummaryResult {
    return this.store.computeUsageSummary(filter)
  }

  /** Evaluate budget status without emitting new alerts (or throw when hard limit is enforced). */
  checkBudget(context: {
    taskId?: string | null | undefined
    projectId?: string | null | undefined
    nowMs?: number | undefined
  }): BudgetCheckResult {
    return evaluateBudgets(this.store, this.budgets, {
      ...context,
      persistAlerts: false,
    })
  }

  /** Throw `BUDGET_EXCEEDED` when `enforceHardLimit` is true and any active scope reached 100%. */
  assertWithinBudget(context: {
    taskId?: string | null | undefined
    projectId?: string | null | undefined
    nowMs?: number | undefined
  }): void {
    const check = this.checkBudget(context)
    if (!check.blocked) return
    const exceeded = check.statuses.find(s => s.state === 'limit_100')
    throw new ForgeUsageError(
      'BUDGET_EXCEEDED',
      exceeded
        ? `Budget exceeded for ${exceeded.scope} "${exceeded.scopeKey}": `
          + `INR ${exceeded.spentInr.toFixed(2)} / ${exceeded.limitInr.toFixed(2)}`
        : 'Spending budget limit reached',
    )
  }

  private registerToolsIfAvailable(): void {
    this.ctx.inject(['tools'], (toolCtx) => {
      const logTool = defineTool({
        name: 'usage_log',
        description:
          'Inspect recorded model usage events (prompt/completion tokens, provider, model, measured vs estimated INR cost). '
          + 'Read-only and never contains credentials.',
        parameters: {
          provider: { type: 'string', description: 'Optional provider filter' },
          model: { type: 'string', description: 'Optional model filter' },
          project_id: { type: 'string', description: 'Optional project filter' },
          session_id: { type: 'string', description: 'Optional session filter' },
          task_id: { type: 'string', description: 'Optional task filter' },
          limit: { type: 'number', description: 'Maximum rows to return (1-200, default 25)' },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              count: { type: 'integer', required: true },
              entries: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    requestKey: { type: 'string', required: true },
                    provider: { type: 'string', required: true },
                    model: { type: 'string', required: true },
                    promptTokens: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
                    completionTokens: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
                    costOrigin: { type: 'string', required: true },
                    costInr: { oneOf: [{ type: 'number' }, { type: 'null' }], required: true },
                    usageMissing: { type: 'boolean', required: true },
                    createdAt: { type: 'integer', required: true },
                  },
                },
              },
            },
          },
          render: (_args, value) => {
            if (value.entries.length === 0) return [{ type: 'text', text: 'No usage records found.' }]
            const lines = value.entries.map(e =>
              `- ${e.provider}/${e.model} [${e.costOrigin}] in=${e.promptTokens ?? 'n/a'} out=${e.completionTokens ?? 'n/a'} `
              + `INR=${e.costInr !== null ? e.costInr.toFixed(4) : 'n/a'} key=${e.requestKey}`,
            )
            return [{ type: 'text', text: `Usage log (${value.count} record(s)):\n${lines.join('\n')}` }]
          },
        },
        timeoutMs: 10_000,
        execute: (args) => {
          const obj = args as Record<string, unknown>
          const entries = this.usageLog({
            ...(typeof obj.provider === 'string' && obj.provider ? { provider: obj.provider } : {}),
            ...(typeof obj.model === 'string' && obj.model ? { model: obj.model } : {}),
            ...(typeof obj.project_id === 'string' && obj.project_id ? { projectId: obj.project_id } : {}),
            ...(typeof obj.session_id === 'string' && obj.session_id ? { sessionId: obj.session_id } : {}),
            ...(typeof obj.task_id === 'string' && obj.task_id ? { taskId: obj.task_id } : {}),
            limit: typeof obj.limit === 'number' ? Math.max(1, Math.min(200, Math.trunc(obj.limit))) : 25,
          })
          return Promise.resolve({
            count: entries.length,
            entries: entries.map(e => ({
              requestKey: e.requestKey,
              provider: e.provider,
              model: e.model,
              promptTokens: e.promptTokens,
              completionTokens: e.completionTokens,
              costOrigin: e.costOrigin,
              costInr: e.costInr,
              usageMissing: e.usageMissing,
              createdAt: e.createdAt,
            })),
          })
        },
      })

      const summaryTool = defineTool({
        name: 'usage_summary',
        description:
          'Summarize token usage and spending in INR, separating measured provider costs from estimated costs, '
          + 'grouped by provider/model, project, session, and task.',
        parameters: {
          project_id: { type: 'string', description: 'Optional project filter' },
          session_id: { type: 'string', description: 'Optional session filter' },
          task_id: { type: 'string', description: 'Optional task filter' },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              totalRequests: { type: 'integer', required: true },
              promptTokens: { type: 'integer', required: true },
              completionTokens: { type: 'integer', required: true },
              totalTokens: { type: 'integer', required: true },
              measuredCostInr: { type: 'number', required: true },
              estimatedCostInr: { type: 'number', required: true },
              totalCostInr: { type: 'number', required: true },
              missingUsageRequests: { type: 'integer', required: true },
              missingPricingRequests: { type: 'integer', required: true },
              alertCount: { type: 'integer', required: true },
            },
          },
          render: (_args, v) => [{
            type: 'text',
            text:
              `Usage summary: ${v.totalRequests} req(s), tokens=${v.totalTokens} `
              + `(in=${v.promptTokens}, out=${v.completionTokens}), `
              + `cost=INR ${v.totalCostInr.toFixed(2)} `
              + `(measured=${v.measuredCostInr.toFixed(2)}, estimated=${v.estimatedCostInr.toFixed(2)}), `
              + `missingUsage=${v.missingUsageRequests}, missingPricing=${v.missingPricingRequests}, alerts=${v.alertCount}`,
          }],
        },
        timeoutMs: 10_000,
        execute: (args) => {
          const obj = args as Record<string, unknown>
          const summary = this.usageSummary({
            ...(typeof obj.project_id === 'string' && obj.project_id ? { projectId: obj.project_id } : {}),
            ...(typeof obj.session_id === 'string' && obj.session_id ? { sessionId: obj.session_id } : {}),
            ...(typeof obj.task_id === 'string' && obj.task_id ? { taskId: obj.task_id } : {}),
          })
          return Promise.resolve({
            totalRequests: summary.totalRequests,
            promptTokens: summary.promptTokens,
            completionTokens: summary.completionTokens,
            totalTokens: summary.totalTokens,
            measuredCostInr: summary.measuredCostInr,
            estimatedCostInr: summary.estimatedCostInr,
            totalCostInr: summary.totalCostInr,
            missingUsageRequests: summary.missingUsageRequests,
            missingPricingRequests: summary.missingPricingRequests,
            alertCount: summary.alerts.length,
          })
        },
      })

      const d1 = toolCtx.tools.register(logTool)
      const d2 = toolCtx.tools.register(summaryTool)
      toolCtx.effect(() => () => {
        d1()
        d2()
      }, 'forge-usage.tools')
    })
  }

  private registerCommandsIfAvailable(): void {
    this.ctx.inject(['commands'], (cmdCtx) => {
      const dispose = cmdCtx.commands.register({
        definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-forge-usage/usage'),
        name: 'usage',
        description: 'Show FORGE token usage, measured vs estimated INR spend, and budget alerts.',
        handler: () => {
          const s = this.usageSummary()
          const lines = [
            'FORGE Usage Summary',
            `Requests: ${s.totalRequests} (measured=${s.measuredRequests}, estimated=${s.estimatedRequests}, `
            + `localZero=${s.localZeroRequests}, missingPricing=${s.missingPricingRequests}, missingUsage=${s.missingUsageRequests})`,
            `Tokens: total=${s.totalTokens} (prompt=${s.promptTokens}, completion=${s.completionTokens})`,
            `Spend (INR): total=${s.totalCostInr.toFixed(2)} `
            + `(measured=${s.measuredCostInr.toFixed(2)}, estimated=${s.estimatedCostInr.toFixed(2)})`,
          ]
          if (s.alerts.length > 0) {
            lines.push(`Recent alerts (${s.alerts.length}):`, ...s.alerts.slice(0, 5).map(a => `- ${a.message}`))
          }
          return Promise.resolve({ kind: 'success' as const, text: lines.join('\n') })
        },
      })
      cmdCtx.effect(() => dispose, 'forge-usage.commands')
    })
  }
}

export default ForgeUsageService

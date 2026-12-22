/**
 * Daily, per-task, and project-level INR budget evaluator emitting deduplicated
 * notifications at 80% (`warning_80`) and 100% (`limit_100`).
 * @module @deepseek-ai/dsh-forge-usage
 */

import { ForgeUsageError } from './error.ts'
import { roundCurrency } from './pricing.ts'
import type { UsageLedgerStore } from './store.ts'
import type {
  BudgetAlertRecord,
  BudgetCheckResult,
  BudgetConfig,
  BudgetScope,
  BudgetScopeStatus,
} from './types.ts'

export function validateBudgetConfig(config: BudgetConfig): BudgetConfig {
  const warn = config.warningThresholdRatio ?? 0.8
  const hard = config.hardLimitRatio ?? 1.0
  if (!Number.isFinite(warn) || warn <= 0 || warn > hard) {
    throw new ForgeUsageError('INVALID_BUDGET', 'warningThresholdRatio must be > 0 and <= hardLimitRatio')
  }
  if (!Number.isFinite(hard) || hard <= 0) {
    throw new ForgeUsageError('INVALID_BUDGET', 'hardLimitRatio must be > 0')
  }
  const checkLimit = (label: string, value: number | undefined): void => {
    if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
      throw new ForgeUsageError('INVALID_BUDGET', `${label} must be a positive finite INR amount`)
    }
  }
  checkLimit('dailyLimitInr', config.dailyLimitInr)
  checkLimit('perTaskLimitInr', config.perTaskLimitInr)
  checkLimit('defaultProjectLimitInr', config.defaultProjectLimitInr)
  if (config.projectLimitsInr) {
    for (const [k, v] of Object.entries(config.projectLimitsInr)) {
      checkLimit(`projectLimitsInr.${k}`, v)
    }
  }
  return config
}

function utcDayBounds(nowMs: number): { key: string; sinceMs: number; untilMs: number } {
  const d = new Date(nowMs)
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth()
  const day = d.getUTCDate()
  const start = Date.UTC(y, m, day, 0, 0, 0, 0)
  const end = Date.UTC(y, m, day, 23, 59, 59, 999)
  const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return { key, sinceMs: start, untilMs: end }
}

/**
 * Evaluate daily, per-task, and project INR budgets and persist deduplicated
 * 80% and 100% alert records.
 */
export function evaluateBudgets(
  store: UsageLedgerStore,
  config: BudgetConfig,
  context: {
    taskId?: string | null | undefined
    projectId?: string | null | undefined
    nowMs?: number | undefined
    persistAlerts?: boolean | undefined
  },
): BudgetCheckResult {
  const nowMs = Math.trunc(context.nowMs ?? Date.now())
  const warnRatio = config.warningThresholdRatio ?? 0.8
  const hardRatio = config.hardLimitRatio ?? 1.0
  const persist = context.persistAlerts ?? true

  const statuses: BudgetScopeStatus[] = []
  const newAlerts: BudgetAlertRecord[] = []
  let blocked = false

  const checkScope = (scope: BudgetScope, scopeKey: string, spentInr: number, limitInr: number): void => {
    const ratio = limitInr > 0 ? roundCurrency(spentInr / limitInr, 4) : 0
    const state: BudgetScopeStatus['state'] =
      ratio >= hardRatio ? 'limit_100' : (ratio >= warnRatio ? 'warning_80' : 'ok')
    statuses.push({
      scope,
      scopeKey,
      spentInr: roundCurrency(spentInr, 4),
      limitInr: roundCurrency(limitInr, 4),
      ratio,
      state,
    })

    if (persist && ratio >= warnRatio) {
      const warnAlert = store.recordAlertOnce({
        scope,
        scopeKey,
        threshold: 'warning_80',
        spentInr,
        limitInr,
        ratio,
        message: `FORGE budget warning (${Math.round(ratio * 100)}%): ${scope} "${scopeKey}" spent INR ${spentInr.toFixed(2)} of INR ${limitInr.toFixed(2)}.`,
        triggeredAt: nowMs,
      })
      if (warnAlert) newAlerts.push(warnAlert)
    }

    if (ratio >= hardRatio) {
      if (persist) {
        const limitAlert = store.recordAlertOnce({
          scope,
          scopeKey,
          threshold: 'limit_100',
          spentInr,
          limitInr,
          ratio,
          message: `FORGE budget limit reached (${Math.round(ratio * 100)}%): ${scope} "${scopeKey}" spent INR ${spentInr.toFixed(2)} of INR ${limitInr.toFixed(2)}.`,
          triggeredAt: nowMs,
        })
        if (limitAlert) newAlerts.push(limitAlert)
      }
      if (config.enforceHardLimit) blocked = true
    }
  }

  if (config.dailyLimitInr !== undefined) {
    const day = utcDayBounds(nowMs)
    const spent = store.sumSpendInr({ sinceMs: day.sinceMs, untilMs: day.untilMs })
    checkScope('daily', day.key, spent, config.dailyLimitInr)
  }

  if (config.perTaskLimitInr !== undefined && context.taskId) {
    const spent = store.sumSpendInr({ taskId: context.taskId })
    checkScope('task', context.taskId, spent, config.perTaskLimitInr)
  }

  if (context.projectId) {
    const projLimit = config.projectLimitsInr?.[context.projectId] ?? config.defaultProjectLimitInr
    if (projLimit !== undefined) {
      const spent = store.sumSpendInr({ projectId: context.projectId })
      checkScope('project', context.projectId, spent, projLimit)
    }
  }

  return { statuses, newAlerts, blocked }
}

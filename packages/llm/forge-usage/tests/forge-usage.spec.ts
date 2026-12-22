import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import CommandRegistry from '@deepseek-ai/dsh-commands'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import ForgeUsageService, {
  ForgeUsageError,
  calculateUsageCost,
  convertToInr,
  roundCurrency,
  type BudgetAlertRecord,
  type ExchangeRateConfig,
  type ModelPricingRule,
} from '../src/index.ts'

const tempDirs: string[] = []
const contextsToDispose: Context[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const SAMPLE_FX: ExchangeRateConfig = {
  ratesToInr: { USD: 84.5, EUR: 91.2, INR: 1 },
  source: 'test-config',
}

const SAMPLE_RULES: ModelPricingRule[] = [
  {
    provider: 'openai',
    model: 'sample-1m',
    unit: 'per_1m_tokens',
    inputRate: 2.5,
    outputRate: 10,
    cacheReadRate: 1.25,
    reasoningRate: 10,
    currency: 'USD',
  },
  {
    provider: 'custom-gw',
    model: 'sample-1k',
    unit: 'per_1k_tokens',
    inputRate: 0.002,
    outputRate: 0.008,
    currency: 'EUR',
  },
  {
    provider: 'groq',
    model: 'sample-token',
    unit: 'per_token',
    inputRate: 0.000001,
    outputRate: 0.000002,
    currency: 'USD',
  },
  {
    provider: 'search-api',
    model: '*',
    unit: 'per_request',
    inputRate: 0,
    outputRate: 0,
    flatFeePerRequest: 2.5,
    currency: 'INR',
  },
  {
    provider: 'ollama',
    model: '*',
    unit: 'per_1m_tokens',
    inputRate: 0,
    outputRate: 0,
    currency: 'INR',
    billingKind: 'local_free',
  },
]

afterEach(async () => {
  while (contextsToDispose.length > 0) {
    const ctx = contextsToDispose.pop()
    if (ctx) await ctx.fiber.dispose()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('FORGE Phase 6B — Usage Tracking and INR Budget Engine', () => {
  it('calculates pricing across all units, rounds safely, converts to INR, and distinguishes measured vs estimated vs subscription', () => {
    // Decimal rounding
    expect(roundCurrency(0.1 + 0.2, 4)).toBe(0.3)

    // 1. per_1m_tokens with cache read & reasoning tokens
    const res1m = calculateUsageCost(
      {
        requestKey: 'k-1m',
        provider: 'openai',
        model: 'sample-1m',
        promptTokens: 100_000,
        completionTokens: 20_000,
        cacheReadTokens: 40_000,
        reasoningTokens: 10_000,
      },
      SAMPLE_RULES,
      SAMPLE_FX,
    )
    // 0.1*2.5 + 0.04*1.25 + 0.02*10 + 0.01*10 = 0.25 + 0.05 + 0.2 + 0.1 = 0.6 USD -> 50.7 INR
    expect(res1m.costOrigin).toBe('estimated')
    expect(res1m.costAmount).toBe(0.6)
    expect(res1m.costInr).toBe(50.7)

    // 2. per_1k_tokens in EUR
    const res1k = calculateUsageCost(
      {
        requestKey: 'k-1k',
        provider: 'custom-gw',
        model: 'sample-1k',
        promptTokens: 5_000,
        completionTokens: 2_000,
      },
      SAMPLE_RULES,
      SAMPLE_FX,
    )
    // 5*0.002 + 2*0.008 = 0.026 EUR * 91.2 = 2.3712 INR
    expect(res1k.costOrigin).toBe('estimated')
    expect(res1k.costAmount).toBe(0.026)
    expect(res1k.costInr).toBe(2.3712)

    // 3. per_token
    const resTok = calculateUsageCost(
      {
        requestKey: 'k-tok',
        provider: 'groq',
        model: 'sample-token',
        promptTokens: 1000,
        completionTokens: 500,
      },
      SAMPLE_RULES,
      SAMPLE_FX,
    )
    expect(resTok.costAmount).toBe(0.002)
    expect(resTok.costInr).toBe(0.169)

    // 4. per_request flat fee works even when token usage is missing
    const resReq = calculateUsageCost(
      {
        requestKey: 'k-req',
        provider: 'search-api',
        model: 'any-model',
        promptTokens: null,
        completionTokens: null,
      },
      SAMPLE_RULES,
      SAMPLE_FX,
    )
    expect(resReq.usageMissing).toBe(true)
    expect(resReq.costOrigin).toBe('estimated')
    expect(resReq.costInr).toBe(2.5)

    // 5. Measured provider cost overrides estimate and tags costOrigin='measured'
    const measured = calculateUsageCost(
      {
        requestKey: 'k-meas',
        provider: 'openai',
        model: 'sample-1m',
        promptTokens: 100_000,
        completionTokens: 20_000,
        measuredCost: { amount: 0.42, currency: 'USD' },
      },
      SAMPLE_RULES,
      SAMPLE_FX,
    )
    expect(measured.costOrigin).toBe('measured')
    expect(measured.costAmount).toBe(0.42)
    expect(measured.costInr).toBe(35.49)

    // 6. Consumer subscription without verified API pricing MUST NOT assume free credits
    const sub = calculateUsageCost(
      {
        requestKey: 'k-sub',
        provider: 'consumer-plan',
        model: 'web-model',
        billingKind: 'consumer_subscription_unverified',
        promptTokens: 1000,
        completionTokens: 500,
      },
      SAMPLE_RULES,
      SAMPLE_FX,
    )
    expect(sub.costOrigin).toBe('missing_pricing')
    expect(sub.costInr).toBeNull()
    expect(sub.warningNote).toContain('never assume subscriptions include free API credits')

    // 7. Local Ollama records local_zero
    const local = calculateUsageCost(
      {
        requestKey: 'k-local',
        provider: 'ollama',
        model: 'llama-local',
        promptTokens: 500,
        completionTokens: 100,
      },
      SAMPLE_RULES,
      SAMPLE_FX,
    )
    expect(local.costOrigin).toBe('local_zero')
    expect(local.costInr).toBe(0)

    // 8. Missing FX rate fails explicitly in convertToInr
    expect(() => convertToInr(10, 'GBP', SAMPLE_FX)).toThrow(ForgeUsageError)
  })

  it('deduplicates retries, handles missing token usage gracefully, and rejects credentials without echoing', async () => {
    const base = makeTempDir('forge-usage-retry-')
    const ctx = new Context()
    contextsToDispose.push(ctx)
    await ctx.plugin(ForgeUsageService, {
      dbPath: join(base, 'usage.sqlite'),
      pricingRules: SAMPLE_RULES,
      exchangeRates: SAMPLE_FX,
      autoRecordSessionUsage: false,
    })

    // Attempt 1 failed with missing usage
    const a1 = ctx.forgeUsage.recordUsage({
      requestKey: 'sess-1:turn:1:step:1',
      attempt: 1,
      provider: 'openai',
      model: 'sample-1m',
      sessionId: 'sess-1',
      taskId: 'task-1',
      projectId: 'proj-a',
      succeeded: false,
    })
    expect(a1.deduplicated).toBe(false)
    expect(a1.record.usageMissing).toBe(true)
    expect(a1.record.costOrigin).toBe('missing_pricing')

    // Attempt 2 succeeded with real token usage -> must REPLACE attempt 1 (no double-counting!)
    const a2 = ctx.forgeUsage.recordUsage({
      requestKey: 'sess-1:turn:1:step:1',
      attempt: 2,
      provider: 'openai',
      model: 'sample-1m',
      sessionId: 'sess-1',
      taskId: 'task-1',
      projectId: 'proj-a',
      promptTokens: 100_000,
      completionTokens: 10_000,
      succeeded: true,
    })
    expect(a2.deduplicated).toBe(true)
    expect(a2.record.attempt).toBe(2)
    expect(a2.record.usageMissing).toBe(false)

    // Replaying an earlier attempt 1 must NOT overwrite attempt 2
    const staleReplay = ctx.forgeUsage.recordUsage({
      requestKey: 'sess-1:turn:1:step:1',
      attempt: 1,
      provider: 'openai',
      model: 'sample-1m',
      promptTokens: 500,
      completionTokens: 500,
      succeeded: false,
    })
    expect(staleReplay.deduplicated).toBe(true)
    expect(staleReplay.record.promptTokens).toBe(100_000)

    const summary = ctx.forgeUsage.usageSummary()
    expect(summary.totalRequests).toBe(1)
    expect(summary.promptTokens).toBe(100_000)
    expect(summary.completionTokens).toBe(10_000)
    expect(summary.missingUsageRequests).toBe(0)

    // Credential field rejected
    expect(() =>
      ctx.forgeUsage.recordUsage({
        requestKey: 'bad-key',
        provider: 'openai',
        model: 'sample-1m',
        apiKey: 'should-fail',
      } as never),
    ).toThrow(ForgeUsageError)

    // Secret pattern in metadata rejected without echoing secret
    const secretToken = 'sk-proj-TestSecretKey1234567890abcdef'
    let secretErr: unknown
    try {
      ctx.forgeUsage.recordUsage({
        requestKey: `req-${secretToken}`,
        provider: 'openai',
        model: 'sample-1m',
      })
    } catch (err: unknown) {
      secretErr = err
    }
    expect(secretErr).toBeInstanceOf(ForgeUsageError)
    expect((secretErr as Error).message).not.toContain(secretToken)
  })

  it('triggers daily, per-task, and project INR budget alerts at 80% and 100% without spamming, and enforces hard limits', async () => {
    const base = makeTempDir('forge-usage-budget-')
    const ctx = new Context()
    contextsToDispose.push(ctx)
    await ctx.plugin(ForgeUsageService, {
      dbPath: join(base, 'usage.sqlite'),
      pricingRules: SAMPLE_RULES,
      exchangeRates: SAMPLE_FX,
      budgets: {
        dailyLimitInr: 100,
        perTaskLimitInr: 50,
        projectLimitsInr: { 'proj-alpha': 80 },
        warningThresholdRatio: 0.8,
        hardLimitRatio: 1.0,
        enforceHardLimit: true,
      },
      autoRecordSessionUsage: false,
    })

    const emitted: BudgetAlertRecord[] = []
    ctx.forgeUsage.onBudgetAlert(alert => emitted.push(alert))
    const ts = Date.UTC(2026, 11, 22, 10, 0, 0)

    // Spend 42 INR -> crosses task 80% (42/50 = 84%), still below project/daily 80%
    const r1 = ctx.forgeUsage.recordUsage({
      requestKey: 'b-1',
      provider: 'openai',
      model: 'sample-1m',
      taskId: 't-1',
      projectId: 'proj-alpha',
      measuredCost: { amount: 42, currency: 'INR' },
      timestamp: ts,
    })
    expect(r1.newAlerts.map(a => `${a.scope}:${a.threshold}`)).toEqual(['task:warning_80'])

    // Spend another 10 INR -> total 52 INR (task 104% limit_100, no duplicate task:warning_80)
    const r2 = ctx.forgeUsage.recordUsage({
      requestKey: 'b-2',
      provider: 'openai',
      model: 'sample-1m',
      taskId: 't-1',
      projectId: 'proj-alpha',
      measuredCost: { amount: 10, currency: 'INR' },
      timestamp: ts + 1000,
    })
    expect(r2.newAlerts.map(a => `${a.scope}:${a.threshold}`)).toEqual(['task:limit_100'])

    // Hard limit assertion throws BUDGET_EXCEEDED
    expect(() => {
      ctx.forgeUsage.assertWithinBudget({ taskId: 't-1', projectId: 'proj-alpha', nowMs: ts + 2000 })
    }).toThrow(ForgeUsageError)

    // Spend 30 more INR -> total 82 INR (daily 82% warning_80, project 102.5% warning_80 + limit_100)
    const r3 = ctx.forgeUsage.recordUsage({
      requestKey: 'b-3',
      provider: 'openai',
      model: 'sample-1m',
      taskId: 't-2',
      projectId: 'proj-alpha',
      measuredCost: { amount: 30, currency: 'INR' },
      timestamp: ts + 3000,
    })
    const keys3 = r3.newAlerts.map(a => `${a.scope}:${a.threshold}`).sort()
    expect(keys3).toEqual(['daily:warning_80', 'project:limit_100', 'project:warning_80'])

    // Spend 20 more INR -> total 102 INR (daily 102% limit_100)
    const r4 = ctx.forgeUsage.recordUsage({
      requestKey: 'b-4',
      provider: 'openai',
      model: 'sample-1m',
      taskId: 't-3',
      projectId: 'proj-alpha',
      measuredCost: { amount: 20, currency: 'INR' },
      timestamp: ts + 4000,
    })
    expect(r4.newAlerts.map(a => `${a.scope}:${a.threshold}`)).toEqual(['daily:limit_100'])

    // All 6 unique alerts emitted exactly once
    expect(emitted).toHaveLength(6)
  })

  it('exposes usage_log and usage_summary tools cleanly through ctx.tools', async () => {
    const base = makeTempDir('forge-usage-tools-')
    const ctx = new Context()
    contextsToDispose.push(ctx)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CommandRegistry)
    await ctx.plugin(ForgeUsageService, {
      dbPath: join(base, 'usage.sqlite'),
      pricingRules: SAMPLE_RULES,
      exchangeRates: SAMPLE_FX,
      autoRecordSessionUsage: false,
    })

    ctx.forgeUsage.recordUsage({
      requestKey: 't-log-1',
      provider: 'openai',
      model: 'sample-1m',
      projectId: 'proj-1',
      sessionId: 'sess-1',
      taskId: 'task-1',
      promptTokens: 50_000,
      completionTokens: 10_000,
      measuredCost: { amount: 0.25, currency: 'USD' },
    })
    ctx.forgeUsage.recordUsage({
      requestKey: 't-log-2',
      provider: 'custom-gw',
      model: 'sample-1k',
      projectId: 'proj-1',
      sessionId: 'sess-1',
      taskId: 'task-2',
      promptTokens: 5_000,
      completionTokens: 2_000,
    })

    const logRes = await executeModelToolFixture(ctx, {
      callId: brandString<ToolCallId>('u-log-call'),
      name: 'usage_log',
      arguments: { project_id: 'proj-1' },
      signal: new AbortController().signal,
    })
    expect(logRes.isError).toBe(false)
    if (!logRes.isError) {
      expect((logRes.value as { count: number }).count).toBe(2)
    }

    const sumRes = await executeModelToolFixture(ctx, {
      callId: brandString<ToolCallId>('u-sum-call'),
      name: 'usage_summary',
      arguments: { project_id: 'proj-1' },
      signal: new AbortController().signal,
    })
    expect(sumRes.isError).toBe(false)
    if (!sumRes.isError) {
      const val = sumRes.value as {
        totalRequests: number
        measuredCostInr: number
        estimatedCostInr: number
        totalCostInr: number
      }
      expect(val.totalRequests).toBe(2)
      expect(val.measuredCostInr).toBe(21.125)
      expect(val.estimatedCostInr).toBe(2.3712)
      expect(val.totalCostInr).toBe(23.4962)
    }
  })
})

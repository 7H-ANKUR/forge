/**
 * SQLite persistence (`node:sqlite`, WAL mode) for FORGE Model Hub:
 * routing policy, model profiles, capabilities, INR/USD pricing, usage log, and budgets.
 * Never stores API keys or credentials.
 * @module @deepseek-ai/dsh-forge-model-hub
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defaultModelProfiles, isLocalProviderId } from './providers.ts'
import type {
  BudgetStatusDto,
  ModelBudgetConfigDto,
  ModelBudgetPatchDto,
  ModelCapabilityDto,
  ModelPricingEntryDto,
  ModelProfileDto,
  ModelRefDto,
  ModelRoutingConfigDto,
  ModelRoutingMode,
  ModelRoutingPatchDto,
  ModelTaskClass,
  ModelUsageEntryDto,
  SaveModelProfileInputDto,
  UpdatePricingInputDto,
  UsageBreakdownRowDto,
  UsageSummaryDto,
} from './types.ts'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS model_hub_routing (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  mode TEXT NOT NULL,
  default_model_json TEXT,
  locked_model_json TEXT,
  local_only INTEGER NOT NULL DEFAULT 0,
  allow_cloud_fallback INTEGER NOT NULL DEFAULT 1,
  auto_fallback INTEGER NOT NULL DEFAULT 1,
  fallback_chain_json TEXT NOT NULL DEFAULT '[]',
  task_rules_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS model_hub_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  primary_json TEXT NOT NULL,
  fallback_json TEXT,
  routing_mode TEXT NOT NULL,
  temperature REAL,
  require_tools INTEGER NOT NULL DEFAULT 0,
  max_daily_budget_inr REAL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS model_hub_capabilities (
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  is_local INTEGER NOT NULL DEFAULT 0,
  chat INTEGER,
  streaming INTEGER,
  tool_calling INTEGER,
  structured_output INTEGER,
  vision INTEGER,
  long_context INTEGER,
  reasoning INTEGER,
  embeddings INTEGER,
  context_window INTEGER,
  max_output_tokens INTEGER,
  source TEXT NOT NULL DEFAULT 'unknown',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, model)
);

CREATE TABLE IF NOT EXISTS model_hub_pricing (
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_per_million_usd REAL NOT NULL,
  output_per_million_usd REAL NOT NULL,
  source TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, model)
);

CREATE TABLE IF NOT EXISTS model_hub_budgets (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  daily_limit_inr REAL,
  monthly_limit_inr REAL,
  project_limit_inr REAL,
  session_limit_inr REAL,
  warn_threshold_pct REAL NOT NULL DEFAULT 80,
  hard_threshold_pct REAL NOT NULL DEFAULT 100,
  action_at_limit TEXT NOT NULL DEFAULT 'warn',
  usd_to_inr_rate REAL NOT NULL DEFAULT 84,
  fx_source TEXT NOT NULL DEFAULT 'user-configurable default (update in Budgets)',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS model_hub_usage_log (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  project_id TEXT,
  session_id TEXT,
  timestamp INTEGER NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cached_tokens INTEGER,
  reasoning_tokens INTEGER,
  duration_ms INTEGER NOT NULL,
  cost_usd REAL,
  cost_inr REAL,
  is_estimated INTEGER NOT NULL DEFAULT 1,
  is_local INTEGER NOT NULL DEFAULT 0,
  usage_available INTEGER NOT NULL DEFAULT 0,
  success INTEGER NOT NULL DEFAULT 1,
  error_code TEXT,
  routing_mode TEXT NOT NULL,
  fallback_from TEXT
);

CREATE INDEX IF NOT EXISTS idx_mh_usage_ts ON model_hub_usage_log(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_mh_usage_provider ON model_hub_usage_log(provider, model);
`

function parseJsonOr<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch (_err: unknown) {
    // Corrupted JSON falls back cleanly rather than crashing startup.
    return fallback
  }
}

function toBoolOrNull(val: unknown): boolean | null {
  if (val === null || val === undefined) return null
  return Number(val) !== 0
}

function startOfUtcDay(now: number): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

function startOfUtcMonth(now: number): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
}

export class ModelHubStore {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec(SCHEMA_SQL)
    this.seedDefaults()
  }

  private seedDefaults(): void {
    const now = Date.now()
    const routingExists = this.db.prepare('SELECT id FROM model_hub_routing WHERE id = 1').get()
    if (!routingExists) {
      this.db.prepare(`
        INSERT INTO model_hub_routing
        (id, mode, default_model_json, locked_model_json, local_only, allow_cloud_fallback,
         auto_fallback, fallback_chain_json, task_rules_json, updated_at)
        VALUES (1, 'manual', NULL, NULL, 0, 1, 1, '[]', '{}', ?)
      `).run(now)
    }

    const budgetExists = this.db.prepare('SELECT id FROM model_hub_budgets WHERE id = 1').get()
    if (!budgetExists) {
      this.db.prepare(`
        INSERT INTO model_hub_budgets
        (id, daily_limit_inr, monthly_limit_inr, project_limit_inr, session_limit_inr,
         warn_threshold_pct, hard_threshold_pct, action_at_limit, usd_to_inr_rate, fx_source, updated_at)
        VALUES (1, NULL, NULL, NULL, NULL, 80, 100, 'warn', 84, 'user-configurable default (update in Budgets)', ?)
      `).run(now)
    }

    const profileCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM model_hub_profiles').get() as { cnt: number }
    if (profileCount.cnt === 0) {
      const insert = this.db.prepare(`
        INSERT INTO model_hub_profiles
        (id, name, description, primary_json, fallback_json, routing_mode, temperature,
         require_tools, max_daily_budget_inr, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      for (const p of defaultModelProfiles(now)) {
        insert.run(
          p.id,
          p.name,
          p.description,
          JSON.stringify(p.primary),
          p.fallback ? JSON.stringify(p.fallback) : null,
          p.routingMode,
          p.temperature,
          p.requireTools ? 1 : 0,
          p.maxDailyBudgetInr,
          p.updatedAt,
        )
      }
    }
  }

  close(): void {
    this.db.close()
  }

  getRouting(): ModelRoutingConfigDto {
    const row = this.db.prepare('SELECT * FROM model_hub_routing WHERE id = 1').get() as Record<string, unknown>
    return {
      mode: row['mode'] as ModelRoutingMode,
      defaultModel: parseJsonOr<ModelRefDto | null>(row['default_model_json'] as string | null, null),
      lockedModel: parseJsonOr<ModelRefDto | null>(row['locked_model_json'] as string | null, null),
      localOnly: Number(row['local_only']) !== 0,
      allowCloudFallback: Number(row['allow_cloud_fallback']) !== 0,
      autoFallback: Number(row['auto_fallback']) !== 0,
      fallbackChain: parseJsonOr<ModelRefDto[]>(row['fallback_chain_json'] as string, []),
      taskRules: parseJsonOr<Partial<Record<ModelTaskClass, ModelRefDto>>>(row['task_rules_json'] as string, {}),
      updatedAt: Number(row['updated_at']),
    }
  }

  updateRouting(patch: ModelRoutingPatchDto): ModelRoutingConfigDto {
    const cur = this.getRouting()
    const next: ModelRoutingConfigDto = {
      mode: patch.mode ?? cur.mode,
      defaultModel: patch.defaultModel !== undefined ? patch.defaultModel : cur.defaultModel,
      lockedModel: patch.lockedModel !== undefined ? patch.lockedModel : cur.lockedModel,
      localOnly: patch.localOnly ?? cur.localOnly,
      allowCloudFallback: patch.allowCloudFallback ?? cur.allowCloudFallback,
      autoFallback: patch.autoFallback ?? cur.autoFallback,
      fallbackChain: patch.fallbackChain ?? cur.fallbackChain,
      taskRules: patch.taskRules ?? cur.taskRules,
      updatedAt: Date.now(),
    }
    this.db.prepare(`
      UPDATE model_hub_routing
      SET mode = ?, default_model_json = ?, locked_model_json = ?, local_only = ?,
          allow_cloud_fallback = ?, auto_fallback = ?, fallback_chain_json = ?,
          task_rules_json = ?, updated_at = ?
      WHERE id = 1
    `).run(
      next.mode,
      next.defaultModel ? JSON.stringify(next.defaultModel) : null,
      next.lockedModel ? JSON.stringify(next.lockedModel) : null,
      next.localOnly ? 1 : 0,
      next.allowCloudFallback ? 1 : 0,
      next.autoFallback ? 1 : 0,
      JSON.stringify(next.fallbackChain),
      JSON.stringify(next.taskRules),
      next.updatedAt,
    )
    return next
  }

  listProfiles(): ModelProfileDto[] {
    const rows = this.db.prepare('SELECT * FROM model_hub_profiles ORDER BY name ASC').all() as Array<Record<string, unknown>>
    return rows.map(row => ({
      id: String(row['id']),
      name: String(row['name']),
      description: String(row['description']),
      primary: parseJsonOr<ModelRefDto>(row['primary_json'] as string, { provider: 'openai', model: 'gpt-4o-mini' }),
      fallback: parseJsonOr<ModelRefDto | null>(row['fallback_json'] as string | null, null),
      routingMode: row['routing_mode'] as ModelRoutingMode,
      temperature: typeof row['temperature'] === 'number' ? row['temperature'] : null,
      requireTools: Number(row['require_tools']) !== 0,
      maxDailyBudgetInr: typeof row['max_daily_budget_inr'] === 'number' ? row['max_daily_budget_inr'] : null,
      updatedAt: Number(row['updated_at']),
    }))
  }

  saveProfile(input: SaveModelProfileInputDto): ModelProfileDto {
    const name = input.name.trim()
    if (!name) throw new Error('Profile name is required.')
    const id = input.id?.trim() || `profile:${randomUUID()}`
    const now = Date.now()
    const profile: ModelProfileDto = {
      id,
      name,
      description: (input.description ?? '').trim(),
      primary: input.primary,
      fallback: input.fallback ?? null,
      routingMode: input.routingMode,
      temperature: input.temperature ?? null,
      requireTools: input.requireTools ?? false,
      maxDailyBudgetInr: input.maxDailyBudgetInr ?? null,
      updatedAt: now,
    }
    this.db.prepare(`
      INSERT INTO model_hub_profiles
      (id, name, description, primary_json, fallback_json, routing_mode, temperature,
       require_tools, max_daily_budget_inr, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        primary_json = excluded.primary_json,
        fallback_json = excluded.fallback_json,
        routing_mode = excluded.routing_mode,
        temperature = excluded.temperature,
        require_tools = excluded.require_tools,
        max_daily_budget_inr = excluded.max_daily_budget_inr,
        updated_at = excluded.updated_at
    `).run(
      profile.id,
      profile.name,
      profile.description,
      JSON.stringify(profile.primary),
      profile.fallback ? JSON.stringify(profile.fallback) : null,
      profile.routingMode,
      profile.temperature,
      profile.requireTools ? 1 : 0,
      profile.maxDailyBudgetInr,
      profile.updatedAt,
    )
    return profile
  }

  deleteProfile(id: string): boolean {
    const res = this.db.prepare('DELETE FROM model_hub_profiles WHERE id = ?').run(id)
    return Number(res.changes) > 0
  }

  upsertCapability(cap: Omit<ModelCapabilityDto, 'updatedAt'>): ModelCapabilityDto {
    const updatedAt = Date.now()
    const toInt = (v: boolean | null): number | null => v === null ? null : v ? 1 : 0
    this.db.prepare(`
      INSERT INTO model_hub_capabilities
      (provider, model, is_local, chat, streaming, tool_calling, structured_output, vision,
       long_context, reasoning, embeddings, context_window, max_output_tokens, source, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, model) DO UPDATE SET
        is_local = excluded.is_local,
        chat = excluded.chat,
        streaming = excluded.streaming,
        tool_calling = excluded.tool_calling,
        structured_output = excluded.structured_output,
        vision = excluded.vision,
        long_context = excluded.long_context,
        reasoning = excluded.reasoning,
        embeddings = excluded.embeddings,
        context_window = excluded.context_window,
        max_output_tokens = excluded.max_output_tokens,
        source = excluded.source,
        updated_at = excluded.updated_at
    `).run(
      cap.provider,
      cap.model,
      cap.isLocal ? 1 : 0,
      toInt(cap.chat),
      toInt(cap.streaming),
      toInt(cap.toolCalling),
      toInt(cap.structuredOutput),
      toInt(cap.vision),
      toInt(cap.longContext),
      toInt(cap.reasoning),
      toInt(cap.embeddings),
      cap.contextWindow,
      cap.maxOutputTokens,
      cap.source,
      updatedAt,
    )
    return { ...cap, updatedAt }
  }

  listCapabilities(): ModelCapabilityDto[] {
    const rows = this.db.prepare('SELECT * FROM model_hub_capabilities ORDER BY provider ASC, model ASC').all() as Array<Record<string, unknown>>
    return rows.map(row => ({
      provider: String(row['provider']),
      model: String(row['model']),
      isLocal: Number(row['is_local']) !== 0,
      chat: toBoolOrNull(row['chat']),
      streaming: toBoolOrNull(row['streaming']),
      toolCalling: toBoolOrNull(row['tool_calling']),
      structuredOutput: toBoolOrNull(row['structured_output']),
      vision: toBoolOrNull(row['vision']),
      longContext: toBoolOrNull(row['long_context']),
      reasoning: toBoolOrNull(row['reasoning']),
      embeddings: toBoolOrNull(row['embeddings']),
      contextWindow: typeof row['context_window'] === 'number' ? row['context_window'] : null,
      maxOutputTokens: typeof row['max_output_tokens'] === 'number' ? row['max_output_tokens'] : null,
      source: row['source'] as ModelCapabilityDto['source'],
      updatedAt: Number(row['updated_at']),
    }))
  }

  listPricing(): ModelPricingEntryDto[] {
    const rows = this.db.prepare('SELECT * FROM model_hub_pricing ORDER BY provider ASC, model ASC').all() as Array<Record<string, unknown>>
    return rows.map(row => ({
      provider: String(row['provider']),
      model: String(row['model']),
      inputPerMillionUsd: Number(row['input_per_million_usd']),
      outputPerMillionUsd: Number(row['output_per_million_usd']),
      source: String(row['source']),
      currency: row['currency'] === 'INR' ? 'INR' : 'USD',
      updatedAt: Number(row['updated_at']),
    }))
  }

  getPricing(provider: string, model: string): ModelPricingEntryDto | null {
    const row = this.db.prepare(
      'SELECT * FROM model_hub_pricing WHERE provider = ? AND model = ?',
    ).get(provider, model) as Record<string, unknown> | undefined
    if (!row) return null
    return {
      provider: String(row['provider']),
      model: String(row['model']),
      inputPerMillionUsd: Number(row['input_per_million_usd']),
      outputPerMillionUsd: Number(row['output_per_million_usd']),
      source: String(row['source']),
      currency: row['currency'] === 'INR' ? 'INR' : 'USD',
      updatedAt: Number(row['updated_at']),
    }
  }

  updatePricing(input: UpdatePricingInputDto): ModelPricingEntryDto {
    const entry: ModelPricingEntryDto = {
      provider: input.provider.trim(),
      model: input.model.trim(),
      inputPerMillionUsd: Math.max(0, input.inputPerMillionUsd),
      outputPerMillionUsd: Math.max(0, input.outputPerMillionUsd),
      source: (input.source ?? 'user-configured').trim(),
      currency: input.currency ?? 'USD',
      updatedAt: Date.now(),
    }
    this.db.prepare(`
      INSERT INTO model_hub_pricing
      (provider, model, input_per_million_usd, output_per_million_usd, source, currency, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, model) DO UPDATE SET
        input_per_million_usd = excluded.input_per_million_usd,
        output_per_million_usd = excluded.output_per_million_usd,
        source = excluded.source,
        currency = excluded.currency,
        updated_at = excluded.updated_at
    `).run(
      entry.provider,
      entry.model,
      entry.inputPerMillionUsd,
      entry.outputPerMillionUsd,
      entry.source,
      entry.currency,
      entry.updatedAt,
    )
    return entry
  }

  getBudgets(): ModelBudgetConfigDto {
    const row = this.db.prepare('SELECT * FROM model_hub_budgets WHERE id = 1').get() as Record<string, unknown>
    return {
      dailyLimitInr: typeof row['daily_limit_inr'] === 'number' ? row['daily_limit_inr'] : null,
      monthlyLimitInr: typeof row['monthly_limit_inr'] === 'number' ? row['monthly_limit_inr'] : null,
      projectLimitInr: typeof row['project_limit_inr'] === 'number' ? row['project_limit_inr'] : null,
      sessionLimitInr: typeof row['session_limit_inr'] === 'number' ? row['session_limit_inr'] : null,
      warnThresholdPct: Number(row['warn_threshold_pct']),
      hardThresholdPct: Number(row['hard_threshold_pct']),
      actionAtLimit: row['action_at_limit'] as ModelBudgetConfigDto['actionAtLimit'],
      usdToInrRate: Number(row['usd_to_inr_rate']),
      fxSource: String(row['fx_source']),
      updatedAt: Number(row['updated_at']),
    }
  }

  updateBudgets(patch: ModelBudgetPatchDto): ModelBudgetConfigDto {
    const cur = this.getBudgets()
    const next: ModelBudgetConfigDto = {
      dailyLimitInr: patch.dailyLimitInr !== undefined ? patch.dailyLimitInr : cur.dailyLimitInr,
      monthlyLimitInr: patch.monthlyLimitInr !== undefined ? patch.monthlyLimitInr : cur.monthlyLimitInr,
      projectLimitInr: patch.projectLimitInr !== undefined ? patch.projectLimitInr : cur.projectLimitInr,
      sessionLimitInr: patch.sessionLimitInr !== undefined ? patch.sessionLimitInr : cur.sessionLimitInr,
      warnThresholdPct: patch.warnThresholdPct ?? cur.warnThresholdPct,
      hardThresholdPct: patch.hardThresholdPct ?? cur.hardThresholdPct,
      actionAtLimit: patch.actionAtLimit ?? cur.actionAtLimit,
      usdToInrRate: patch.usdToInrRate !== undefined && patch.usdToInrRate > 0 ? patch.usdToInrRate : cur.usdToInrRate,
      fxSource: patch.fxSource !== undefined ? patch.fxSource.trim() : cur.fxSource,
      updatedAt: Date.now(),
    }
    this.db.prepare(`
      UPDATE model_hub_budgets
      SET daily_limit_inr = ?, monthly_limit_inr = ?, project_limit_inr = ?, session_limit_inr = ?,
          warn_threshold_pct = ?, hard_threshold_pct = ?, action_at_limit = ?,
          usd_to_inr_rate = ?, fx_source = ?, updated_at = ?
      WHERE id = 1
    `).run(
      next.dailyLimitInr,
      next.monthlyLimitInr,
      next.projectLimitInr,
      next.sessionLimitInr,
      next.warnThresholdPct,
      next.hardThresholdPct,
      next.actionAtLimit,
      next.usdToInrRate,
      next.fxSource,
      next.updatedAt,
    )
    return next
  }

  recordUsage(input: {
    provider: string
    model: string
    projectId?: string | null
    sessionId?: string | null
    inputTokens: number | null
    outputTokens: number | null
    cachedTokens: number | null
    reasoningTokens: number | null
    durationMs: number
    success: boolean
    errorCode?: string | null
    routingMode: ModelRoutingMode
    fallbackFrom?: string | null
  }): ModelUsageEntryDto {
    const isLocal = isLocalProviderId(input.provider)
    const usageAvailable = input.inputTokens !== null || input.outputTokens !== null
    const pricing = isLocal ? null : this.getPricing(input.provider, input.model)
    const budgets = this.getBudgets()

    let costUsd: number | null = null
    let costInr: number | null = null
    let isEstimated = false

    if (isLocal) {
      costUsd = 0
      costInr = 0
    } else if (pricing && usageAvailable) {
      const inTok = input.inputTokens ?? 0
      const outTok = input.outputTokens ?? 0
      if (pricing.currency === 'INR') {
        costInr = (inTok * pricing.inputPerMillionUsd + outTok * pricing.outputPerMillionUsd) / 1_000_000
        costUsd = budgets.usdToInrRate > 0 ? costInr / budgets.usdToInrRate : null
      } else {
        costUsd = (inTok * pricing.inputPerMillionUsd + outTok * pricing.outputPerMillionUsd) / 1_000_000
        costInr = costUsd * budgets.usdToInrRate
      }
      isEstimated = true
    }

    const entry: ModelUsageEntryDto = {
      id: `usage:${randomUUID()}`,
      provider: input.provider,
      model: input.model,
      projectId: input.projectId ?? null,
      sessionId: input.sessionId ?? null,
      timestamp: Date.now(),
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      cachedTokens: input.cachedTokens,
      reasoningTokens: input.reasoningTokens,
      durationMs: Math.max(0, Math.round(input.durationMs)),
      costUsd,
      costInr,
      isEstimated,
      isLocal,
      usageAvailable,
      success: input.success,
      errorCode: input.errorCode ?? null,
      routingMode: input.routingMode,
      fallbackFrom: input.fallbackFrom ?? null,
    }

    this.db.prepare(`
      INSERT INTO model_hub_usage_log
      (id, provider, model, project_id, session_id, timestamp, input_tokens, output_tokens,
       cached_tokens, reasoning_tokens, duration_ms, cost_usd, cost_inr, is_estimated,
       is_local, usage_available, success, error_code, routing_mode, fallback_from)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.id,
      entry.provider,
      entry.model,
      entry.projectId,
      entry.sessionId,
      entry.timestamp,
      entry.inputTokens,
      entry.outputTokens,
      entry.cachedTokens,
      entry.reasoningTokens,
      entry.durationMs,
      entry.costUsd,
      entry.costInr,
      entry.isEstimated ? 1 : 0,
      entry.isLocal ? 1 : 0,
      entry.usageAvailable ? 1 : 0,
      entry.success ? 1 : 0,
      entry.errorCode,
      entry.routingMode,
      entry.fallbackFrom,
    )
    return entry
  }

  getBudgetStatus(now = Date.now()): BudgetStatusDto {
    const budgets = this.getBudgets()
    const dayRow = this.db.prepare(
      'SELECT COALESCE(SUM(cost_inr), 0) AS total FROM model_hub_usage_log WHERE timestamp >= ? AND is_local = 0',
    ).get(startOfUtcDay(now)) as { total: number }
    const monthRow = this.db.prepare(
      'SELECT COALESCE(SUM(cost_inr), 0) AS total FROM model_hub_usage_log WHERE timestamp >= ? AND is_local = 0',
    ).get(startOfUtcMonth(now)) as { total: number }

    const dailySpentInr = dayRow.total
    const monthlySpentInr = monthRow.total
    const dailyPct = budgets.dailyLimitInr !== null && budgets.dailyLimitInr > 0
      ? (dailySpentInr / budgets.dailyLimitInr) * 100
      : null
    const monthlyPct = budgets.monthlyLimitInr !== null && budgets.monthlyLimitInr > 0
      ? (monthlySpentInr / budgets.monthlyLimitInr) * 100
      : null
    const maxPct = Math.max(dailyPct ?? 0, monthlyPct ?? 0)
    const level: BudgetStatusDto['level'] = maxPct >= budgets.hardThresholdPct
      ? 'limit'
      : maxPct >= budgets.warnThresholdPct
        ? 'warn'
        : 'ok'

    return {
      dailySpentInr,
      monthlySpentInr,
      dailyPct,
      monthlyPct,
      level,
      actionAtLimit: budgets.actionAtLimit,
    }
  }

  getUsageSummary(limit = 50): UsageSummaryDto {
    const now = Date.now()
    const budgets = this.getBudgets()
    const status = this.getBudgetStatus(now)
    const totals = this.db.prepare(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END), 0) AS failed,
        COALESCE(SUM(CASE WHEN is_local = 1 THEN 1 ELSE 0 END), 0) AS local_cnt,
        COALESCE(SUM(CASE WHEN usage_available = 0 THEN 1 ELSE 0 END), 0) AS missing_cnt,
        COALESCE(SUM(COALESCE(input_tokens, 0)), 0) AS in_tok,
        COALESCE(SUM(COALESCE(output_tokens, 0)), 0) AS out_tok
      FROM model_hub_usage_log
    `).get() as Record<string, number>

    const mapBreakdown = (sql: string): UsageBreakdownRowDto[] => {
      const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>
      return rows.map(row => ({
        key: String(row['grp']),
        requests: Number(row['requests']),
        inputTokens: Number(row['input_tokens']),
        outputTokens: Number(row['output_tokens']),
        costInr: Number(row['cost_inr']),
        isLocal: Number(row['is_local']) !== 0,
        missingUsageCount: Number(row['missing_cnt']),
      }))
    }

    const byProvider = mapBreakdown(`
      SELECT provider AS grp, COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(input_tokens, 0)), 0) AS input_tokens,
        COALESCE(SUM(COALESCE(output_tokens, 0)), 0) AS output_tokens,
        COALESCE(SUM(COALESCE(cost_inr, 0)), 0) AS cost_inr,
        MAX(is_local) AS is_local,
        COALESCE(SUM(CASE WHEN usage_available = 0 THEN 1 ELSE 0 END), 0) AS missing_cnt
      FROM model_hub_usage_log GROUP BY provider ORDER BY cost_inr DESC, requests DESC
    `)
    const byModel = mapBreakdown(`
      SELECT provider || '/' || model AS grp, COUNT(*) AS requests,
        COALESCE(SUM(COALESCE(input_tokens, 0)), 0) AS input_tokens,
        COALESCE(SUM(COALESCE(output_tokens, 0)), 0) AS output_tokens,
        COALESCE(SUM(COALESCE(cost_inr, 0)), 0) AS cost_inr,
        MAX(is_local) AS is_local,
        COALESCE(SUM(CASE WHEN usage_available = 0 THEN 1 ELSE 0 END), 0) AS missing_cnt
      FROM model_hub_usage_log GROUP BY provider, model ORDER BY cost_inr DESC, requests DESC
    `)

    const recentRows = this.db.prepare(
      'SELECT * FROM model_hub_usage_log ORDER BY timestamp DESC LIMIT ?',
    ).all(limit) as Array<Record<string, unknown>>
    const recent: ModelUsageEntryDto[] = recentRows.map(row => ({
      id: String(row['id']),
      provider: String(row['provider']),
      model: String(row['model']),
      projectId: typeof row['project_id'] === 'string' ? row['project_id'] : null,
      sessionId: typeof row['session_id'] === 'string' ? row['session_id'] : null,
      timestamp: Number(row['timestamp']),
      inputTokens: typeof row['input_tokens'] === 'number' ? row['input_tokens'] : null,
      outputTokens: typeof row['output_tokens'] === 'number' ? row['output_tokens'] : null,
      cachedTokens: typeof row['cached_tokens'] === 'number' ? row['cached_tokens'] : null,
      reasoningTokens: typeof row['reasoning_tokens'] === 'number' ? row['reasoning_tokens'] : null,
      durationMs: Number(row['duration_ms']),
      costUsd: typeof row['cost_usd'] === 'number' ? row['cost_usd'] : null,
      costInr: typeof row['cost_inr'] === 'number' ? row['cost_inr'] : null,
      isEstimated: Number(row['is_estimated']) !== 0,
      isLocal: Number(row['is_local']) !== 0,
      usageAvailable: Number(row['usage_available']) !== 0,
      success: Number(row['success']) !== 0,
      errorCode: typeof row['error_code'] === 'string' ? row['error_code'] : null,
      routingMode: row['routing_mode'] as ModelRoutingMode,
      fallbackFrom: typeof row['fallback_from'] === 'string' ? row['fallback_from'] : null,
    }))

    return {
      usdToInrRate: budgets.usdToInrRate,
      fxSource: budgets.fxSource,
      totalRequests: totals['total'] ?? 0,
      failedRequests: totals['failed'] ?? 0,
      localRequests: totals['local_cnt'] ?? 0,
      missingUsageRequests: totals['missing_cnt'] ?? 0,
      dailyInr: status.dailySpentInr,
      monthlyInr: status.monthlySpentInr,
      totalInputTokens: totals['in_tok'] ?? 0,
      totalOutputTokens: totals['out_tok'] ?? 0,
      byProvider,
      byModel,
      recent,
    }
  }
}

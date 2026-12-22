/**
 * Persistent WAL-mode SQLite ledger for FORGE usage events and budget alerts.
 * Stored separately from upstream session logs (`$DSH_HOME/forge-usage/usage.sqlite`).
 * Enforces retry deduplication via `UNIQUE(request_key)`.
 * @module @deepseek-ai/dsh-forge-usage
 */

import { randomUUID } from 'node:crypto'
import { constants, closeSync, mkdirSync, openSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite'
import { ForgeUsageError } from './error.ts'
import { roundCurrency } from './pricing.ts'
import type {
  BillingModelKind,
  BudgetAlertRecord,
  BudgetAlertThreshold,
  BudgetScope,
  CostOrigin,
  PricingUnit,
  UsageBreakdownBucket,
  UsageLogRecord,
  UsageQueryFilter,
  UsageSummaryResult,
} from './types.ts'

/** SQLite `PRAGMA application_id` identifying FORGE usage ledger (`"FUSG"`). */
export const FORGE_USAGE_APPLICATION_ID = 0x46555347
export const FORGE_USAGE_SCHEMA_VERSION = 1

type SqlRow = Record<string, SQLOutputValue>

function strCol(row: SqlRow, key: string): string {
  const v = row[key]
  return typeof v === 'string' ? v : String(v ?? '')
}

function optStrCol(row: SqlRow, key: string): string | null {
  const v = row[key]
  if (v === null || v === undefined) return null
  return typeof v === 'string' ? v : String(v)
}

function numCol(row: SqlRow, key: string): number {
  const v = row[key]
  if (typeof v === 'number') return v
  if (typeof v === 'bigint') return Number(v)
  return Number(v ?? 0)
}

function optNumCol(row: SqlRow, key: string): number | null {
  const v = row[key]
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return v
  if (typeof v === 'bigint') return Number(v)
  return Number(v)
}

function ensureOwnerOnlyDbFile(dbPath: string): void {
  if (dbPath === ':memory:' || dbPath.startsWith('file:')) return
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 })
  try {
    const fd = openSync(dbPath, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR, 0o600)
    closeSync(fd)
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
      return
    }
    throw error
  }
}

function applyUsageMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL,
      description TEXT NOT NULL
    );
  `)
  const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations;').get()
  const current = row ? numCol(row, 'v') : 0
  if (current >= 1) return

  db.exec('BEGIN IMMEDIATE;')
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS usage_events (
        id TEXT PRIMARY KEY,
        request_key TEXT NOT NULL UNIQUE,
        attempt INTEGER NOT NULL DEFAULT 1,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        task_id TEXT,
        session_id TEXT,
        project_id TEXT,
        task_class TEXT,
        prompt_tokens INTEGER,
        completion_tokens INTEGER,
        cache_read_tokens INTEGER,
        cache_write_tokens INTEGER,
        reasoning_tokens INTEGER,
        total_tokens INTEGER,
        usage_missing INTEGER NOT NULL DEFAULT 0,
        cost_origin TEXT NOT NULL CHECK (cost_origin IN ('measured', 'estimated', 'missing_pricing', 'local_zero')),
        billing_kind TEXT NOT NULL CHECK (billing_kind IN ('api_metered', 'local_free', 'consumer_subscription_unverified')),
        cost_currency TEXT,
        cost_amount REAL,
        cost_inr REAL,
        fx_rate_to_inr REAL,
        pricing_unit TEXT,
        succeeded INTEGER NOT NULL DEFAULT 1,
        warning_note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_usage_created_at ON usage_events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_usage_provider_model ON usage_events(provider, model);
      CREATE INDEX IF NOT EXISTS idx_usage_project ON usage_events(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_usage_session ON usage_events(session_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_usage_task ON usage_events(task_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS budget_alerts (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL CHECK (scope IN ('daily', 'task', 'project')),
        scope_key TEXT NOT NULL,
        threshold TEXT NOT NULL CHECK (threshold IN ('warning_80', 'limit_100')),
        spent_inr REAL NOT NULL,
        limit_inr REAL NOT NULL,
        ratio REAL NOT NULL,
        message TEXT NOT NULL,
        triggered_at INTEGER NOT NULL,
        UNIQUE(scope, scope_key, threshold)
      );

      CREATE INDEX IF NOT EXISTS idx_budget_alerts_time ON budget_alerts(triggered_at DESC);
    `)
    db.prepare('INSERT INTO schema_migrations (version, applied_at, description) VALUES (?, ?, ?);').run(
      1,
      Date.now(),
      'Initialize usage_events and budget_alerts',
    )
    db.exec('COMMIT;')
  } catch (error: unknown) {
    db.exec('ROLLBACK;')
    throw error
  }
}

function mapUsageRow(row: SqlRow): UsageLogRecord {
  return {
    id: strCol(row, 'id'),
    requestKey: strCol(row, 'request_key'),
    attempt: numCol(row, 'attempt'),
    provider: strCol(row, 'provider'),
    model: strCol(row, 'model'),
    taskId: optStrCol(row, 'task_id'),
    sessionId: optStrCol(row, 'session_id'),
    projectId: optStrCol(row, 'project_id'),
    taskClass: optStrCol(row, 'task_class'),
    promptTokens: optNumCol(row, 'prompt_tokens'),
    completionTokens: optNumCol(row, 'completion_tokens'),
    cacheReadTokens: optNumCol(row, 'cache_read_tokens'),
    cacheWriteTokens: optNumCol(row, 'cache_write_tokens'),
    reasoningTokens: optNumCol(row, 'reasoning_tokens'),
    totalTokens: optNumCol(row, 'total_tokens'),
    usageMissing: numCol(row, 'usage_missing') === 1,
    costOrigin: strCol(row, 'cost_origin') as CostOrigin,
    billingKind: strCol(row, 'billing_kind') as BillingModelKind,
    costCurrency: optStrCol(row, 'cost_currency'),
    costAmount: optNumCol(row, 'cost_amount'),
    costInr: optNumCol(row, 'cost_inr'),
    fxRateToInr: optNumCol(row, 'fx_rate_to_inr'),
    pricingUnit: optStrCol(row, 'pricing_unit') as PricingUnit | null,
    succeeded: numCol(row, 'succeeded') === 1,
    warningNote: optStrCol(row, 'warning_note'),
    createdAt: numCol(row, 'created_at'),
    updatedAt: numCol(row, 'updated_at'),
  }
}

function mapAlertRow(row: SqlRow): BudgetAlertRecord {
  return {
    id: strCol(row, 'id'),
    scope: strCol(row, 'scope') as BudgetScope,
    scopeKey: strCol(row, 'scope_key'),
    threshold: strCol(row, 'threshold') as BudgetAlertThreshold,
    spentInr: numCol(row, 'spent_inr'),
    limitInr: numCol(row, 'limit_inr'),
    ratio: numCol(row, 'ratio'),
    message: strCol(row, 'message'),
    triggeredAt: numCol(row, 'triggered_at'),
  }
}

function buildWhereClause(filter?: UsageQueryFilter): { whereSql: string; params: SQLInputValue[] } {
  const conditions: string[] = []
  const params: SQLInputValue[] = []
  if (filter?.provider) {
    conditions.push('LOWER(provider) = LOWER(?)')
    params.push(filter.provider.trim())
  }
  if (filter?.model) {
    conditions.push('model = ?')
    params.push(filter.model.trim())
  }
  if (filter?.taskId) {
    conditions.push('task_id = ?')
    params.push(filter.taskId.trim())
  }
  if (filter?.sessionId) {
    conditions.push('session_id = ?')
    params.push(filter.sessionId.trim())
  }
  if (filter?.projectId) {
    conditions.push('project_id = ?')
    params.push(filter.projectId.trim())
  }
  if (filter?.costOrigin) {
    conditions.push('cost_origin = ?')
    params.push(filter.costOrigin)
  }
  if (typeof filter?.sinceMs === 'number' && Number.isFinite(filter.sinceMs)) {
    conditions.push('created_at >= ?')
    params.push(Math.trunc(filter.sinceMs))
  }
  if (typeof filter?.untilMs === 'number' && Number.isFinite(filter.untilMs)) {
    conditions.push('created_at <= ?')
    params.push(Math.trunc(filter.untilMs))
  }
  return {
    whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
  }
}

interface MutableBucket {
  key: string
  requests: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  measuredInr: number
  estimatedInr: number
  missingUsageCount: number
  missingPricingCount: number
}

function addToBucket(map: Map<string, MutableBucket>, key: string, row: UsageLogRecord): void {
  let bucket = map.get(key)
  if (!bucket) {
    bucket = {
      key,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      measuredInr: 0,
      estimatedInr: 0,
      missingUsageCount: 0,
      missingPricingCount: 0,
    }
    map.set(key, bucket)
  }
  bucket.requests += 1
  bucket.promptTokens += row.promptTokens ?? 0
  bucket.completionTokens += row.completionTokens ?? 0
  bucket.totalTokens += row.totalTokens ?? ((row.promptTokens ?? 0) + (row.completionTokens ?? 0))
  if (row.costOrigin === 'measured' && row.costInr !== null) {
    bucket.measuredInr += row.costInr
  } else if (row.costOrigin === 'estimated' && row.costInr !== null) {
    bucket.estimatedInr += row.costInr
  }
  if (row.usageMissing) bucket.missingUsageCount += 1
  if (row.costOrigin === 'missing_pricing') bucket.missingPricingCount += 1
}

function finalizeBuckets(map: Map<string, MutableBucket>): UsageBreakdownBucket[] {
  return Array.from(map.values())
    .map(b => ({
      key: b.key,
      requests: b.requests,
      promptTokens: b.promptTokens,
      completionTokens: b.completionTokens,
      totalTokens: b.totalTokens,
      measuredInr: roundCurrency(b.measuredInr, 4),
      estimatedInr: roundCurrency(b.estimatedInr, 4),
      totalInr: roundCurrency(b.measuredInr + b.estimatedInr, 4),
      missingUsageCount: b.missingUsageCount,
      missingPricingCount: b.missingPricingCount,
    }))
    .sort((a, b) => b.totalInr - a.totalInr || b.requests - a.requests || a.key.localeCompare(b.key))
}

export interface UpsertUsageRowInput {
  requestKey: string
  attempt: number
  provider: string
  model: string
  taskId: string | null
  sessionId: string | null
  projectId: string | null
  taskClass: string | null
  promptTokens: number | null
  completionTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  reasoningTokens: number | null
  totalTokens: number | null
  usageMissing: boolean
  costOrigin: CostOrigin
  billingKind: BillingModelKind
  costCurrency: string | null
  costAmount: number | null
  costInr: number | null
  fxRateToInr: number | null
  pricingUnit: PricingUnit | null
  succeeded: boolean
  warningNote: string | null
  timestamp: number
}

/** SQLite-backed usage ledger with idempotent retry deduplication. */
export class UsageLedgerStore {
  readonly db: DatabaseSync
  private closed = false

  constructor(readonly dbPath: string) {
    const isMemory = dbPath === ':memory:' || dbPath.startsWith('file:')
    if (!isMemory) {
      ensureOwnerOnlyDbFile(dbPath)
      void statSync(dbPath)
    }
    this.db = new DatabaseSync(dbPath, { timeout: 5000 })
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    if (!isMemory) {
      this.db.exec('PRAGMA journal_mode = wal;')
    }
    this.db.exec('PRAGMA synchronous = NORMAL;')
    this.db.exec(`PRAGMA application_id = ${FORGE_USAGE_APPLICATION_ID};`)
    applyUsageMigrations(this.db)
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new ForgeUsageError('STORE_CLOSED', 'Usage ledger store is closed')
    }
  }

  /**
   * Insert or update a logical request keyed by `requestKey`.
   * On retry (`existing` found), updates in place ONLY when the incoming attempt is >= existing
   * (or when the previous record failed / lacked usage and the retry succeeded/provided usage),
   * preventing double-counting across retries.
   */
  upsertUsage(input: UpsertUsageRowInput): { record: UsageLogRecord; deduplicated: boolean } {
    this.assertOpen()
    this.db.exec('BEGIN IMMEDIATE;')
    try {
      const existingRow = this.db
        .prepare('SELECT * FROM usage_events WHERE request_key = ?;')
        .get(input.requestKey)

      if (existingRow) {
        const existing = mapUsageRow(existingRow)
        const shouldReplace =
          input.attempt > existing.attempt
          || (input.succeeded && !existing.succeeded)
          || (!input.usageMissing && existing.usageMissing)
          || (input.costOrigin === 'measured' && existing.costOrigin !== 'measured')

        if (!shouldReplace) {
          this.db.exec('COMMIT;')
          return { record: existing, deduplicated: true }
        }

        this.db.prepare(
          `UPDATE usage_events SET
             attempt = ?, provider = ?, model = ?, task_id = ?, session_id = ?, project_id = ?,
             task_class = ?, prompt_tokens = ?, completion_tokens = ?, cache_read_tokens = ?,
             cache_write_tokens = ?, reasoning_tokens = ?, total_tokens = ?, usage_missing = ?,
             cost_origin = ?, billing_kind = ?, cost_currency = ?, cost_amount = ?, cost_inr = ?,
             fx_rate_to_inr = ?, pricing_unit = ?, succeeded = ?, warning_note = ?, updated_at = ?
           WHERE request_key = ?;`,
        ).run(
          Math.max(existing.attempt, input.attempt),
          input.provider,
          input.model,
          input.taskId,
          input.sessionId,
          input.projectId,
          input.taskClass,
          input.promptTokens,
          input.completionTokens,
          input.cacheReadTokens,
          input.cacheWriteTokens,
          input.reasoningTokens,
          input.totalTokens,
          input.usageMissing ? 1 : 0,
          input.costOrigin,
          input.billingKind,
          input.costCurrency,
          input.costAmount,
          input.costInr,
          input.fxRateToInr,
          input.pricingUnit,
          input.succeeded ? 1 : 0,
          input.warningNote,
          input.timestamp,
          input.requestKey,
        )
        const updatedRow = this.db.prepare('SELECT * FROM usage_events WHERE request_key = ?;').get(input.requestKey)
        this.db.exec('COMMIT;')
        if (!updatedRow) {
          throw new ForgeUsageError('WRITE_FAILED', 'Updated usage record missing')
        }
        return { record: mapUsageRow(updatedRow), deduplicated: true }
      }

      const id = `use:${randomUUID()}`
      this.db.prepare(
        `INSERT INTO usage_events (
           id, request_key, attempt, provider, model, task_id, session_id, project_id, task_class,
           prompt_tokens, completion_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens,
           total_tokens, usage_missing, cost_origin, billing_kind, cost_currency, cost_amount,
           cost_inr, fx_rate_to_inr, pricing_unit, succeeded, warning_note, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      ).run(
        id,
        input.requestKey,
        input.attempt,
        input.provider,
        input.model,
        input.taskId,
        input.sessionId,
        input.projectId,
        input.taskClass,
        input.promptTokens,
        input.completionTokens,
        input.cacheReadTokens,
        input.cacheWriteTokens,
        input.reasoningTokens,
        input.totalTokens,
        input.usageMissing ? 1 : 0,
        input.costOrigin,
        input.billingKind,
        input.costCurrency,
        input.costAmount,
        input.costInr,
        input.fxRateToInr,
        input.pricingUnit,
        input.succeeded ? 1 : 0,
        input.warningNote,
        input.timestamp,
        input.timestamp,
      )
      const inserted = this.db.prepare('SELECT * FROM usage_events WHERE id = ?;').get(id)
      this.db.exec('COMMIT;')
      if (!inserted) {
        throw new ForgeUsageError('WRITE_FAILED', 'Inserted usage record missing')
      }
      return { record: mapUsageRow(inserted), deduplicated: false }
    } catch (error: unknown) {
      try { this.db.exec('ROLLBACK;') } catch {}
      if (error instanceof ForgeUsageError) throw error
      throw new ForgeUsageError('WRITE_FAILED', 'Failed to persist usage record', { cause: error })
    }
  }

  /** Retrieve usage log records matching `filter` (`usage_log` operation). */
  queryUsageLog(filter?: UsageQueryFilter): UsageLogRecord[] {
    this.assertOpen()
    const { whereSql, params } = buildWhereClause(filter)
    const limit = Math.max(1, Math.min(500, Math.trunc(filter?.limit ?? 100)))
    const offset = Math.max(0, Math.trunc(filter?.offset ?? 0))
    const rows = this.db
      .prepare(`SELECT * FROM usage_events ${whereSql} ORDER BY created_at DESC, id ASC LIMIT ? OFFSET ?;`)
      .all(...params, limit, offset)
    return rows.map(mapUsageRow)
  }

  /** Aggregate spending in INR for a given filter window. */
  sumSpendInr(filter?: UsageQueryFilter): number {
    this.assertOpen()
    const { whereSql, params } = buildWhereClause(filter)
    const row = this.db
      .prepare(`SELECT COALESCE(SUM(cost_inr), 0) AS total_inr FROM usage_events ${whereSql};`)
      .get(...params)
    return roundCurrency(row ? numCol(row, 'total_inr') : 0, 6)
  }

  /** Record a budget alert once per `(scope, scopeKey, threshold)`. Returns null if already emitted. */
  recordAlertOnce(alert: Omit<BudgetAlertRecord, 'id'>): BudgetAlertRecord | null {
    this.assertOpen()
    const existing = this.db
      .prepare('SELECT * FROM budget_alerts WHERE scope = ? AND scope_key = ? AND threshold = ?;')
      .get(alert.scope, alert.scopeKey, alert.threshold)
    if (existing) return null

    const id = `alt:${randomUUID()}`
    this.db.prepare(
      `INSERT INTO budget_alerts (
         id, scope, scope_key, threshold, spent_inr, limit_inr, ratio, message, triggered_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    ).run(
      id,
      alert.scope,
      alert.scopeKey,
      alert.threshold,
      roundCurrency(alert.spentInr, 4),
      roundCurrency(alert.limitInr, 4),
      roundCurrency(alert.ratio, 4),
      alert.message,
      alert.triggeredAt,
    )
    return { id, ...alert }
  }

  listAlerts(limit: number = 50): BudgetAlertRecord[] {
    this.assertOpen()
    const rows = this.db
      .prepare('SELECT * FROM budget_alerts ORDER BY triggered_at DESC, id ASC LIMIT ?;')
      .all(Math.max(1, Math.min(200, Math.trunc(limit))))
    return rows.map(mapAlertRow)
  }

  /** Compute full usage and cost summary (`usage_summary` operation). */
  computeUsageSummary(filter?: UsageQueryFilter): UsageSummaryResult {
    this.assertOpen()
    const { whereSql, params } = buildWhereClause(filter)
    const rows = this.db
      .prepare(`SELECT * FROM usage_events ${whereSql} ORDER BY created_at DESC;`)
      .all(...params)
      .map(mapUsageRow)

    let promptTokens = 0
    let completionTokens = 0
    let cacheReadTokens = 0
    let cacheWriteTokens = 0
    let reasoningTokens = 0
    let totalTokens = 0
    let missingUsageRequests = 0
    let measuredRequests = 0
    let estimatedRequests = 0
    let missingPricingRequests = 0
    let localZeroRequests = 0
    let measuredCostInr = 0
    let estimatedCostInr = 0

    const byProviderModel = new Map<string, MutableBucket>()
    const byProject = new Map<string, MutableBucket>()
    const bySession = new Map<string, MutableBucket>()
    const byTask = new Map<string, MutableBucket>()

    for (const row of rows) {
      promptTokens += row.promptTokens ?? 0
      completionTokens += row.completionTokens ?? 0
      cacheReadTokens += row.cacheReadTokens ?? 0
      cacheWriteTokens += row.cacheWriteTokens ?? 0
      reasoningTokens += row.reasoningTokens ?? 0
      totalTokens += row.totalTokens ?? ((row.promptTokens ?? 0) + (row.completionTokens ?? 0))
      if (row.usageMissing) missingUsageRequests += 1

      if (row.costOrigin === 'measured') {
        measuredRequests += 1
        measuredCostInr += row.costInr ?? 0
      } else if (row.costOrigin === 'estimated') {
        estimatedRequests += 1
        estimatedCostInr += row.costInr ?? 0
      } else if (row.costOrigin === 'local_zero') {
        localZeroRequests += 1
      } else {
        missingPricingRequests += 1
      }

      addToBucket(byProviderModel, `${row.provider}/${row.model}`, row)
      addToBucket(byProject, row.projectId ?? 'unscoped', row)
      addToBucket(bySession, row.sessionId ?? 'unscoped', row)
      addToBucket(byTask, row.taskId ?? 'unscoped', row)
    }

    return {
      totalRequests: rows.length,
      promptTokens,
      completionTokens,
      cacheReadTokens,
      cacheWriteTokens,
      reasoningTokens,
      totalTokens,
      missingUsageRequests,
      measuredRequests,
      estimatedRequests,
      missingPricingRequests,
      localZeroRequests,
      measuredCostInr: roundCurrency(measuredCostInr, 4),
      estimatedCostInr: roundCurrency(estimatedCostInr, 4),
      totalCostInr: roundCurrency(measuredCostInr + estimatedCostInr, 4),
      byProviderModel: finalizeBuckets(byProviderModel),
      byProject: finalizeBuckets(byProject),
      bySession: finalizeBuckets(bySession),
      byTask: finalizeBuckets(byTask),
      alerts: this.listAlerts(50),
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.db.close()
  }
}

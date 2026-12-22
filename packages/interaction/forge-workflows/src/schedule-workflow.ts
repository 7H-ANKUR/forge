/**
 * Native `/schedule` persistent job infrastructure backed by WAL-mode SQLite.
 * Provides durable job storage, restart recovery, cancellation, retry policies
 * with exponential backoff, execution permissions, and notification events.
 * @module @deepseek-ai/dsh-forge-workflows
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ForgeWorkflowError } from './error.ts'

export type ScheduledJobStatus = 'scheduled' | 'running' | 'completed' | 'failed' | 'cancelled'
export type ScheduledJobPermission = 'read-only' | 'workspace-write' | 'privileged'

export interface ScheduledJobRecord {
  readonly id: string
  readonly name: string
  readonly payload: string
  readonly intervalMs: number | null
  readonly nextRunAt: number
  readonly status: ScheduledJobStatus
  readonly permission: ScheduledJobPermission
  readonly approved: boolean
  readonly attempts: number
  readonly maxRetries: number
  readonly lastError: string | null
  readonly lastRunAt: number | null
  readonly createdAt: number
  readonly updatedAt: number
}

export interface CreateScheduledJobInput {
  readonly name: string
  readonly payload: string
  readonly runAtMs?: number
  readonly intervalMs?: number | null
  readonly permission?: ScheduledJobPermission
  readonly approved?: boolean
  readonly maxRetries?: number
}

export interface ScheduleNotification {
  readonly jobId: string
  readonly name: string
  readonly status: ScheduledJobStatus
  readonly message: string
  readonly timestamp: number
}

export type ScheduledJobExecutor = (job: ScheduledJobRecord) => Promise<void> | void

/** WAL-mode SQLite store + recovery engine for durable `/schedule` jobs. */
export class PersistentScheduleEngine {
  private readonly db: DatabaseSync
  private closed = false
  private readonly notifications = new Set<(note: ScheduleNotification) => void>()

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS forge_scheduled_jobs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        payload TEXT NOT NULL,
        interval_ms INTEGER,
        next_run_at INTEGER NOT NULL,
        status TEXT NOT NULL,
        permission TEXT NOT NULL,
        approved INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 2,
        last_error TEXT,
        last_run_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_forge_sched_due
        ON forge_scheduled_jobs(status, next_run_at);
    `)
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new ForgeWorkflowError('STORE_CLOSED', 'PersistentScheduleEngine is closed.')
    }
  }

  /** Subscribe to job lifecycle notifications. */
  onNotification(listener: (note: ScheduleNotification) => void): () => void {
    this.notifications.add(listener)
    return () => { this.notifications.delete(listener) }
  }

  private emitNote(jobId: string, name: string, status: ScheduledJobStatus, message: string): void {
    const note: ScheduleNotification = { jobId, name, status, message, timestamp: Date.now() }
    for (const listener of this.notifications) {
      try { listener(note) } catch { /* Notification listeners must not corrupt scheduling state. */ }
    }
  }

  private mapRow(row: Record<string, unknown>): ScheduledJobRecord {
    return {
      id: String(row.id),
      name: String(row.name),
      payload: String(row.payload),
      intervalMs: row.interval_ms === null || row.interval_ms === undefined ? null : Number(row.interval_ms),
      nextRunAt: Number(row.next_run_at),
      status: String(row.status) as ScheduledJobStatus,
      permission: String(row.permission) as ScheduledJobPermission,
      approved: Number(row.approved) === 1,
      attempts: Number(row.attempts),
      maxRetries: Number(row.max_retries),
      lastError: typeof row.last_error === 'string' ? row.last_error : null,
      lastRunAt: row.last_run_at === null || row.last_run_at === undefined ? null : Number(row.last_run_at),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }
  }

  /** Persist a new durable scheduled job. Privileged jobs require `approved: true` before execution. */
  createJob(input: CreateScheduledJobInput, nowMs: number = Date.now()): ScheduledJobRecord {
    this.assertOpen()
    if (!input.name.trim()) {
      throw new ForgeWorkflowError('INVALID_INPUT', 'Scheduled job name must be non-empty.')
    }
    if (input.intervalMs !== undefined && input.intervalMs !== null && input.intervalMs < 1000) {
      throw new ForgeWorkflowError('INVALID_INPUT', 'Recurring intervalMs must be at least 1000ms.')
    }
    const id = `sched-${randomUUID()}`
    const nextRunAt = Math.trunc(input.runAtMs ?? nowMs)
    const permission = input.permission ?? 'read-only'
    const approved = Boolean(input.approved)
    const maxRetries = Math.max(0, Math.trunc(input.maxRetries ?? 2))

    this.db.prepare(`
      INSERT INTO forge_scheduled_jobs
        (id, name, payload, interval_ms, next_run_at, status, permission, approved, attempts, max_retries, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?, 0, ?, ?, ?)
    `).run(id, input.name.trim(), input.payload, input.intervalMs ?? null, nextRunAt, permission, approved ? 1 : 0, maxRetries, nowMs, nowMs)

    const record = this.getJob(id)
    if (!record) throw new ForgeWorkflowError('JOB_NOT_FOUND', `Failed to read newly created job "${id}"`)
    this.emitNote(record.id, record.name, 'scheduled', `Scheduled job "${record.name}"`)
    return record
  }

  /** Retrieve a job by id. */
  getJob(jobId: string): ScheduledJobRecord | undefined {
    this.assertOpen()
    const row = this.db.prepare('SELECT * FROM forge_scheduled_jobs WHERE id = ?').get(jobId) as Record<string, unknown> | undefined
    return row ? this.mapRow(row) : undefined
  }

  /** List persisted jobs, optionally filtered by status. */
  listJobs(status?: ScheduledJobStatus): ScheduledJobRecord[] {
    this.assertOpen()
    const rows = status
      ? this.db.prepare('SELECT * FROM forge_scheduled_jobs WHERE status = ? ORDER BY next_run_at ASC').all(status)
      : this.db.prepare('SELECT * FROM forge_scheduled_jobs ORDER BY created_at DESC').all()
    return (rows as Record<string, unknown>[]).map(r => this.mapRow(r))
  }

  /** Cancel a scheduled or running job durably. */
  cancelJob(jobId: string, nowMs: number = Date.now()): ScheduledJobRecord {
    this.assertOpen()
    const existing = this.getJob(jobId)
    if (!existing) {
      throw new ForgeWorkflowError('JOB_NOT_FOUND', `Scheduled job "${jobId}" not found.`)
    }
    this.db.prepare(`
      UPDATE forge_scheduled_jobs SET status = 'cancelled', updated_at = ? WHERE id = ?
    `).run(nowMs, jobId)
    this.emitNote(existing.id, existing.name, 'cancelled', `Cancelled job "${existing.name}"`)
    return this.getJob(jobId) ?? existing
  }

  /**
   * Recover jobs left in `running` state after a process restart/crash,
   * moving them back to `scheduled` so they can safely retry.
   */
  recoverAfterRestart(nowMs: number = Date.now()): number {
    this.assertOpen()
    const res = this.db.prepare(`
      UPDATE forge_scheduled_jobs
      SET status = 'scheduled', next_run_at = ?, updated_at = ?
      WHERE status = 'running'
    `).run(nowMs, nowMs)
    return Number(res.changes)
  }

  /**
   * Execute all due jobs (`next_run_at <= nowMs`), enforcing permissions,
   * applying exponential backoff retries on failure, and rescheduling recurring jobs.
   */
  async runDueJobs(executor: ScheduledJobExecutor, nowMs: number = Date.now()): Promise<ScheduledJobRecord[]> {
    this.assertOpen()
    const dueRows = this.db.prepare(`
      SELECT * FROM forge_scheduled_jobs
      WHERE status = 'scheduled' AND next_run_at <= ?
      ORDER BY next_run_at ASC
    `).all(nowMs) as Record<string, unknown>[]

    const updated: ScheduledJobRecord[] = []
    for (const row of dueRows) {
      const job = this.mapRow(row)
      if ((job.permission === 'privileged' || job.permission === 'workspace-write') && !job.approved) {
        const err = `Permission denied: "${job.permission}" job "${job.name}" requires explicit user approval.`
        this.db.prepare(`
          UPDATE forge_scheduled_jobs SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?
        `).run(err, nowMs, job.id)
        this.emitNote(job.id, job.name, 'failed', err)
        const failed = this.getJob(job.id)
        if (failed) updated.push(failed)
        continue
      }

      const nextAttempts = job.attempts + 1
      this.db.prepare(`
        UPDATE forge_scheduled_jobs SET status = 'running', attempts = ?, last_run_at = ?, updated_at = ? WHERE id = ?
      `).run(nextAttempts, nowMs, nowMs, job.id)

      try {
        await executor({ ...job, status: 'running', attempts: nextAttempts })
        if (job.intervalMs !== null && job.intervalMs > 0) {
          this.db.prepare(`
            UPDATE forge_scheduled_jobs
            SET status = 'scheduled', next_run_at = ?, last_error = NULL, attempts = 0, updated_at = ?
            WHERE id = ? AND status != 'cancelled'
          `).run(nowMs + job.intervalMs, nowMs, job.id)
          this.emitNote(job.id, job.name, 'scheduled', `Completed run of "${job.name}"; next run rescheduled.`)
        } else {
          this.db.prepare(`
            UPDATE forge_scheduled_jobs SET status = 'completed', last_error = NULL, updated_at = ?
            WHERE id = ? AND status != 'cancelled'
          `).run(nowMs, job.id)
          this.emitNote(job.id, job.name, 'completed', `Completed job "${job.name}"`)
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        if (nextAttempts <= job.maxRetries) {
          const backoffMs = Math.min(60_000, 1000 * (2 ** (nextAttempts - 1)))
          this.db.prepare(`
            UPDATE forge_scheduled_jobs
            SET status = 'scheduled', next_run_at = ?, last_error = ?, updated_at = ?
            WHERE id = ? AND status != 'cancelled'
          `).run(nowMs + backoffMs, msg, nowMs, job.id)
          this.emitNote(job.id, job.name, 'scheduled', `Job "${job.name}" failed (attempt ${nextAttempts}); retry scheduled.`)
        } else {
          this.db.prepare(`
            UPDATE forge_scheduled_jobs SET status = 'failed', last_error = ?, updated_at = ?
            WHERE id = ? AND status != 'cancelled'
          `).run(msg, nowMs, job.id)
          this.emitNote(job.id, job.name, 'failed', `Job "${job.name}" exhausted retries: ${msg}`)
        }
      }
      const after = this.getJob(job.id)
      if (after) updated.push(after)
    }
    return updated
  }

  /** Close SQLite database cleanly. */
  close(): void {
    if (this.closed) return
    this.closed = true
    this.notifications.clear()
    this.db.close()
  }
}

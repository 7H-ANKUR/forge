import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PersistentScheduleEngine, type ScheduleNotification } from '../src/index.ts'

const tempDirs: string[] = []

function makeDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'forge-sched-'))
  tempDirs.push(dir)
  return join(dir, 'schedules.sqlite')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('Phase 7.3 — /schedule persistent engine', () => {
  it('persists jobs across restarts, enforces permissions, retries with backoff, and cancels durably', async () => {
    const dbPath = makeDbPath()
    const notes: ScheduleNotification[] = []

    const e1 = new PersistentScheduleEngine(dbPath)
    e1.onNotification((n) => { notes.push(n) })

    const readJob = e1.createJob({ name: 'index-check', payload: 'status', runAtMs: 1000, maxRetries: 2 }, 1000)
    const privJob = e1.createJob({ name: 'danger-job', payload: 'rm', runAtMs: 1000, permission: 'privileged', approved: false }, 1000)
    const cancelTarget = e1.createJob({ name: 'cancel-me', payload: 'noop', runAtMs: 5000 }, 1000)
    e1.cancelJob(cancelTarget.id, 1100)
    e1.close()

    // Simulate process restart against the same SQLite database.
    const e2 = new PersistentScheduleEngine(dbPath)
    expect(e2.getJob(cancelTarget.id)?.status).toBe('cancelled')

    // First attempt fails -> retry scheduled with backoff.
    let runs = 0
    await e2.runDueJobs((job) => {
      if (job.id === readJob.id) {
        runs += 1
        if (runs === 1) throw new Error('temporary failure')
      }
    }, 1000)

    expect(e2.getJob(privJob.id)?.status).toBe('failed')
    expect(e2.getJob(privJob.id)?.lastError).toMatch(/approval/i)
    const retrying = e2.getJob(readJob.id)
    expect(retrying?.status).toBe('scheduled')
    expect(retrying?.attempts).toBe(1)
    expect((retrying?.nextRunAt ?? 0) > 1000).toBe(true)

    // After backoff expires, second attempt succeeds.
    await e2.runDueJobs((job) => {
      if (job.id === readJob.id) runs += 1
    }, retrying?.nextRunAt ?? 2000)
    expect(e2.getJob(readJob.id)?.status).toBe('completed')
    expect(runs).toBe(2)
    expect(notes.length).toBeGreaterThan(0)
    e2.close()
  })
})

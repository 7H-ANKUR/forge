import { describe, expect, it } from 'vitest'
import {
  PersistentScheduleEngine,
  registerAutomation,
  runAutomationOnce,
  runBtwWorkflow,
  runPlanWorkflow,
  runSwarmWorkflow,
} from '../src/index.ts'

describe('Phase 7.3 — /plan, /swarm, /btw, and /automation', () => {
  it('runs read-only /plan, bounded parallel /swarm, non-mutating /btw, and approval-checked /automation', async () => {
    const plan = runPlanWorkflow('Add dark mode token audit')
    expect(plan.mode).toBe('read-only-plan')
    expect(plan.steps.length).toBeGreaterThanOrEqual(3)

    const swarm = await runSwarmWorkflow([
      { id: 'w1', role: 'scanner', run: () => Promise.resolve('ok-1') },
      { id: 'w2', role: 'tester', run: () => Promise.resolve('ok-2') },
    ], { maxConcurrency: 2 })
    expect(swarm.completed).toBe(2)
    expect(swarm.failed).toBe(0)

    const btw = await runBtwWorkflow('Which DB engine?', q => `SQLite WAL (re: ${q})`)
    expect(btw.mutatesActiveWorkflow).toBe(false)
    expect(btw.answer).toContain('SQLite WAL')

    const engine = new PersistentScheduleEngine(':memory:')
    try {
      expect(() => registerAutomation(engine, {
        name: 'unapproved-write',
        command: 'edit',
        permission: 'workspace-write',
        approved: false,
      })).toThrow(/approval/i)

      const job = registerAutomation(engine, {
        name: 'approved-check',
        command: 'status',
        permission: 'workspace-write',
        approved: true,
      })
      const blocked = await runAutomationOnce(job, () => 'ran')
      expect(blocked.status).toBe('failed')
      expect(blocked.steps[0]?.status).toBe('denied')

      const ok = await runAutomationOnce(job, payload => `executed:${payload}`, {
        approvalHandler: () => ({ approved: true }),
      })
      expect(ok.status).toBe('completed')
      expect(ok.steps[0]?.output).toBe('executed:status')
    } finally {
      engine.close()
    }
  })
})

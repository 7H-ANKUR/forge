import { describe, expect, it } from 'vitest'
import { executeGoalWorkflow, type WorkflowProgressSnapshot } from '../src/index.ts'

describe('Phase 7.3 — /goal workflow', () => {
  it('plans, retries within limits, enforces approvals, and completes only when criteria pass', async () => {
    let attempts = 0
    const progress: WorkflowProgressSnapshot[] = []
    const report = await executeGoalWorkflow({
      objective: 'Ship payment retry safeguard',
      planSteps: ['Implement retry guard', 'Run tests'],
      tasks: [
        {
          id: 'implement',
          title: 'Implement retry guard',
          maxRetries: 1,
          run: () => {
            attempts += 1
            if (attempts === 1) throw new Error('transient lint failure')
            return 'patched'
          },
        },
        {
          id: 'deploy',
          title: 'Run approval-gated verification step',
          requiresApproval: true,
          approvalReason: 'Confirm verification run',
          run: () => 'verified',
        },
      ],
      acceptanceCriteria: [
        { id: 'tests-pass', description: 'Unit tests pass', verify: () => ({ passed: true, evidence: '12/12 passed' }) },
      ],
      approvalHandler: () => ({ approved: true }),
      onProgress: (snap) => { progress.push(snap) },
    })

    expect(report.status).toBe('completed')
    expect(report.verifiedComplete).toBe(true)
    expect(attempts).toBe(2)
    expect(progress.some(p => p.status === 'awaiting-approval')).toBe(true)
  })

  it('refuses to claim completion when any acceptance criterion fails or approval is denied', async () => {
    const failedVerify = await executeGoalWorkflow({
      objective: 'Close release gate',
      planSteps: [],
      tasks: [{ id: 't1', title: 'Run build', run: () => 'ok' }],
      acceptanceCriteria: [
        { id: 'c1', description: 'Build passes', verify: () => ({ passed: true, evidence: 'exit 0' }) },
        { id: 'c2', description: 'Security audit', verify: () => ({ passed: false, evidence: '1 finding open' }) },
      ],
    })
    expect(failedVerify.verifiedComplete).toBe(false)
    expect(failedVerify.status).toBe('failed')

    const denied = await executeGoalWorkflow({
      objective: 'Sensitive change',
      planSteps: [],
      tasks: [{ id: 's1', title: 'Mutate config', requiresApproval: true, sensitive: true, run: () => 'done' }],
      acceptanceCriteria: [{ id: 'c1', description: 'Done', verify: () => ({ passed: true, evidence: 'ok' }) }],
      // Default fail-closed handler must block sensitive checkpoint.
    })
    expect(denied.verifiedComplete).toBe(false)
    expect(denied.status).toBe('failed')
    expect(denied.taskSnapshot.steps[0]?.status).toBe('denied')
  })

  it('supports AbortSignal cancellation cleanly', async () => {
    const controller = new AbortController()
    controller.abort()
    const cancelled = await executeGoalWorkflow({
      objective: 'Cancelled goal',
      planSteps: [],
      tasks: [{ id: 't1', title: 'Never runs', run: () => 'nope' }],
      acceptanceCriteria: [{ id: 'c1', description: 'ok', verify: () => ({ passed: true, evidence: 'ok' }) }],
      signal: controller.signal,
    })
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.verifiedComplete).toBe(false)
  })
})

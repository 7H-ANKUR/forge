/**
 * Additional native FORGE workflows built strictly on reusable primitives:
 * `/plan`, `/swarm`, `/btw`, and `/automation`.
 * @module @deepseek-ai/dsh-forge-workflows
 */

import { ForgeWorkflowError } from './error.ts'
import { generateGoalPlan } from './goal-workflow.ts'
import {
  BoundedWorkflowRunner,
  type WorkflowApprovalHandler,
  type WorkflowProgressSnapshot,
} from './primitives.ts'
import type { PersistentScheduleEngine, ScheduledJobPermission, ScheduledJobRecord } from './schedule-workflow.ts'

export interface PlanWorkflowResult {
  readonly objective: string
  readonly mode: 'read-only-plan'
  readonly steps: readonly string[]
  readonly risks: readonly string[]
  readonly verificationChecklist: readonly string[]
}

/** `/plan`: produce a bounded read-only implementation plan without mutating workspace state. */
export function runPlanWorkflow(objective: string): PlanWorkflowResult {
  const trimmed = objective.trim()
  if (!trimmed) {
    throw new ForgeWorkflowError('INVALID_INPUT', '/plan requires an objective.')
  }
  return {
    objective: trimmed,
    mode: 'read-only-plan',
    steps: generateGoalPlan(trimmed),
    risks: [
      'Avoid breaking existing runtime contracts or session replay',
      'Require explicit user approval before mutating sensitive files or running privileged actions',
    ],
    verificationChecklist: [
      'Typecheck affected packages',
      'Run focused unit and integration tests',
      'Run lint and diff hygiene checks',
    ],
  }
}

export interface SwarmWorkerTask {
  readonly id: string
  readonly role: string
  readonly run: (signal: AbortSignal) => Promise<string>
}

export interface SwarmWorkerOutcome {
  readonly id: string
  readonly role: string
  readonly status: 'completed' | 'failed' | 'cancelled'
  readonly output?: string
  readonly error?: string
}

export interface SwarmWorkflowResult {
  readonly completed: number
  readonly failed: number
  readonly cancelled: number
  readonly workers: readonly SwarmWorkerOutcome[]
}

/** `/swarm`: bounded parallel fan-out across independent worker tasks with cancellation. */
export async function runSwarmWorkflow(
  tasks: readonly SwarmWorkerTask[],
  options: { maxConcurrency?: number; maxWorkers?: number; signal?: AbortSignal } = {},
): Promise<SwarmWorkflowResult> {
  const maxWorkers = options.maxWorkers ?? 8
  if (tasks.length > maxWorkers) {
    throw new ForgeWorkflowError(
      'STEP_LIMIT_EXCEEDED',
      `/swarm requested ${tasks.length} workers, exceeding bounded limit ${maxWorkers}.`,
    )
  }
  const signal = options.signal ?? new AbortController().signal
  const isAborted = (): boolean => signal.aborted
  const concurrency = Math.max(1, Math.min(options.maxConcurrency ?? 4, tasks.length || 1))
  const results = new Array<SwarmWorkerOutcome>(tasks.length)
  let nextIdx = 0

  const workerLoop = async (): Promise<void> => {
    while (nextIdx < tasks.length) {
      const idx = nextIdx
      nextIdx += 1
      const task = tasks[idx]
      if (!task) continue
      if (isAborted()) {
        results[idx] = { id: task.id, role: task.role, status: 'cancelled', error: 'Swarm cancelled' }
        continue
      }
      try {
        const output = await task.run(signal)
        results[idx] = { id: task.id, role: task.role, status: 'completed', output }
      } catch (error) {
        results[idx] = {
          id: task.id,
          role: task.role,
          status: isAborted() ? 'cancelled' : 'failed',
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => workerLoop()))
  return {
    completed: results.filter(r => r.status === 'completed').length,
    failed: results.filter(r => r.status === 'failed').length,
    cancelled: results.filter(r => r.status === 'cancelled').length,
    workers: results,
  }
}

export interface BtwSideNoteResult {
  readonly question: string
  readonly answer: string
  readonly mutatesActiveWorkflow: false
  readonly recordedAt: number
}

/** `/btw`: lightweight side-question answer that never alters the active task or approval state. */
export async function runBtwWorkflow(
  question: string,
  responder?: (q: string) => Promise<string> | string,
): Promise<BtwSideNoteResult> {
  const trimmed = question.trim()
  if (!trimmed) {
    throw new ForgeWorkflowError('INVALID_INPUT', '/btw requires a question.')
  }
  const answer = responder
    ? await responder(trimmed)
    : `Side note recorded (non-mutating): "${trimmed}". Main workflow state remains unchanged.`
  return {
    question: trimmed,
    answer,
    mutatesActiveWorkflow: false,
    recordedAt: Date.now(),
  }
}

export interface AutomationDefinition {
  readonly name: string
  readonly command: string
  readonly intervalMs?: number | null
  readonly runAtMs?: number
  readonly permission: ScheduledJobPermission
  readonly approved: boolean
  readonly maxRetries?: number
}

/** `/automation`: registers a durable automation backed by `PersistentScheduleEngine`. */
export function registerAutomation(
  engine: PersistentScheduleEngine,
  definition: AutomationDefinition,
  options: { nowMs?: number } = {},
): ScheduledJobRecord {
  if ((definition.permission === 'privileged' || definition.permission === 'workspace-write') && !definition.approved) {
    throw new ForgeWorkflowError(
      'APPROVAL_REQUIRED',
      `Automation "${definition.name}" requests "${definition.permission}" permission and requires explicit approval.`,
    )
  }
  return engine.createJob({
    name: definition.name,
    payload: definition.command,
    permission: definition.permission,
    approved: definition.approved,
    ...(definition.intervalMs !== undefined ? { intervalMs: definition.intervalMs } : {}),
    ...(definition.runAtMs !== undefined ? { runAtMs: definition.runAtMs } : {}),
    ...(definition.maxRetries !== undefined ? { maxRetries: definition.maxRetries } : {}),
  }, options.nowMs)
}

/** Execute a declarative automation payload through the shared bounded workflow runner. */
export function runAutomationOnce(
  job: ScheduledJobRecord,
  action: (payload: string, signal: AbortSignal) => Promise<string | void> | string | void,
  options: { approvalHandler?: WorkflowApprovalHandler; signal?: AbortSignal } = {},
): Promise<WorkflowProgressSnapshot> {
  const runner = new BoundedWorkflowRunner()
  return runner.run('automation', { payload: job.payload }, [{
    id: job.id,
    title: job.name,
    maxRetries: job.maxRetries,
    requiresApproval: job.permission === 'privileged' || job.permission === 'workspace-write',
    approvalReason: `Execute automation "${job.name}" (${job.permission})`,
    sensitive: job.permission === 'privileged',
    run: (ctx, _attempt, signal) => action(ctx.payload, signal),
  }], {
    ...(options.approvalHandler !== undefined ? { approvalHandler: options.approvalHandler } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  })
}

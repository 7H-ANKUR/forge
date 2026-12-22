/**
 * Reusable native workflow primitives for FORGE Phase 7.3.
 * Enforces bounded execution, retry limits, AbortSignal cancellation,
 * explicit approval checkpoints (never bypassed), and visible progress events.
 * @module @deepseek-ai/dsh-forge-workflows
 */

import { randomUUID } from 'node:crypto'
import { ForgeWorkflowError } from './error.ts'

export type WorkflowStatus =
  | 'pending'
  | 'awaiting-approval'
  | 'running'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface WorkflowApprovalRequest {
  readonly workflowId: string
  readonly workflowKind: string
  readonly stepId: string
  readonly reason: string
  readonly sensitive: boolean
}

export interface WorkflowApprovalDecision {
  readonly approved: boolean
  readonly note?: string
}

/** Callback consulted at every approval checkpoint. Never silently auto-approves. */
export type WorkflowApprovalHandler = (
  request: WorkflowApprovalRequest,
) => Promise<WorkflowApprovalDecision> | WorkflowApprovalDecision

export interface WorkflowStepSpec<TContext> {
  readonly id: string
  readonly title: string
  readonly maxRetries?: number
  readonly requiresApproval?: boolean
  readonly approvalReason?: string
  readonly sensitive?: boolean
  readonly run: (ctx: TContext, attempt: number, signal: AbortSignal) => Promise<string | void> | string | void
}

export interface WorkflowStepLog {
  readonly stepId: string
  readonly title: string
  readonly status: 'completed' | 'failed' | 'cancelled' | 'denied'
  readonly attempts: number
  readonly output?: string
  readonly error?: string
  readonly durationMs: number
}

export interface WorkflowProgressSnapshot {
  readonly workflowId: string
  readonly kind: string
  readonly status: WorkflowStatus
  readonly totalSteps: number
  readonly completedSteps: number
  readonly currentStepId: string | null
  readonly steps: readonly WorkflowStepLog[]
  readonly error?: string
  readonly updatedAt: number
}

export interface WorkflowRunOptions {
  readonly workflowId?: string
  readonly maxSteps?: number
  readonly defaultMaxRetries?: number
  readonly retryDelayMs?: number
  readonly signal?: AbortSignal
  readonly approvalHandler?: WorkflowApprovalHandler
  readonly onProgress?: (snapshot: WorkflowProgressSnapshot) => void
}

/**
 * Default approval handler that fails closed (never allows autonomous workflows
 * to bypass user approval policies when no explicit handler is supplied).
 */
export const failClosedApprovalHandler: WorkflowApprovalHandler = req => ({
  approved: false,
  note: `No approval handler configured for checkpoint "${req.stepId}" (${req.reason})`,
})

/** Executes an ordered list of bounded workflow steps with retries, approvals, and progress reporting. */
export class BoundedWorkflowRunner {
  async run<TContext>(
    kind: string,
    context: TContext,
    steps: readonly WorkflowStepSpec<TContext>[],
    options: WorkflowRunOptions = {},
  ): Promise<WorkflowProgressSnapshot> {
    const workflowId = options.workflowId ?? `${kind}-${randomUUID()}`
    const maxSteps = options.maxSteps ?? 25
    if (steps.length > maxSteps) {
      throw new ForgeWorkflowError(
        'STEP_LIMIT_EXCEEDED',
        `Workflow "${kind}" requested ${steps.length} steps, exceeding bounded limit ${maxSteps}.`,
      )
    }

    const defaultRetries = Math.max(0, options.defaultMaxRetries ?? 1)
    const approvalHandler = options.approvalHandler ?? failClosedApprovalHandler
    const logs: WorkflowStepLog[] = []
    let completedSteps = 0

    const emit = (status: WorkflowStatus, currentStepId: string | null, error?: string): WorkflowProgressSnapshot => {
      const snap: WorkflowProgressSnapshot = {
        workflowId,
        kind,
        status,
        totalSteps: steps.length,
        completedSteps,
        currentStepId,
        steps: [...logs],
        ...(error !== undefined ? { error } : {}),
        updatedAt: Date.now(),
      }
      options.onProgress?.(snap)
      return snap
    }

    const signal = options.signal ?? new AbortController().signal
    const isAborted = (): boolean => signal.aborted

    for (const step of steps) {
      if (isAborted()) {
        logs.push({
          stepId: step.id,
          title: step.title,
          status: 'cancelled',
          attempts: 0,
          error: 'Cancelled before step started',
          durationMs: 0,
        })
        return emit('cancelled', step.id, 'Workflow cancelled')
      }

      if (step.requiresApproval) {
        emit('awaiting-approval', step.id)
        const decision = await approvalHandler({
          workflowId,
          workflowKind: kind,
          stepId: step.id,
          reason: step.approvalReason ?? `Approve execution of step "${step.title}"`,
          sensitive: Boolean(step.sensitive),
        })
        if (!decision.approved) {
          const msg = decision.note ?? `Approval denied for step "${step.id}"`
          logs.push({
            stepId: step.id,
            title: step.title,
            status: 'denied',
            attempts: 0,
            error: msg,
            durationMs: 0,
          })
          return emit('failed', step.id, msg)
        }
      }

      emit('running', step.id)
      const maxRetries = Math.max(0, step.maxRetries ?? defaultRetries)
      const started = Date.now()
      let lastError: string | undefined
      let succeeded = false
      let output: string | undefined
      let attempts = 0

      for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
        attempts = attempt
        if (isAborted()) {
          logs.push({
            stepId: step.id,
            title: step.title,
            status: 'cancelled',
            attempts,
            error: 'Cancelled during step execution',
            durationMs: Date.now() - started,
          })
          return emit('cancelled', step.id, 'Workflow cancelled')
        }

        try {
          const res = await step.run(context, attempt, signal)
          output = typeof res === 'string' ? res : undefined
          succeeded = true
          break
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error)
          if (attempt <= maxRetries && (options.retryDelayMs ?? 0) > 0) {
            await new Promise(resolve => setTimeout(resolve, options.retryDelayMs))
          }
        }
      }

      if (!succeeded) {
        logs.push({
          stepId: step.id,
          title: step.title,
          status: 'failed',
          attempts,
          ...(lastError !== undefined ? { error: lastError } : {}),
          durationMs: Date.now() - started,
        })
        return emit('failed', step.id, lastError ?? `Step "${step.id}" failed`)
      }

      completedSteps += 1
      logs.push({
        stepId: step.id,
        title: step.title,
        status: 'completed',
        attempts,
        ...(output !== undefined ? { output } : {}),
        durationMs: Date.now() - started,
      })
    }

    return emit('completed', null)
  }
}

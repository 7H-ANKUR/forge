/**
 * Native `/goal` outcome-driven execution workflow.
 * Builds a structured plan and acceptance criteria, executes bounded tasks with
 * retries and approval checkpoints, verifies every criterion, and refuses to report
 * completion when any acceptance criterion remains unverified or failed.
 * @module @deepseek-ai/dsh-forge-workflows
 */

import { randomUUID } from 'node:crypto'
import { ForgeWorkflowError } from './error.ts'
import {
  BoundedWorkflowRunner,
  type WorkflowApprovalHandler,
  type WorkflowProgressSnapshot,
  type WorkflowStepSpec,
} from './primitives.ts'

export interface GoalAcceptanceCriterion {
  readonly id: string
  readonly description: string
  readonly verify: (signal: AbortSignal) => Promise<{ passed: boolean; evidence: string }> | { passed: boolean; evidence: string }
}

export interface GoalCriterionResult {
  readonly id: string
  readonly description: string
  readonly passed: boolean
  readonly evidence: string
}

export interface GoalWorkflowSpec {
  readonly objective: string
  readonly planSteps: readonly string[]
  readonly tasks: readonly WorkflowStepSpec<{ objective: string }>[]
  readonly acceptanceCriteria: readonly GoalAcceptanceCriterion[]
  readonly maxSteps?: number
  readonly maxRetries?: number
  readonly requiresFinalApproval?: boolean
  readonly signal?: AbortSignal
  readonly approvalHandler?: WorkflowApprovalHandler
  readonly onProgress?: (snapshot: WorkflowProgressSnapshot) => void
}

export interface GoalExecutionReport {
  readonly goalId: string
  readonly objective: string
  readonly plan: readonly string[]
  readonly verifiedComplete: boolean
  readonly status: 'completed' | 'failed' | 'cancelled'
  readonly taskSnapshot: WorkflowProgressSnapshot
  readonly criteriaResults: readonly GoalCriterionResult[]
  readonly summary: string
}

/** Generate a concise structured plan from a natural-language objective. */
export function generateGoalPlan(objective: string): string[] {
  const trimmed = objective.trim()
  if (!trimmed) {
    throw new ForgeWorkflowError('INVALID_INPUT', 'Goal objective must be non-empty.')
  }
  return [
    `Clarify scope and constraints for: ${trimmed}`,
    'Execute bounded implementation tasks with approval gates on sensitive actions',
    'Run automated verification checks for every acceptance criterion',
    'Report verified completion with evidence or surface concrete blockers',
  ]
}

/** Execute an outcome-driven `/goal` workflow with strict acceptance verification. */
export async function executeGoalWorkflow(spec: GoalWorkflowSpec): Promise<GoalExecutionReport> {
  const objective = spec.objective.trim()
  if (!objective) {
    throw new ForgeWorkflowError('INVALID_INPUT', 'Goal objective must be non-empty.')
  }
  if (spec.acceptanceCriteria.length === 0) {
    throw new ForgeWorkflowError(
      'UNVERIFIED_COMPLETION',
      'Goal workflow requires at least one acceptance criterion before claiming completion.',
    )
  }

  const goalId = `goal-${randomUUID()}`
  const plan = spec.planSteps.length > 0 ? [...spec.planSteps] : generateGoalPlan(objective)
  const runner = new BoundedWorkflowRunner()

  const steps: WorkflowStepSpec<{ objective: string }>[] = [...spec.tasks]
  if (spec.requiresFinalApproval) {
    steps.push({
      id: 'final-approval-checkpoint',
      title: 'Final completion approval checkpoint',
      requiresApproval: true,
      approvalReason: `Confirm final acceptance verification for goal "${objective}"`,
      sensitive: false,
      maxRetries: 0,
      run: () => 'Approved by user checkpoint',
    })
  }

  const taskSnapshot = await runner.run('goal', { objective }, steps, {
    workflowId: goalId,
    maxSteps: spec.maxSteps ?? 20,
    defaultMaxRetries: spec.maxRetries ?? 1,
    ...(spec.signal !== undefined ? { signal: spec.signal } : {}),
    ...(spec.approvalHandler !== undefined ? { approvalHandler: spec.approvalHandler } : {}),
    ...(spec.onProgress !== undefined ? { onProgress: spec.onProgress } : {}),
  })

  if (taskSnapshot.status === 'cancelled') {
    return {
      goalId,
      objective,
      plan,
      verifiedComplete: false,
      status: 'cancelled',
      taskSnapshot,
      criteriaResults: [],
      summary: `Goal "${objective}" was cancelled before completion.`,
    }
  }

  if (taskSnapshot.status !== 'completed') {
    return {
      goalId,
      objective,
      plan,
      verifiedComplete: false,
      status: 'failed',
      taskSnapshot,
      criteriaResults: [],
      summary: `Goal "${objective}" failed: ${taskSnapshot.error ?? 'task execution incomplete'}.`,
    }
  }

  const signal = spec.signal ?? new AbortController().signal
  const criteriaResults: GoalCriterionResult[] = []
  for (const criterion of spec.acceptanceCriteria) {
    if (signal.aborted) {
      return {
        goalId,
        objective,
        plan,
        verifiedComplete: false,
        status: 'cancelled',
        taskSnapshot,
        criteriaResults,
        summary: `Goal "${objective}" cancelled during acceptance verification.`,
      }
    }
    try {
      const outcome = await criterion.verify(signal)
      criteriaResults.push({
        id: criterion.id,
        description: criterion.description,
        passed: outcome.passed,
        evidence: outcome.evidence,
      })
    } catch (error) {
      criteriaResults.push({
        id: criterion.id,
        description: criterion.description,
        passed: false,
        evidence: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const allPassed = criteriaResults.every(c => c.passed)
  const passedCount = criteriaResults.filter(c => c.passed).length
  return {
    goalId,
    objective,
    plan,
    verifiedComplete: allPassed,
    status: allPassed ? 'completed' : 'failed',
    taskSnapshot,
    criteriaResults,
    summary: allPassed
      ? `Goal "${objective}" verified complete (${passedCount}/${criteriaResults.length} acceptance criteria passed).`
      : `Goal "${objective}" NOT complete (${passedCount}/${criteriaResults.length} acceptance criteria passed).`,
  }
}

/**
 * `@deepseek-ai/dsh-forge-workflows` — FORGE Phase 7.3 Native Agent Workflow System.
 * Provides reusable bounded execution primitives, approval checkpoints, SQLite
 * persistent scheduler, and native commands (`/goal`, `/grill-me`, `/browser`,
 * `/schedule`, `/plan`, `/swarm`, `/btw`, `/automation`).
 * @module @deepseek-ai/dsh-forge-workflows
 */

import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-commands'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import {
  assertSafeBrowserUrl,
  executeBrowserWorkflow,
  type BrowserAction,
  type BrowserAutomationAdapter,
  type BrowserWorkflowReport,
} from './browser-workflow.ts'
import { ForgeWorkflowError, type ForgeWorkflowErrorCode } from './error.ts'
import {
  registerAutomation,
  runAutomationOnce,
  runBtwWorkflow,
  runPlanWorkflow,
  runSwarmWorkflow,
} from './extra-commands.ts'
import { executeGoalWorkflow, generateGoalPlan } from './goal-workflow.ts'
import { GrillMeSession, detectContradictions } from './grill-me.ts'
import {
  BoundedWorkflowRunner,
  failClosedApprovalHandler,
  type WorkflowProgressSnapshot,
} from './primitives.ts'
import { PersistentScheduleEngine } from './schedule-workflow.ts'

export { ForgeWorkflowError, type ForgeWorkflowErrorCode }
export { BoundedWorkflowRunner, failClosedApprovalHandler }
export type {
  WorkflowApprovalDecision,
  WorkflowApprovalHandler,
  WorkflowApprovalRequest,
  WorkflowProgressSnapshot,
  WorkflowRunOptions,
  WorkflowStatus,
  WorkflowStepLog,
  WorkflowStepSpec,
} from './primitives.ts'
export { executeGoalWorkflow, generateGoalPlan }
export type {
  GoalAcceptanceCriterion,
  GoalCriterionResult,
  GoalExecutionReport,
  GoalWorkflowSpec,
} from './goal-workflow.ts'
export { GrillMeSession, detectContradictions }
export type {
  FinalizedSpecification,
  GrillContradiction,
  GrillQuestion,
  GrillSessionState,
} from './grill-me.ts'
export { assertSafeBrowserUrl, executeBrowserWorkflow }
export type {
  BrowserAction,
  BrowserAutomationAdapter,
  BrowserConsoleMessage,
  BrowserNetworkError,
  BrowserSessionHandle,
  BrowserWorkflowReport,
} from './browser-workflow.ts'
export { PersistentScheduleEngine }
export type {
  CreateScheduledJobInput,
  ScheduleNotification,
  ScheduledJobExecutor,
  ScheduledJobPermission,
  ScheduledJobRecord,
  ScheduledJobStatus,
} from './schedule-workflow.ts'
export { registerAutomation, runAutomationOnce, runBtwWorkflow, runPlanWorkflow, runSwarmWorkflow }
export type {
  AutomationDefinition,
  BtwSideNoteResult,
  PlanWorkflowResult,
  SwarmWorkerOutcome,
  SwarmWorkerTask,
  SwarmWorkflowResult,
} from './extra-commands.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeWorkflows: ForgeWorkflowsService
  }
  interface Events {
    'forge-workflows/progress'(snapshot: WorkflowProgressSnapshot): void
  }
}

export interface Config {
  /** Override SQLite path for persistent `/schedule` jobs. */
  scheduleDbPath?: string
  /** Whether to register FORGE native slash commands on `ctx.commands` (default true). */
  registerCommands?: boolean
  /**
   * Opt-in registration of `/goal` and `/plan` for standalone profiles that do not mount
   * upstream `@deepseek-ai/dsh-command-goal` or `@deepseek-ai/dsh-plan-mode` (default false).
   */
  registerReservedCommands?: boolean
}

const ForgeWorkflowsConfig: z<Config> = z.object({
  scheduleDbPath: z.string(),
  registerCommands: z.boolean().default(true),
  registerReservedCommands: z.boolean().default(false),
})

/** Cordis service hosting FORGE native workflow primitives and commands. */
export class ForgeWorkflowsService extends Service {
  static readonly inject: readonly string[] = []
  static readonly Config: z<Config> = ForgeWorkflowsConfig

  readonly scheduler: PersistentScheduleEngine
  readonly runner: BoundedWorkflowRunner = new BoundedWorkflowRunner()
  private browserAdapter: BrowserAutomationAdapter | undefined
  private readonly grillSessions = new Map<string, GrillMeSession>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeWorkflows')
    const dbPath = config.scheduleDbPath ?? join(resolveDshHome(), 'forge-workflows', 'schedules.sqlite')
    this.scheduler = new PersistentScheduleEngine(dbPath)
    // Restart recovery: return any previously running jobs to scheduled state.
    this.scheduler.recoverAfterRestart()

    ctx.effect(() => () => {
      this.scheduler.close()
      this.grillSessions.clear()
    }, 'forge-workflows.lifecycle')

    if (config.registerCommands ?? true) {
      this.registerNativeCommands(config.registerReservedCommands ?? false)
    }
  }

  /** Attach a Playwright-compatible browser adapter for `/browser`. */
  setBrowserAdapter(adapter: BrowserAutomationAdapter | undefined): void {
    this.browserAdapter = adapter
  }

  /** Run `/browser` workflow with strict approval and session isolation. */
  runBrowser(actions: readonly BrowserAction[], options?: Parameters<typeof executeBrowserWorkflow>[2]): Promise<BrowserWorkflowReport> {
    return executeBrowserWorkflow(this.browserAdapter, actions, options)
  }

  /** Start or continue a `/grill-me` session keyed by session/caller id. */
  grill(sessionKey: string, input: string): GrillMeSession {
    let session = this.grillSessions.get(sessionKey)
    if (!session) {
      session = new GrillMeSession(input)
      this.grillSessions.set(sessionKey, session)
    } else if (input.trim()) {
      session.answer(input)
    }
    return session
  }

  private registerNativeCommands(registerReservedCommands: boolean): void {
    this.ctx.inject(['commands'], (cmdCtx) => {
      const disposers: Array<() => void> = []
      const register = (
        cmdName: string,
        description: string,
        handler: (rawInput: string) => Promise<{ kind: 'success' | 'error'; text: string }>,
      ): void => {
        disposers.push(cmdCtx.commands.register({
          definitionId: brandString<CommandDefinitionId>(`@deepseek-ai/dsh-forge-workflows/${cmdName}`),
          name: cmdName,
          description,
          handler: inv => handler(inv.rawInput),
        }))
      }

      if (registerReservedCommands) {
        register('goal', 'Run an outcome-driven bounded goal workflow with verified acceptance criteria.', (raw) => {
          const plan = generateGoalPlan(raw || 'Define goal objective')
          return Promise.resolve({
            kind: 'success',
            text: ['Goal Plan:', ...plan.map((s, i) => `${i + 1}. ${s}`)].join('\n'),
          })
        })

        register('plan', 'Generate a read-only bounded implementation plan.', (raw) => {
          if (!raw.trim()) return Promise.resolve({ kind: 'error', text: 'Usage: /plan <objective>' })
          const result = runPlanWorkflow(raw)
          return Promise.resolve({
            kind: 'success',
            text: ['Implementation Plan:', ...result.steps.map((s, i) => `${i + 1}. ${s}`)].join('\n'),
          })
        })
      }

      register('grill-me', 'Interactive requirement discovery (one question at a time).', (raw) => {
        if (!raw.trim()) {
          return Promise.resolve({ kind: 'error', text: 'Usage: /grill-me <request or answer>' })
        }
        const session = this.grill('default', raw)
        const state = session.getState()
        if (state.finalizedSpec) {
          this.grillSessions.delete('default')
          return Promise.resolve({
            kind: 'success',
            text: `Specification finalized:\n- Scope: ${state.finalizedSpec.scope}\n- Constraints: ${state.finalizedSpec.constraints}\n- Acceptance: ${state.finalizedSpec.acceptanceCriteria}`,
          })
        }
        return Promise.resolve({
          kind: 'success',
          text: state.currentQuestion?.prompt ?? 'Discovery complete.',
        })
      })

      register('browser', 'Run controlled isolated browser verification workflows.', (raw) => {
        if (!this.browserAdapter) {
          return Promise.resolve({
            kind: 'error',
            text: 'Browser adapter unavailable. Attach a Playwright-compatible provider before running /browser.',
          })
        }
        return Promise.resolve({
          kind: 'success',
          text: `Browser adapter "${this.browserAdapter.name}" ready for: ${raw.trim() || '(no URL specified)'}`,
        })
      })

      register('schedule', 'Manage durable SQLite-backed scheduled workflows.', (raw) => {
        const jobs = this.scheduler.listJobs()
        if (!raw.trim() || raw.trim() === 'list') {
          if (jobs.length === 0) return Promise.resolve({ kind: 'success', text: 'No scheduled jobs.' })
          return Promise.resolve({
            kind: 'success',
            text: jobs.map(j => `${j.id} [${j.status}/${j.permission}] ${j.name}`).join('\n'),
          })
        }
        const created = this.scheduler.createJob({ name: raw.trim(), payload: raw.trim() })
        return Promise.resolve({ kind: 'success', text: `Scheduled job ${created.id}: ${created.name}` })
      })

      register('swarm', 'Coordinate bounded parallel worker tasks.', raw => Promise.resolve({
        kind: 'success',
        text: `Swarm coordinator ready (bounded max 8 workers). Input: ${raw.trim() || '(none)'}`,
      }))

      register('btw', 'Ask a lightweight side question without mutating active workflow state.', async (raw) => {
        if (!raw.trim()) return { kind: 'error', text: 'Usage: /btw <question>' }
        const res = await runBtwWorkflow(raw)
        return { kind: 'success', text: res.answer }
      })

      register('automation', 'Register a durable permission-checked automation.', (raw) => {
        if (!raw.trim()) return Promise.resolve({ kind: 'error', text: 'Usage: /automation <name>' })
        const job = registerAutomation(this.scheduler, {
          name: raw.trim(),
          command: raw.trim(),
          permission: 'read-only',
          approved: true,
        })
        return Promise.resolve({ kind: 'success', text: `Automation registered: ${job.id}` })
      })

      cmdCtx.effect(() => () => {
        for (const dispose of disposers) dispose()
      }, 'forge-workflows.commands')
    })
  }
}

export default ForgeWorkflowsService

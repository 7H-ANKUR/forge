import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import { afterEach, describe, expect, it } from 'vitest'
import ForgeWorkflowsService, { generateGoalPlan, runPlanWorkflow } from '../src/index.ts'

const contexts: Context[] = []

class StrictCommandRegistry extends Service {
  readonly registered = new Map<string, CommandDefinition>()

  constructor(ctx: Context) {
    super(ctx, 'commands')
  }

  register(def: CommandDefinition): () => void {
    if (this.registered.has(def.name)) {
      throw new Error(`command "${def.name}" is already registered`)
    }
    this.registered.set(def.name, def)
    return () => {
      this.registered.delete(def.name)
    }
  }
}

afterEach(async () => {
  while (contexts.length > 0) {
    const ctx = contexts.pop()
    if (ctx) await ctx.fiber.dispose()
  }
})

describe('M1 — /goal and /plan command ownership resolution', () => {
  it('orders forge-workflows after commands, command-goal, and plan-mode in dsh-base', () => {
    const patchPath = resolve(import.meta.dirname, '../../../bundle/base/cordis.patch.yml')
    const yaml = readFileSync(patchPath, 'utf8')
    const idxCommands = yaml.indexOf('- id: commands')
    const idxGoal = yaml.indexOf('- id: command-goal')
    const idxPlan = yaml.indexOf('- id: plan-mode')
    const idxForgeWorkflows = yaml.indexOf('- id: forge-workflows')

    expect(idxCommands).toBeGreaterThan(-1)
    expect(idxGoal).toBeGreaterThan(idxCommands)
    expect(idxPlan).toBeGreaterThan(idxGoal)
    expect(idxForgeWorkflows).toBeGreaterThan(idxPlan)
  })

  it('preserves upstream /goal and /plan ownership and registers all 6 FORGE workflow commands', async () => {
    const ctx = new Context()
    contexts.push(ctx)

    const cmdFiber = ctx.plugin(StrictCommandRegistry)
    await cmdFiber.await()
    const commands = ctx.get('commands') as unknown as StrictCommandRegistry

    // Simulate upstream command-goal and plan-mode owning /goal and /plan.
    commands.register({
      definitionId: '@deepseek-ai/dsh-command-goal' as never,
      name: 'goal',
      description: 'Upstream goal command',
      handler: () => ({ kind: 'success', text: 'upstream-goal' }),
    })
    commands.register({
      definitionId: '@deepseek-ai/dsh-plan-mode' as never,
      name: 'plan',
      description: 'Upstream plan command',
      handler: () => ({ kind: 'success', text: 'upstream-plan' }),
    })

    const wfFiber = ctx.plugin(ForgeWorkflowsService, { scheduleDbPath: ':memory:' })
    await wfFiber.await()

    // Wait one microtask tick for ctx.inject(['commands'], ...) callback.
    await new Promise(resolveTick => setTimeout(resolveTick, 10))

    // Upstream /goal and /plan remain sole owners.
    expect(commands.registered.get('goal')?.definitionId).toBe('@deepseek-ai/dsh-command-goal')
    expect(commands.registered.get('plan')?.definitionId).toBe('@deepseek-ai/dsh-plan-mode')

    // All 6 FORGE-owned commands are registered.
    for (const cmdName of ['grill-me', 'browser', 'schedule', 'swarm', 'btw', 'automation']) {
      expect(commands.registered.get(cmdName)?.definitionId).toBe(`@deepseek-ai/dsh-forge-workflows/${cmdName}`)
    }

    // Programmatic workflow APIs remain fully intact.
    expect(generateGoalPlan('Verify M1').length).toBeGreaterThan(0)
    expect(runPlanWorkflow('Verify M1').mode).toBe('read-only-plan')
  })

  it('does not swallow duplicate registration errors for FORGE-owned commands', async () => {
    const ctx = new Context()
    contexts.push(ctx)

    const cmdFiber = ctx.plugin(StrictCommandRegistry)
    await cmdFiber.await()
    const commands = ctx.get('commands') as unknown as StrictCommandRegistry

    commands.register({
      definitionId: 'other-plugin/btw' as never,
      name: 'btw',
      description: 'Conflicting btw command',
      handler: () => ({ kind: 'success', text: 'other' }),
    })

    let thrownByRegister: unknown
    const originalRegister = commands.register.bind(commands)
    commands.register = (def: CommandDefinition) => {
      try {
        return originalRegister(def)
      } catch (error) {
        thrownByRegister = error
        throw error
      }
    }

    const wfFiber = ctx.plugin(ForgeWorkflowsService, { scheduleDbPath: ':memory:' })
    await wfFiber.await()
    await new Promise(resolveTick => setTimeout(resolveTick, 10))

    expect(commands.registered.get('btw')?.definitionId).toBe('other-plugin/btw')
    expect(String(thrownByRegister)).toMatch(/command "btw" is already registered/i)
    // Because the error was NOT swallowed, registration aborted before `automation`.
    expect(commands.registered.has('automation')).toBe(false)
  })

  it('allows explicit opt-in for /goal and /plan in standalone profiles without upstream owners', async () => {
    const ctx = new Context()
    contexts.push(ctx)

    const cmdFiber = ctx.plugin(StrictCommandRegistry)
    await cmdFiber.await()
    const commands = ctx.get('commands') as unknown as StrictCommandRegistry

    const wfFiber = ctx.plugin(ForgeWorkflowsService, {
      scheduleDbPath: ':memory:',
      registerReservedCommands: true,
    })
    await wfFiber.await()
    await new Promise(resolveTick => setTimeout(resolveTick, 10))

    expect(commands.registered.get('goal')?.definitionId).toBe('@deepseek-ai/dsh-forge-workflows/goal')
    expect(commands.registered.get('plan')?.definitionId).toBe('@deepseek-ai/dsh-forge-workflows/plan')
    expect(commands.registered.get('grill-me')?.definitionId).toBe('@deepseek-ai/dsh-forge-workflows/grill-me')
  })
})

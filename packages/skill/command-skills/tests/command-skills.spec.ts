import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  createUnpublishedSession,
  MemorySessionDataService,
  provideWorkingDirectoryFixture,
  unsupportedInbox,
  unsupportedModel,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import CommandRegistry, { type CommandId } from '@deepseek-ai/dsh-commands'
import ForgeSkillsPlugin from '@deepseek-ai/dsh-forge-skills'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as CommandSkills from '../src/index.ts'

const tempDirs: string[] = []
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `forge-cmd-skills-${prefix}-`))
  tempDirs.push(dir)
  return dir
}

describe('/skills slash command (@deepseek-ai/dsh-command-skills)', () => {
  it('supports list, search, add, remove, mode, info, and blocks shell metacharacters', async () => {
    const home = await makeTempDir('home')
    const workspace = await makeTempDir('ws')
    const ctx = new Context()
    provideWorkingDirectoryFixture(ctx, workspace)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(CommandRegistry)
    ctx.provide('homePaths', { home } as never)
    await ctx.plugin(ForgeSkillsPlugin, {
      dbPath: join(home, 'skills-vault.sqlite'),
      cacheRoot: join(home, 'skills-cache'),
      autoSeedBuiltin: true,
    })
    await ctx.plugin(CommandSkills)

    const id = brandString<SessionId>('cmd-skills-session')
    const session = await createUnpublishedSession(ctx, {
      id,
      seed: [],
      header: { version: SESSION_FORMAT_VERSION, id, createdAt: 0, cwd: workspace, isSeeded: false },
    })
    const agent: Agent = {
      id,
      options: {},
      session,
      model: unsupportedModel(),
      inbox: unsupportedInbox(),
      status: 'running',
      ctx: new Context(),
      send: () => {},
      followup: () => {},
      steer: () => {},
      inject: () => {},
      cancel() {},
      runMaintenance: task => task(new AbortController().signal),
      whenIdle: () => Promise.resolve(),
    }

    try {
      const cmdId = brandString<CommandId>('cmd-skills-test')
      const status = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: '',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(status.kind).toBe('success')
      expect(status.text).toContain('mode: auto')

      const list = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'list',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(list.kind).toBe('success')
      expect(list.text).toContain('forge-docker-containerization')

      const search = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'search docker',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(search.kind).toBe('success')
      expect(search.text).toContain('forge-docker-containerization')

      const add = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'add forge-integration-testing',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(add.kind).toBe('success')
      expect(add.text).toContain('Added skill "forge-integration-testing"')

      const remove = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'remove forge-integration-testing',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(remove.kind).toBe('success')
      expect(remove.text).toContain('Removed skill "forge-integration-testing"')

      const modeSuggest = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'mode suggest --project',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(modeSuggest.kind).toBe('success')
      expect(modeSuggest.text).toContain('set to "suggest"')

      const info = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'info forge-codebase-exploration',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(info.kind).toBe('success')
      expect(info.text).toContain('Trust Level: builtin')

      const reload = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'reload',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(reload.kind).toBe('success')
      expect(reload.text).toContain('Reloaded skills index')

      const pin = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'pin forge-codebase-exploration --project',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(pin.kind).toBe('success')
      expect(pin.text).toContain('Pinned "forge-codebase-exploration"')

      const trust = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'trust forge-codebase-exploration builtin',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(trust.kind).toBe('success')

      const injected = await CommandSkills.executeSkillsCommand(ctx, {
        commandId: cmdId,
        agent,
        rawInput: 'install https://example.com/repo.git;rm -rf /',
        attachments: [],
        signal: new AbortController().signal,
      })
      expect(injected.kind).toBe('error')
      expect(injected.text).toContain('shell metacharacters')

      // Direct canonical skill slash commands (e.g. /forge-codebase-exploration & /skill)
      const directList = ctx.commands.list(agent).map(c => c.name)
      expect(directList).toContain('forge-codebase-exploration')
      expect(directList).toContain('skill')

      const directExec = await ctx.commands.execute(
        agent,
        '/forge-codebase-exploration',
        [],
        new AbortController().signal,
      )
      expect(directExec?.result.kind).toBe('success')
      expect(directExec?.result.text).toContain('Skill added: Codebase Exploration')
      expect((await ctx.forgeSkills.getSessionState(id, workspace)).manualSkills).toContain('forge-codebase-exploration')

      // Unknown skill gives clear helpful error (never silent)
      const missingSkill = await ctx.commands.execute(
        agent,
        '/skill non-existent-skill-xyz',
        [],
        new AbortController().signal,
      )
      expect(missingSkill?.result.kind).toBe('error')
      expect(missingSkill?.result.text).toContain('was not found')

      // Disabled skill refuses direct slash activation with clear explanation
      await ctx.forgeSkills.setEnabled('forge-docker-containerization', false)
      const disabledExec = await ctx.commands.execute(
        agent,
        '/forge-docker-containerization',
        [],
        new AbortController().signal,
      )
      expect(disabledExec?.result.kind).toBe('error')
      expect(disabledExec?.result.text).toContain('is disabled')

      // Direct skill descriptions are crisp, word-boundary-safe, and do not repeat the title
      expect(CommandSkills.summarizeSkillDescription(
        'Expert backend architect specializing in scalable API design, microservices architecture, and distributed systems.',
      )).toBe('Scalable API design, microservices architecture, and distributed systems.')
      expect(CommandSkills.summarizeSkillDescription(
        'Optimize Bazel builds for large-scale monorepos. Use when configuring remote caching or debugging slow build targets.',
      )).toBe('Optimize Bazel builds for large-scale monorepos.')
      expect(CommandSkills.summarizeSkillDescription(
        'Master of defensive Bash scripting for production automation, CI/CD pipelines, and error handling.',
      )).toBe('Defensive Bash scripting for production automation, CI/CD pipelines, and error…')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

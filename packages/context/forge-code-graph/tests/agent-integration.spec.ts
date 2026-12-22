import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import {
  MemorySessionDataService,
  createUnpublishedSession,
  provideWorkingDirectoryFixture,
  unsupportedInbox,
  unsupportedModel,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import ForgeMemoryStoreService from '@deepseek-ai/dsh-forge-memory-store'
import ForgeSkillsPlugin from '@deepseek-ai/dsh-forge-skills'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import ForgeCodeGraphService from '../src/index.ts'

const tempDirs: string[] = []
const contextsToDispose: Context[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (contextsToDispose.length > 0) {
    const ctx = contextsToDispose.pop()
    if (ctx) await ctx.fiber.dispose()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function buildSampleProject(repo: string): void {
  mkdirSync(join(repo, 'src', 'core'), { recursive: true })
  mkdirSync(join(repo, 'src', 'api'), { recursive: true })
  mkdirSync(join(repo, 'tests'), { recursive: true })

  writeFileSync(
    join(repo, 'src', 'core', 'auth.ts'),
    [
      'const INTERNAL_KEY = "sk-proj-verysecret1234567890abcdef"',
      'export function verifyAuthToken(token: string): boolean {',
      '  void INTERNAL_KEY',
      '  return token.length > 6',
      '}',
    ].join('\n'),
  )
  writeFileSync(
    join(repo, 'src', 'api', 'login.ts'),
    [
      "import express from 'express'",
      "import { verifyAuthToken } from '../core/auth'",
      'export function loginEndpoint(token: string): boolean {',
      '  void express',
      '  return verifyAuthToken(token)',
      '}',
    ].join('\n'),
  )
  writeFileSync(
    join(repo, 'tests', 'auth.spec.ts'),
    [
      "import { verifyAuthToken } from '../src/core/auth'",
      'export function runAuthCheck() {',
      '  return verifyAuthToken("sample-token")',
      '}',
    ].join('\n'),
  )
}

async function createAgentFixture(ctx: Context, workspace: string, suffix: string): Promise<Agent> {
  const id = brandString<SessionId>(`forge-graph-agent-${suffix}`)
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
  await agent.ctx.plugin(SkillRegistry)
  return agent
}

describe('forge-code-graph tools and agent/pre-step coexistence', () => {
  it('executes graph_find, graph_deps, and graph_impact through ToolRuntime with workspace scoping and secret redaction', async () => {
    const base = makeTempDir('forge-cg-tools-')
    const repo = join(base, 'repo')
    const storageBaseDir = join(base, 'storage')
    buildSampleProject(repo)

    const ctx = new Context()
    contextsToDispose.push(ctx)
    provideWorkingDirectoryFixture(ctx, repo)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ForgeMemoryStoreService, { storageBaseDir })
    await ctx.plugin(ForgeCodeGraphService, { workerConcurrency: 0, maxPreStepChars: 2200 })

    const agent = await createAgentFixture(ctx, repo, 'tools')

    // 1. graph_find must return verifyAuthToken and NEVER expose secret literals in signatures
    const findRes = await executeModelToolFixture(ctx, {
      callId: brandString<ToolCallId>('call-find-1'),
      name: 'graph_find',
      arguments: { query: 'verifyAuthToken' },
      signal: new AbortController().signal,
      agent,
    })
    expect(findRes.isError).toBe(false)
    if (!findRes.isError) {
      const val = findRes.value as { matchedCount: number; symbols: Array<{ name: string; relativePath: string }> }
      expect(val.matchedCount).toBe(1)
      expect(val.symbols[0]?.relativePath).toBe('src/core/auth.ts')
    }

    const secretFind = await executeModelToolFixture(ctx, {
      callId: brandString<ToolCallId>('call-find-secret'),
      name: 'graph_find',
      arguments: { query: 'INTERNAL_KEY' },
      signal: new AbortController().signal,
      agent,
    })
    expect(secretFind.isError).toBe(false)
    expect(JSON.stringify(secretFind)).not.toContain('sk-proj-')
    expect(JSON.stringify(secretFind)).toContain('[REDACTED_SECRET]')

    // 2. graph_deps returns external_module + file/symbol edges with origin
    const depsRes = await executeModelToolFixture(ctx, {
      callId: brandString<ToolCallId>('call-deps-1'),
      name: 'graph_deps',
      arguments: { target: 'src/api/login.ts', max_depth: 2 },
      signal: new AbortController().signal,
      agent,
    })
    expect(depsRes.isError).toBe(false)
    if (!depsRes.isError) {
      const val = depsRes.value as {
        externalModules: string[]
        dependencies: Array<{ label: string; edgeOrigin: string }>
      }
      expect(val.externalModules).toContain('express')
      expect(val.dependencies.some(d => d.label === 'src/core/auth.ts' && d.edgeOrigin === 'EXTRACTED')).toBe(true)
    }

    // 3. graph_impact finds login.ts and tests/auth.spec.ts
    const impactRes = await executeModelToolFixture(ctx, {
      callId: brandString<ToolCallId>('call-impact-1'),
      name: 'graph_impact',
      arguments: { target: 'verifyAuthToken', max_depth: 3 },
      signal: new AbortController().signal,
      agent,
    })
    expect(impactRes.isError).toBe(false)
    if (!impactRes.isError) {
      const val = impactRes.value as { affectedFiles: string[]; affectedTests: string[] }
      expect(val.affectedFiles).toContain('src/api/login.ts')
      expect(val.affectedTests).toContain('tests/auth.spec.ts')
    }
  })

  it('coexists cleanly with ForgeSkillsPlugin on agent/pre-step while preserving startsRequestSeries and bounded budget', async () => {
    const base = makeTempDir('forge-cg-coexist-')
    const home = join(base, 'home')
    const repo = join(base, 'repo')
    const skillImportDir = join(base, 'skills-import', 'ts-security')
    mkdirSync(skillImportDir, { recursive: true })
    buildSampleProject(repo)

    writeFileSync(
      join(skillImportDir, 'SKILL.md'),
      [
        '---',
        'name: ts-security',
        'description: Audit TypeScript authentication tokens and login endpoints for security flaws.',
        '---',
        '',
        '# TS Security',
        '',
        'Verify constant-time comparisons and avoid hardcoded credentials.',
      ].join('\n'),
    )

    const ctx = new Context()
    contextsToDispose.push(ctx)
    provideWorkingDirectoryFixture(ctx, repo)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SkillRegistry)
    ctx.provide('homePaths', { home } as never)
    await ctx.plugin(ForgeSkillsPlugin, {
      dbPath: join(home, 'skills-vault.sqlite'),
      cacheRoot: join(home, 'skills-cache'),
      autoSeedBuiltin: true,
    })
    await ctx.plugin(ForgeMemoryStoreService, { storageBaseDir: join(home, 'forge-memory') })
    await ctx.plugin(ForgeCodeGraphService, { workerConcurrency: 0, maxPreStepChars: 2200 })

    await ctx.forgeSkills.installSource(skillImportDir, 'local')
    await ctx.forgeCodeGraph.indexProject(repo)

    const agent = await createAgentFixture(ctx, repo, 'coexist')

    const initialMessages = [
      {
        role: 'user' as const,
        id: brandString('u-msg-1') as never,
        createdAt: 1,
        source: { kind: 'user' as const },
        content: [
          {
            type: 'text' as const,
            text: 'Audit verifyAuthToken and loginEndpoint in TypeScript for token security issues',
          },
        ],
      },
    ]

    const decision = await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      {
        modelSelection: { provider: 'mock', model: 'mock' },
        messages: initialMessages,
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      () =>
        Promise.resolve({
          kind: 'enter' as const,
          messages: initialMessages,
          startsRequestSeries: true,
        }),
    )

    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return

    // Request series flag and original user prompt must survive untouched
    expect(decision.startsRequestSeries).toBe(true)
    expect(decision.messages[0]).toEqual(initialMessages[0])

    // Both Phase 3 Skills Router and Phase 4 Code Graph must contribute simultaneously
    const serialized = JSON.stringify(decision.messages)
    expect(serialized).toContain('Verify constant-time comparisons')
    expect(serialized).toContain('<forge_code_context>')
    expect(serialized).toContain('verifyAuthToken')

    const graphMessages = decision.messages.filter(
      m => (m.source as { kind?: unknown } | undefined)?.kind === 'forge-code-graph-context',
    )
    expect(graphMessages).toHaveLength(1)
    const graphText = (graphMessages[0]?.content ?? []).map(c => (c.type === 'text' ? c.text : '')).join('\n')
    expect(graphText.length).toBeLessThanOrEqual(2200)
    expect(graphText).not.toContain('sk-proj-')

    // Repeating same terms on step 2 skips redundant graph context injection
    const step2 = await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      {
        modelSelection: { provider: 'mock', model: 'mock' },
        messages: initialMessages,
        turn: 1,
        step: 2,
        signal: new AbortController().signal,
      },
      () =>
        Promise.resolve({
          kind: 'enter' as const,
          messages: initialMessages,
        }),
    )
    expect(step2.kind).toBe('enter')
    if (step2.kind === 'enter') {
      const step2GraphMsgs = step2.messages.filter(
        m => (m.source as { kind?: unknown } | undefined)?.kind === 'forge-code-graph-context',
      )
      expect(step2GraphMsgs).toHaveLength(0)
    }
  })

  it('preserves pre-existing skill-invocation and forge-skills-notice messages entering Code Graph on agent/pre-step', async () => {
    const base = makeTempDir('forge-cg-prestep-coexist-')
    const repo = join(base, 'repo')
    const storageBaseDir = join(base, 'storage')
    buildSampleProject(repo)

    const ctx = new Context()
    contextsToDispose.push(ctx)
    provideWorkingDirectoryFixture(ctx, repo)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ForgeMemoryStoreService, { storageBaseDir })

    // Register Code Graph FIRST so a later-registered Skills listener unwinds first in Cordis waterfall
    // and Code Graph genuinely receives skill-invocation & forge-skills-notice in decision.messages.
    await ctx.plugin(ForgeCodeGraphService, { workerConcurrency: 0, maxPreStepChars: 2200 })
    await ctx.forgeCodeGraph.indexProject(repo)

    ctx.on('agent/pre-step', async (_payload, next) => {
      const decision = await next()
      if (decision.kind !== 'enter') return decision
      return {
        ...decision,
        messages: [
          ...decision.messages,
          {
            role: 'user' as const,
            id: brandString('skill-inv-1') as never,
            createdAt: 2,
            source: { kind: 'skill-invocation' as const, name: 'ts-security', form: 'instructions' as const },
            content: [{ type: 'text' as const, text: 'Skill body: inspect loginEndpoint secret token check' }],
          },
          {
            role: 'user' as const,
            id: brandString('skill-notice-1') as never,
            createdAt: 3,
            source: {
              kind: 'forge-skills-notice' as const,
              mode: 'auto' as const,
              applied: ['ts-security'],
              suggested: [],
            },
            content: [{ type: 'text' as const, text: '<system-reminder>Applied skills: ts-security</system-reminder>' }],
          },
        ],
      }
    })

    const agent = await createAgentFixture(ctx, repo, 'prestep-sibling')

    const initialMessages = [
      {
        role: 'user' as const,
        id: brandString('u-sibling-1') as never,
        createdAt: 1,
        source: { kind: 'user' as const },
        content: [{ type: 'text' as const, text: 'Audit verifyAuthToken' }],
      },
    ]

    const decision = await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      {
        modelSelection: { provider: 'mock', model: 'mock' },
        messages: initialMessages,
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      () => Promise.resolve({ kind: 'enter' as const, messages: initialMessages, startsRequestSeries: true }),
    )

    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    expect(decision.startsRequestSeries).toBe(true)
    const kinds = decision.messages.map(m => (m.source as { kind?: unknown } | undefined)?.kind)
    // Verify Skills messages entered Code Graph before Code Graph appended its own context at the tail
    expect(kinds).toEqual(['user', 'skill-invocation', 'forge-skills-notice', 'forge-code-graph-context'])
    const graphText = decision.messages
      .filter(m => (m.source as { kind?: unknown } | undefined)?.kind === 'forge-code-graph-context')
      .flatMap(m => m.content)
      .map(c => (c.type === 'text' ? c.text : ''))
      .join('\n')
    expect(graphText).toContain('verifyAuthToken')
    // Code Graph must ignore Skills body terms (loginEndpoint only appeared inside skill-invocation)
    expect(graphText).not.toContain('loginEndpoint')
    expect(graphText).not.toContain('Skill body:')
    expect(graphText.length).toBeLessThanOrEqual(2200)
  })

  it('matches production plugin registration order in cordis.patch.yml (forge-skills before forge-code-graph)', async () => {
    const patchPath = resolve(import.meta.dirname, '../../../bundle/base/cordis.patch.yml')
    const patchText = readFileSync(patchPath, 'utf8')
    const skillsIdx = patchText.indexOf("name: '@deepseek-ai/dsh-forge-skills'")
    const graphIdx = patchText.indexOf("name: '@deepseek-ai/dsh-forge-code-graph'")
    expect(skillsIdx).toBeGreaterThan(-1)
    expect(graphIdx).toBeGreaterThan(-1)
    expect(skillsIdx).toBeLessThan(graphIdx)

    const base = makeTempDir('forge-cg-prod-order-')
    const repo = join(base, 'repo')
    const storageBaseDir = join(base, 'storage')
    buildSampleProject(repo)

    const ctx = new Context()
    contextsToDispose.push(ctx)
    provideWorkingDirectoryFixture(ctx, repo)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ForgeMemoryStoreService, { storageBaseDir })

    // Mirror production order: Skills listener registered BEFORE ForgeCodeGraphService
    let skillsObservedGraphContext = false
    ctx.on('agent/pre-step', async (_payload, next) => {
      const decision = await next()
      if (decision.kind !== 'enter') return decision
      skillsObservedGraphContext = decision.messages.some(
        m => (m.source as { kind?: unknown } | undefined)?.kind === 'forge-code-graph-context',
      )
      return {
        ...decision,
        messages: [
          ...decision.messages,
          {
            role: 'user' as const,
            id: brandString('skill-prod-notice-1') as never,
            createdAt: 2,
            source: {
              kind: 'forge-skills-notice' as const,
              mode: 'auto' as const,
              applied: ['ts-security'],
              suggested: [],
            },
            content: [{ type: 'text' as const, text: '<system-reminder>Applied skills: ts-security</system-reminder>' }],
          },
        ],
      }
    })

    await ctx.plugin(ForgeCodeGraphService, { workerConcurrency: 0, maxPreStepChars: 2200 })
    await ctx.forgeCodeGraph.indexProject(repo)
    const agent = await createAgentFixture(ctx, repo, 'prod-order')

    const initialMessages = [
      {
        role: 'user' as const,
        id: brandString('u-prod-1') as never,
        createdAt: 1,
        source: { kind: 'user' as const },
        content: [{ type: 'text' as const, text: 'Audit verifyAuthToken' }],
      },
    ]

    const decision = await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      {
        modelSelection: { provider: 'mock', model: 'mock' },
        messages: initialMessages,
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      () => Promise.resolve({ kind: 'enter' as const, messages: initialMessages, startsRequestSeries: true }),
    )

    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    expect(skillsObservedGraphContext).toBe(true)
    expect(decision.startsRequestSeries).toBe(true)
    expect(decision.messages.map(m => (m.source as { kind?: unknown } | undefined)?.kind)).toEqual([
      'user',
      'forge-code-graph-context',
      'forge-skills-notice',
    ])
  })
})

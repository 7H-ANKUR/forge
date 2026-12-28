import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
import CommandRegistry from '@deepseek-ai/dsh-commands'
import ForgeCodeGraphService from '@deepseek-ai/dsh-forge-code-graph'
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
import ForgeMemoryService from '../src/index.ts'
import { containsMemorySecret, redactMemorySecrets } from '../src/secrets.ts'

const tempDirs: string[] = []
const contexts: Context[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (contexts.length > 0) {
    const ctx = contexts.pop()
    if (ctx) await ctx.fiber.dispose()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

async function createAgentFixture(ctx: Context, workspace: string, suffix: string): Promise<Agent> {
  const id = brandString<SessionId>(`forge-mem-agent-${suffix}`)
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

describe('forge-memory Phase 5 engine', () => {
  it('validates real file evidence, refuses fake paths, scrubs secrets, detects staleness, and forgets memories', async () => {
    const base = makeTempDir('forge-mem-ev-')
    const repo = join(base, 'repo')
    const home = join(base, 'home')
    mkdirSync(join(repo, 'src'), { recursive: true })
    const authPath = join(repo, 'src', 'auth.ts')
    writeFileSync(authPath, 'export function verifyToken(token: string): boolean {\n  return token.length > 6\n}\n')

    const dirty = 'const TOKEN = "sk-proj-secret1234567890abcdef12345"'
    expect(containsMemorySecret(dirty)).toBe(true)
    expect(redactMemorySecrets(dirty)).not.toContain('sk-proj-')

    const ctx = new Context()
    contexts.push(ctx)
    provideWorkingDirectoryFixture(ctx, repo)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CommandRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ForgeMemoryStoreService, { storageBaseDir: join(home, 'forge-memory') })
    await ctx.plugin(ForgeCodeGraphService, { workerConcurrency: 0 })
    await ctx.plugin(ForgeMemoryService)

    const agent = await createAgentFixture(ctx, repo, 'ev')

    // 1. memory_remember with real file evidence + secret literal inside content
    const remembered = await executeModelToolFixture(ctx, {
      callId: brandString<ToolCallId>('call-mem-1'),
      name: 'memory_remember',
      arguments: {
        memory_type: 'decision',
        title: 'Token length validation rule',
        content: 'Use verifyToken with minimum length 6. Never embed sk-proj-supersecret1234567890abcdef.',
        rationale: 'Keeps auth checks fast and deterministic.',
        alternatives: ['External auth microservice'],
        tradeoffs: ['Requires key rotation policy'],
        related_files: ['src/auth.ts'],
        related_symbols: ['verifyToken'],
        evidence: [
          { source_type: 'file', reference: 'src/auth.ts', line_start: 1, line_end: 3 },
          { source_type: 'file', reference: 'src/nonexistent.ts' },
        ],
      },
      signal: new AbortController().signal,
      agent,
    })
    expect(remembered.isError).toBe(false)
    const savedValue = !remembered.isError ? (remembered.value as { id: string; validityStatus: string; rejectedEvidence: string[] }) : null
    expect(savedValue?.validityStatus).toBe('valid')
    expect(savedValue?.rejectedEvidence.length).toBe(1)

    const detail = await ctx.forgeMemory.get(repo, savedValue!.id)
    expect(detail?.content).not.toContain('sk-proj-')
    expect(detail?.content).toContain('[REDACTED_SECRET]')
    expect(detail?.evidence.find(e => e.reference === 'src/auth.ts')?.verified).toBe(true)
    expect(detail?.evidence.find(e => e.reference === 'src/nonexistent.ts')).toBeUndefined()

    // 2. Hybrid search finds decision memory through FTS5 + graph
    await ctx.forgeCodeGraph.indexProject(repo)
    const searchRes = await ctx.forgeMemory.search(repo, 'verifyToken validation', 5)
    expect(searchRes.hits).toHaveLength(1)
    expect(searchRes.hits[0]?.trace.matchedViaGraph).toContain('src/auth.ts')

    // 3. Modifying referenced file marks memory stale on recheckStale without altering content
    writeFileSync(authPath, 'export function verifyToken(token: string): boolean {\n  return token.length > 12\n}\n')
    const recheck = await ctx.forgeMemory.recheckStale(repo)
    expect(recheck.staleCount).toBe(1)
    const staleDetail = await ctx.forgeMemory.get(repo, savedValue!.id)
    expect(staleDetail?.validityStatus).toBe('stale')
    expect(staleDetail?.stalenessReason).toContain('src/auth.ts')

    // 4. User-provided note without file evidence stays needs_verification,
    // and fake file/commit refs stay rejected instead of falsely flipping to stale.
    const userNote = await ctx.forgeMemory.remember(repo, {
      memoryType: 'semantic',
      title: 'Naming convention',
      content: 'Prefer explicit kebab-case file names.',
      evidence: [{ sourceType: 'user', reference: 'team convention note' }],
    })
    expect(userNote.memory.validityStatus).toBe('needs_verification')

    const fakeOnly = await ctx.forgeMemory.remember(repo, {
      memoryType: 'episode',
      title: 'Fake ref guard test',
      content: 'Submitted only nonexistent file and fake commit.',
      evidence: [
        { sourceType: 'file', reference: 'src/never-existed.ts' },
        { sourceType: 'commit', reference: 'deadbeef00000000' },
      ],
    })
    expect(fakeOnly.memory.validityStatus).toBe('needs_verification')
    expect(fakeOnly.memory.evidence).toHaveLength(0)
    expect(fakeOnly.rejectedEvidence).toHaveLength(2)

    const recheckAfterFake = await ctx.forgeMemory.recheckStale(repo, fakeOnly.memory.id)
    expect(recheckAfterFake.staleCount).toBe(0)
    expect(recheckAfterFake.needsVerificationCount).toBe(1)

    const fakePreStep = await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      {
        modelSelection: { provider: 'mock', model: 'mock' },
        messages: [{
          role: 'user' as const,
          id: brandString('u-msg-fake') as never,
          source: { kind: 'user' as const },
          content: [{ type: 'text' as const, text: 'Fake ref guard Naming convention' }],
        }],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      () => Promise.resolve({
        kind: 'enter' as const,
        messages: [{
          role: 'user' as const,
          id: brandString('u-msg-fake') as never,
          source: { kind: 'user' as const },
          content: [{ type: 'text' as const, text: 'Fake ref guard Naming convention' }],
        }],
        startsRequestSeries: true,
      }),
    )
    if (fakePreStep.kind === 'enter') {
      const injected = JSON.stringify(fakePreStep.messages)
      expect(injected).toContain('[unverified: user]')
      expect(injected).toContain('[unverified]')
      expect(injected).not.toContain('deadbeef00000000')
    }

    // 5. /memory slash command reflects live database counts
    const memCmd = await ctx.commands.execute(agent, '/memory', [], new AbortController().signal)
    expect(memCmd?.result.kind).toBe('success')
    const graphCmd = await ctx.commands.execute(agent, '/graph', [], new AbortController().signal)
    expect(graphCmd?.result.kind).toBe('success')
    if (memCmd?.result.kind === 'success') {
      expect(memCmd.result.text).toContain('Total: 3')
      expect(memCmd.result.text).toContain('stale 1')
    }

    // 6. memory_forget permanently deletes memory
    const forgot = await executeModelToolFixture(ctx, {
      callId: brandString<ToolCallId>('call-mem-forget'),
      name: 'memory_forget',
      arguments: { memory_id: savedValue!.id },
      signal: new AbortController().signal,
      agent,
    })
    expect(forgot.isError).toBe(false)
    expect(await ctx.forgeMemory.get(repo, savedValue!.id)).toBeNull()
  })

  it('coexists simultaneously with Phase 3 forge-skills and Phase 4 forge-code-graph on agent/pre-step', async () => {
    const base = makeTempDir('forge-mem-coexist-')
    const repo = join(base, 'repo')
    const home = join(base, 'home')
    const skillDir = join(base, 'skills', 'sqlite-perf')
    mkdirSync(join(repo, 'src'), { recursive: true })
    mkdirSync(skillDir, { recursive: true })

    writeFileSync(join(repo, 'src', 'db.ts'), 'export function openDb() { return "wal" }\n')
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\nname: sqlite-perf\ndescription: Optimize SQLite WAL mode queries and indexes.\n---\n\n# SQLite Perf\n\nUse WAL mode and prepared statements.\n',
    )

    const ctx = new Context()
    contexts.push(ctx)
    provideWorkingDirectoryFixture(ctx, repo)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CommandRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SkillRegistry)
    ctx.provide('homePaths', { home } as never)
    await ctx.plugin(ForgeSkillsPlugin, {
      dbPath: join(home, 'skills-vault.sqlite'),
      cacheRoot: join(home, 'skills-cache'),
      autoSeedBuiltin: false,
    })
    await ctx.plugin(ForgeMemoryStoreService, { storageBaseDir: join(home, 'forge-memory') })
    await ctx.plugin(ForgeCodeGraphService, { workerConcurrency: 0 })
    await ctx.plugin(ForgeMemoryService)

    await ctx.forgeSkills.installSource(skillDir, 'local')
    await ctx.forgeCodeGraph.indexProject(repo)
    await ctx.forgeMemory.remember(repo, {
      memoryType: 'decision',
      title: 'SQLite WAL mode enabled',
      content: 'Use SQLite WAL mode for concurrent reads across workers in openDb.',
      evidence: [{ sourceType: 'file', reference: 'src/db.ts', lineStart: 1, lineEnd: 1 }],
      relatedFiles: ['src/db.ts'],
      relatedSymbols: ['openDb'],
    })

    const agent = await createAgentFixture(ctx, repo, 'coexist')
    const msgs = [
      {
        role: 'user' as const,
        id: brandString('u-msg-coexist') as never,
        source: { kind: 'user' as const },
        content: [{ type: 'text' as const, text: 'Optimize SQLite WAL openDb performance' }],
      },
    ]

    const decision = await agentEvents(ctx, agent).waterfall(
      'agent/pre-step',
      {
        modelSelection: { provider: 'mock', model: 'mock' },
        messages: msgs,
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      () => Promise.resolve({ kind: 'enter' as const, messages: msgs, startsRequestSeries: true }),
    )

    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    expect(decision.startsRequestSeries).toBe(true)

    const allText = JSON.stringify(decision.messages)
    expect(allText).toContain('Use WAL mode and prepared statements') // Phase 3 Skills
    expect(allText).toContain('<forge_code_context>') // Phase 4 Code Graph
    expect(allText).toContain('<forge_project_memory>') // Phase 5 Memory
    expect(allText).toContain('SQLite WAL mode enabled')

    const sessionMem = ctx.forgeMemory.sessionMemoryState(agent.id)
    expect(sessionMem.memories).toHaveLength(1)
    expect(sessionMem.memories[0]?.title).toBe('SQLite WAL mode enabled')
  }, 30_000)
})

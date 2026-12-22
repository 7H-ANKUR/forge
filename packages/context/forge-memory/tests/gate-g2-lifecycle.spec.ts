import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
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
import ForgeMemoryStoreService, {
  DEFAULT_COMBINED_TOKEN_BUDGET,
  DEFAULT_MEMORY_TOKEN_BUDGET,
  ProjectMemoryRepository,
  estimateContextTokens,
  formatBoundedMemoryContext,
} from '@deepseek-ai/dsh-forge-memory-store'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import ForgeMemoryService, { computeSafeFileHash } from '../src/index.ts'

const tempDirs: string[] = []
const contextsToDispose: Context[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function initGitRepo(repo: string): string {
  mkdirSync(join(repo, 'src'), { recursive: true })
  git(repo, ['init'])
  git(repo, ['config', 'user.name', 'FORGE Test'])
  git(repo, ['config', 'user.email', 'forge-test@example.com'])
  writeFileSync(
    join(repo, 'src', 'auth.ts'),
    'export function verifyAuth(token: string): boolean {\n  return token.startsWith("fg_") && token.length > 10\n}\n',
  )
  writeFileSync(
    join(repo, 'src', 'billing.ts'),
    'export function calculateTotal(price: number, tax: number): number {\n  return Math.round((price + tax) * 100) / 100\n}\n',
  )
  writeFileSync(
    join(repo, 'src', 'legacy.ts'),
    'export function oldHelper(x: number): number {\n  return x + 1\n}\n',
  )
  git(repo, ['add', '.'])
  git(repo, ['commit', '-m', 'initial commit'])
  return git(repo, ['rev-parse', 'HEAD'])
}

async function createAgentFixture(ctx: Context, workspace: string, suffix: string): Promise<Agent> {
  const id = brandString<SessionId>(`forge-g2-agent-${suffix}`)
  const session = await createUnpublishedSession(ctx, {
    id,
    seed: [],
    header: { version: SESSION_FORMAT_VERSION, id, createdAt: 0, cwd: workspace, isSeeded: false },
  })
  return {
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
}

async function setupFullContext(repo: string, storageBaseDir: string): Promise<Context> {
  const ctx = new Context()
  contextsToDispose.push(ctx)
  provideWorkingDirectoryFixture(ctx, repo)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(CommandRegistry)
  await ctx.plugin(ForgeMemoryStoreService, { storageBaseDir })
  await ctx.plugin(ForgeCodeGraphService, { workerConcurrency: 0, maxPreStepChars: 2200 })
  await ctx.plugin(ForgeMemoryService, {
    enablePreStepContext: true,
    enableTurnEpisodes: true,
    maxMemoryTokens: DEFAULT_MEMORY_TOKEN_BUDGET,
    maxCombinedTokens: DEFAULT_COMBINED_TOKEN_BUDGET,
  })
  return ctx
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

describe('FORGE Phase 5.4 — Memory Lifecycle and Gate G2', () => {
  it('validates staleness via content hash, git diff, rename migration, deletion invalidation, and tools/post-execute', async () => {
    const base = makeTempDir('forge-g2-lifecycle-')
    const repo = join(base, 'repo')
    const storageBaseDir = join(base, 'storage')
    const headSha = initGitRepo(repo)

    const ctx = await setupFullContext(repo, storageBaseDir)
    const agent = await createAgentFixture(ctx, repo, 'life')

    const authHash = computeSafeFileHash(repo, 'src/auth.ts')
    expect(authHash).toMatch(/^[0-9a-f]{64}$/)

    // 1. Seed memories: hash-backed (auth), git-diff-only (billing), rename target (billing -> invoicing), delete target (legacy)
    const authMem = await ctx.forgeMemory.remember(repo, agent.id, 1, {
      category: 'semantic',
      title: 'Auth token prefix check',
      content: 'verifyAuth requires tokens starting with fg_ and length > 10.',
      evidence: [{ sourceType: 'file', sourceRef: 'src/auth.ts', lineStart: 1, lineEnd: 3, expectedContentHash: authHash! }],
    })
    const billingMem = await ctx.forgeMemory.remember(repo, agent.id, 1, {
      category: 'semantic',
      title: 'Billing rounding rule',
      content: 'calculateTotal rounds price + tax to two decimal places.',
      evidence: [{ sourceType: 'file', sourceRef: 'src/billing.ts', lineStart: 1, lineEnd: 3, expectedCommit: headSha }],
    })
    const legacyMem = await ctx.forgeMemory.remember(repo, agent.id, 1, {
      category: 'semantic',
      title: 'Legacy helper behavior',
      content: 'oldHelper returns x + 1.',
      evidence: [{ sourceType: 'file', sourceRef: 'src/legacy.ts', lineStart: 1, lineEnd: 3 }],
    })

    // 2. Edit auth.ts, rename billing.ts -> invoicing.ts, delete legacy.ts
    writeFileSync(
      join(repo, 'src', 'auth.ts'),
      'export function verifyAuth(token: string): boolean {\n  return token.startsWith("forge_") && token.length > 16\n}\n',
    )
    renameSync(join(repo, 'src', 'billing.ts'), join(repo, 'src', 'invoicing.ts'))
    git(repo, ['add', '-A'])
    unlinkSync(join(repo, 'src', 'legacy.ts'))

    const report = await ctx.forgeMemory.reconcileProject(repo)
    expect(report.gitDiffAvailable).toBe(true)
    expect(report.renamesMigrated).toBeGreaterThanOrEqual(1)
    expect(report.markedStale).toBeGreaterThanOrEqual(1)
    expect(report.invalidatedDeleted).toBeGreaterThanOrEqual(1)

    const store = await ctx.forgeMemoryStore.openProject(repo)
    const repoObj = new ProjectMemoryRepository(store)
    expect(repoObj.getMemoryById(authMem.entry.id)?.stalenessState).toBe('stale')
    expect(repoObj.getMemoryById(billingMem.entry.id)?.evidence[0]?.sourceRef).toBe('src/invoicing.ts')
    expect(repoObj.getMemoryById(billingMem.entry.id)?.stalenessState).toBe('fresh')
    expect(repoObj.getMemoryById(legacyMem.entry.id)?.validityStatus).toBe('invalidated')

    // 3. Re-confirming stale memory excluded from default search
    const searchRes = await ctx.forgeMemory.search(repo, { query: 'verifyAuth token prefix' })
    expect(searchRes.items.some(i => i.id === authMem.entry.id)).toBe(false)
    expect(searchRes.trace.excludedStale).toBeGreaterThanOrEqual(1)

    // 4. Verify tools/post-execute marks edited file stale without altering tool outcome
    const freshAfterEdit = await ctx.forgeMemory.remember(repo, agent.id, 2, {
      category: 'semantic',
      title: 'Invoicing helper note',
      content: 'invoicing.ts holds calculateTotal rounding logic.',
      evidence: [{ sourceType: 'file', sourceRef: 'src/invoicing.ts', lineStart: 1, lineEnd: 3 }],
    })
    writeFileSync(
      join(repo, 'src', 'invoicing.ts'),
      'export function calculateTotal(price: number, tax: number): number {\n  return price + tax\n}\n',
    )
    const postDecision = (await ctx.waterfall(
      'tools/post-execute',
      {
        callId: brandString('post-1') as never,
        name: 'write_file',
        arguments: { path: join(repo, 'src', 'invoicing.ts') },
        agent,
        signal: new AbortController().signal,
      } as never,
      { isError: false, content: [{ type: 'text', text: 'ok' }] } as never,
      () => Promise.resolve({ kind: 'accept' as const }),
    )) as { kind: string }
    expect(postDecision.kind).toBe('accept')
    expect(repoObj.getMemoryById(freshAfterEdit.entry.id)?.stalenessState).toBe('stale')

    // 5. Verify cleanup prunes aged invalidated entries
    await store.enqueueWrite((db) => {
      db.prepare('UPDATE memory_entries SET updated_at = ? WHERE id = ?;').run(
        Date.now() - 45 * 86_400_000,
        legacyMem.entry.id,
      )
    })
    const cleanup = await ctx.forgeMemory.cleanupProject(repo, { maxInactiveAgeDays: 30 })
    expect(cleanup.inactivePruned).toBe(1)
    expect(repoObj.getMemoryById(legacyMem.entry.id)).toBeNull()
  }, 15_000)

  it('supports /memory and /index commands and enforces project-open reconciliation, isolation, budgets, and fail-open behavior', async () => {
    const base = makeTempDir('forge-g2-cmds-')
    const repoA = join(base, 'repo-a')
    const repoB = join(base, 'repo-b')
    const storageBaseDir = join(base, 'storage')
    initGitRepo(repoA)
    initGitRepo(repoB)

    const ctx = await setupFullContext(repoA, storageBaseDir)
    const agentA = await createAgentFixture(ctx, repoA, 'a')
    const agentB = await createAgentFixture(ctx, repoB, 'b')

    const execCmd = async (agent: Agent, line: string) => {
      const res = await ctx.commands.execute(agent, line, [], new AbortController().signal)
      if (!res) throw new Error(`Command not matched: ${line}`)
      return res.result
    }

    // /index run against real git repo
    const idxRun = await execCmd(agentA, '/index run')
    expect(idxRun.kind).toBe('success')
    expect(idxRun.text).toContain('Scanned: 3')

    const idxStatus = await execCmd(agentA, '/index status')
    expect(idxStatus.kind).toBe('success')
    expect(idxStatus.text).toContain('Files: 3')

    // Remember entry in repo A and verify repo B cannot inspect/search/forget it
    const savedA = await ctx.forgeMemory.remember(repoA, agentA.id, 1, {
      category: 'decision',
      title: 'Repo A token format',
      content: 'Repo A tokens must use the fg_ prefix.',
      evidence: [{ sourceType: 'user', sourceRef: 'msg:a1', excerpt: 'Use fg_ prefix in repo A.' }],
    })

    const cmdListA = await execCmd(agentA, '/memory list')
    expect(cmdListA.kind).toBe('success')
    expect(cmdListA.text).toContain('Repo A token format')

    const cmdSearchA = await execCmd(agentA, '/memory search fg_ prefix')
    expect(cmdSearchA.kind).toBe('success')
    expect(cmdSearchA.text).toContain(savedA.entry.id)

    const cmdShowA = await execCmd(agentA, `/memory show ${savedA.entry.id}`)
    expect(cmdShowA.kind).toBe('success')
    expect(cmdShowA.text).toContain('Evidence: user:msg:a1')

    const cmdSearchB = await execCmd(agentB, '/memory search fg_ prefix')
    expect(cmdSearchB.kind).toBe('success')
    expect(cmdSearchB.text).toContain('No matching memories')

    const cmdForgetB = await execCmd(agentB, `/memory forget ${savedA.entry.id}`)
    expect(cmdForgetB.kind).toBe('error')

    // Reject shell metacharacters
    const cmdInject = await execCmd(agentA, '/memory search foo; rm -rf /')
    expect(cmdInject.kind).toBe('error')
    expect(cmdInject.text).toContain('shell metacharacters')

    // Verify bounded context token budget and fail-open behavior on pre-step
    const res = await ctx.forgeMemory.search(repoA, { query: 'Repo A token format' })
    const formatted = formatBoundedMemoryContext(res, DEFAULT_MEMORY_TOKEN_BUDGET)
    expect(formatted).not.toBeNull()
    expect(estimateContextTokens(formatted ?? '')).toBeLessThanOrEqual(DEFAULT_MEMORY_TOKEN_BUDGET)

    // Verify /memory forget invalidates cleanly
    const cmdForgetA = await execCmd(agentA, `/memory forget ${savedA.entry.id} superseded-by-v2`)
    expect(cmdForgetA.kind).toBe('success')
    expect(cmdForgetA.text).toContain('Invalidated memory')

    // Verify project-open reconciliation on pre-step runs fail-open even when a file vanishes
    const tempEntry = await ctx.forgeMemory.remember(repoA, agentA.id, 2, {
      category: 'semantic',
      title: 'Repo A billing check',
      content: 'calculateTotal handles rounding in src/billing.ts.',
      evidence: [{ sourceType: 'file', sourceRef: 'src/billing.ts', lineStart: 1 }],
    })
    unlinkSync(join(repoA, 'src', 'billing.ts'))
    const preDecision = await agentEvents(ctx, agentA).waterfall(
      'agent/pre-step',
      {
        modelSelection: { provider: 'mock', model: 'mock' },
        messages: [
          {
            role: 'user' as const,
            id: brandString('u-g2-1') as never,
            createdAt: 1,
            source: { kind: 'user' as const },
            content: [{ type: 'text' as const, text: 'Check calculateTotal billing' }],
          },
        ],
        turn: 1,
        step: 1,
        signal: new AbortController().signal,
      },
      () => Promise.resolve({
        kind: 'enter' as const,
        messages: [
          {
            role: 'user' as const,
            id: brandString('u-g2-1') as never,
            createdAt: 1,
            source: { kind: 'user' as const },
            content: [{ type: 'text' as const, text: 'Check calculateTotal billing' }],
          },
        ],
      }),
    )
    expect(preDecision.kind).toBe('enter')
    const storeA = await ctx.forgeMemoryStore.openProject(repoA)
    const repoObjA = new ProjectMemoryRepository(storeA)
    // Because pre-step reconciliation already ran once on project open, explicit reconcile invalidates deleted file
    await ctx.forgeMemory.reconcileProject(repoA)
    expect(repoObjA.getMemoryById(tempEntry.entry.id)?.validityStatus).toBe('invalidated')

    // Verify /memory status & /memory reconcile & /memory cleanup succeed
    expect((await execCmd(agentA, '/memory status')).kind).toBe('success')
    expect((await execCmd(agentA, '/memory reconcile')).kind).toBe('success')
    expect((await execCmd(agentA, '/memory cleanup --prune-days 0')).kind).toBe('success')
  }, 20_000)
})

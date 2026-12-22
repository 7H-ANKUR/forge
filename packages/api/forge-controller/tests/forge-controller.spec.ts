import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import type { IndexWorkspaceOptions, IndexWorkspaceSummary } from '@deepseek-ai/dsh-forge-code-graph'
import ForgeMcpTemplatesService from '@deepseek-ai/dsh-forge-mcp-templates'
import ForgeMemoryStoreService from '@deepseek-ai/dsh-forge-memory-store'
import ForgeMemoryService from '@deepseek-ai/dsh-forge-memory'
import ForgeModelRouterService from '@deepseek-ai/dsh-forge-model-router'
import ForgeUsageService from '@deepseek-ai/dsh-forge-usage'
import type { McpProbeResult } from '@deepseek-ai/dsh-mcp-client'
import type { McpManagedServerView, McpServerRegistration } from '@deepseek-ai/dsh-mcp-manager'
import { remoteErrorOf, remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it } from 'vitest'
import ForgeController, {
  mapForgeError,
  type ForgeIndexJobView,
} from '../src/index.ts'

const tempDirs: string[] = []
const contextsToDispose: Context[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

class FakeLlmRuntime extends Service {
  constructor(ctx: Context) {
    super(ctx, 'llm')
  }

  listProviders(): string[] {
    return []
  }

  listModels(): Promise<[]> {
    return Promise.resolve([])
  }
}

class FakeToolsService extends Service {
  constructor(ctx: Context) {
    super(ctx, 'tools')
  }

  register(): () => void {
    return () => {}
  }
}

class FakeWorkingDirectoryService extends Service {
  constructor(ctx: Context) {
    super(ctx, 'workingDirectory')
  }

  host(): undefined {
    return undefined
  }
}

class FakeSkillsService extends Service {
  lastMode: string | undefined
  lastModeRoot: string | undefined

  constructor(ctx: Context) {
    super(ctx, 'forgeSkills')
  }

  overview(projectRoot?: string) {
    return Promise.resolve({
      mode: (this.lastMode ?? 'auto') as 'auto',
      globalMode: 'auto' as const,
      projectMode: (this.lastMode ?? null) as 'auto' | null,
      projectRoot: projectRoot ?? null,
      totalCount: 2,
      enabledCount: 2,
      skills: [],
      routerConfig: {},
    })
  }

  search(query: string) {
    return Promise.resolve([{ id: 's1', name: 'git-helper', description: query, score: 1 }])
  }

  setMode(mode: string, projectRoot?: string) {
    this.lastMode = mode
    this.lastModeRoot = projectRoot
    return Promise.resolve(mode)
  }
}

class FakeCodeGraphService extends Service {
  disposed = false
  indexCalls = 0
  onIndex: (rootDir: string, options?: IndexWorkspaceOptions) => Promise<IndexWorkspaceSummary> = rootDir => Promise.resolve({
    projectId: rootDir,
    jobId: 'job-1',
    filesScanned: 10,
    filesAdded: 10,
    filesModified: 0,
    filesRenamed: 0,
    filesDeleted: 0,
    filesSkippedUnchanged: 0,
    filesWithParseErrors: 0,
    symbolsWritten: 40,
    relationshipsWritten: 25,
    interruptedJobsRecovered: 0,
    durationMs: 12,
  })

  constructor(ctx: Context) {
    super(ctx, 'forgeCodeGraph')
  }

  indexProject(rootDir: string, options?: IndexWorkspaceOptions): Promise<IndexWorkspaceSummary> {
    this.indexCalls += 1
    return this.onIndex(rootDir, options)
  }

  findSymbols() {
    return Promise.resolve([])
  }

  queryDeps() {
    return Promise.resolve({ target: '', nodes: [], edges: [], truncated: false })
  }

  queryImpact() {
    return Promise.resolve({ target: '', impactedFiles: [], impactedTests: [], nodes: [], edges: [], truncated: false })
  }

  queryPath() {
    return Promise.resolve({ found: false, path: [], edges: [] })
  }

  queryBoundaries() {
    return Promise.resolve([])
  }

  detectCycles() {
    return Promise.resolve([])
  }

  architectureSummary() {
    return Promise.resolve({
      projectId: 'p1',
      fileCount: 10,
      symbolCount: 40,
      externalModuleCount: 0,
      relationshipCount: 25,
      topDirectories: [],
      hubFiles: [],
      externalDependencies: [],
      cyclesCount: 0,
    })
  }

  disposeAll(): Promise<void> {
    this.disposed = true
    return Promise.resolve()
  }
}

class FakeMcpManagerService extends Service {
  readonly registered = new Map<string, McpServerRegistration>()
  readonly restarted: string[] = []

  constructor(ctx: Context) {
    super(ctx, 'mcpManager')
  }

  list(): McpManagedServerView[] {
    return [...this.registered.keys()].map(name => ({
      name,
      configured: true,
      status: { state: 'connected' } as McpManagedServerView['status'],
    }))
  }

  register(name: string, entry: McpServerRegistration): () => void {
    this.registered.set(name, entry)
    return () => {
      this.registered.delete(name)
    }
  }

  restart(name: string): Promise<void> {
    this.restarted.push(name)
    return Promise.resolve()
  }

  probe(): Promise<McpProbeResult> {
    return Promise.resolve({
      ok: true,
      serverInfo: { name: 'mock', version: '1.0.0' },
      toolNames: ['ping'],
      truncated: false,
      durationMs: 5,
      closeConfirmed: true,
    })
  }
}

async function mountFullStack(options: {
  storageBaseDir: string
  usageDbPath: string
  allowedProjectRoots?: string[]
  includeSkills?: boolean
}) {
  const ctx = new Context()
  contextsToDispose.push(ctx)
  const fibers = [
    ctx.plugin(FakeLlmRuntime),
    ctx.plugin(FakeToolsService),
    ctx.plugin(FakeWorkingDirectoryService),
    ctx.plugin(FakeMcpManagerService),
    ctx.plugin(ForgeMemoryStoreService, { storageBaseDir: options.storageBaseDir }),
    ctx.plugin(ForgeModelRouterService),
    ctx.plugin(ForgeUsageService, { dbPath: options.usageDbPath, autoRecordSessionUsage: false }),
    ctx.plugin(ForgeMcpTemplatesService),
    ctx.plugin(FakeCodeGraphService),
  ]
  if (options.includeSkills ?? true) {
    fibers.push(ctx.plugin(FakeSkillsService))
  }
  for (const fiber of fibers) await fiber.await()

  const memoryFiber = ctx.plugin(ForgeMemoryService, {
    enablePreStepContext: false,
    enableTurnEpisodes: false,
  })
  await memoryFiber.await()

  const controllerFiber = ctx.plugin(ForgeController, {
    ...(options.allowedProjectRoots !== undefined ? { allowedProjectRoots: options.allowedProjectRoots } : {}),
  })
  await controllerFiber.await()

  const subKeys = [
    'forgeCodeGraphController',
    'forgeMemoryController',
    'forgeModelRouterController',
    'forgeUsageController',
    'forgeMcpController',
  ] as const
  // Allow child plugins mounted inside ForgeController constructor to activate.
  for (let i = 0; i < 20; i += 1) {
    if (subKeys.every(k => ctx.get(k) !== undefined)) break
    await new Promise(resolve => setTimeout(resolve, 10))
  }

  return {
    ctx,
    controller: ctx.get('forgeController')!,
    codeGraphCtrl: ctx.get('forgeCodeGraphController')!,
    memoryCtrl: ctx.get('forgeMemoryController')!,
    routerCtrl: ctx.get('forgeModelRouterController')!,
    usageCtrl: ctx.get('forgeUsageController')!,
    mcpCtrl: ctx.get('forgeMcpController')!,
    codeGraph: ctx.get('forgeCodeGraph') as unknown as FakeCodeGraphService,
    skills: ctx.get('forgeSkills') as unknown as FakeSkillsService | undefined,
    memoryStore: ctx.get('forgeMemoryStore')!,
    usage: ctx.get('forgeUsage')!,
    mcpManager: ctx.get('mcpManager') as unknown as FakeMcpManagerService,
  }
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

describe('FORGE Phase 7.1 — Unified API and Shared Runtime', () => {
  it('registers all Typert @Remote namespaces over existing Cordis singletons without duplication', async () => {
    const baseDir = makeTempDir('forge-71-base-')
    const usageDir = makeTempDir('forge-71-usage-')
    const projectDir = makeTempDir('forge-71-proj-')
    const stack = await mountFullStack({
      storageBaseDir: baseDir,
      usageDbPath: join(usageDir, 'usage.sqlite'),
      allowedProjectRoots: [projectDir],
    })

    // Confirm @Remote metadata exists on all mounted controller services.
    expect(remoteMethods(stack.controller).map(m => m.exportName ?? m.method)).toContain('runtimeStatus')
    expect(remoteMethods(stack.codeGraphCtrl).map(m => m.exportName ?? m.method)).toContain('startIndex')
    expect(remoteMethods(stack.memoryCtrl).map(m => m.exportName ?? m.method)).toContain('remember')
    expect(remoteMethods(stack.routerCtrl).map(m => m.exportName ?? m.method)).toContain('route')
    expect(remoteMethods(stack.usageCtrl).map(m => m.exportName ?? m.method)).toContain('usageSummary')
    expect(remoteMethods(stack.mcpCtrl).map(m => m.exportName ?? m.method)).toContain('installTemplate')

    const status = stack.controller.runtimeStatus()
    expect(status.services.skills.available).toBe(true)
    expect(status.services.memoryStore.available).toBe(true)
    expect(status.services.codeGraph.available).toBe(true)
    expect(status.services.memory.available).toBe(true)
    expect(status.services.modelRouter.available).toBe(true)
    expect(status.services.usage.available).toBe(true)
    expect(status.services.mcpManager.available).toBe(true)
    expect(status.services.mcpTemplates.available).toBe(true)

    // Delegated Skills calls hit the single mounted ForgeSkillsService instance.
    await stack.controller.skillsSetMode({ mode: 'suggest', projectRoot: projectDir })
    expect(stack.skills?.lastMode).toBe('suggest')
    const overview = await stack.controller.skillsOverview(projectDir)
    expect(overview.projectMode).toBe('suggest')

    // Missing service returns structured forge/unavailable.
    const bareCtx = new Context()
    contextsToDispose.push(bareCtx)
    const bareFiber = bareCtx.plugin(ForgeController)
    await bareFiber.await()
    const bareCtrl = bareCtx.get('forgeController')!
    await expect(bareCtrl.skillsOverview()).rejects.toMatchObject({ code: 'forge/unavailable' })
  })

  it('validates requests, enforces project boundaries, rejects secrets, and shares project config', async () => {
    const baseDir = makeTempDir('forge-71-cfg-base-')
    const usageDir = makeTempDir('forge-71-cfg-usage-')
    const allowedDir = makeTempDir('forge-71-allowed-')
    const outsideDir = makeTempDir('forge-71-outside-')
    const stack = await mountFullStack({
      storageBaseDir: baseDir,
      usageDbPath: join(usageDir, 'usage.sqlite'),
      allowedProjectRoots: [allowedDir],
    })

    // Outside allowedProjectRoots -> forge/permission-denied.
    await expect(stack.controller.getProjectConfig({ projectRoot: outsideDir }))
      .rejects.toMatchObject({ code: 'forge/permission-denied' })

    // Non-existent directory -> forge/not-found.
    await expect(stack.controller.getProjectConfig({ projectRoot: join(allowedDir, 'missing') }))
      .rejects.toMatchObject({ code: 'forge/not-found' })

    // Invalid payload -> gateway/bad-request.
    await expect(stack.controller.updateProjectConfig({
      projectRoot: allowedDir,
      config: { version: 2 as 1 },
    })).rejects.toMatchObject({ code: 'gateway/bad-request' })

    // Plaintext secret in project config -> forge/permission-denied.
    const fakeKey = ['sk', 'projectConfigLeakSecret987654321'].join('-')
    await expect(stack.controller.updateProjectConfig({
      projectRoot: allowedDir,
      config: {
        version: 1,
        mcp: { presetPath: fakeKey },
      },
    })).rejects.toMatchObject({ code: 'forge/permission-denied' })

    // Valid config saves to .forge/project.json and propagates to live singletons.
    const saved = await stack.controller.updateProjectConfig({
      projectRoot: allowedDir,
      config: {
        version: 1,
        projectKey: 'my-proj',
        skills: { defaultRoutingMode: 'suggest' },
        budgets: { dailyLimitInr: 250, projectLimitInr: 1000, enforceHardLimit: true },
        modelRouter: {
          overrides: [{
            taskClass: 'debugging',
            provider: 'openai',
            model: 'gpt-4o',
            requireToolCalling: true,
          }],
        },
      },
    })
    expect(saved.exists).toBe(true)
    expect(stack.skills?.lastMode).toBe('suggest')
    expect(readFileSync(saved.configPath, 'utf8')).toContain('"projectKey": "my-proj"')

    // Error mapping scrubs secrets cleanly.
    const mapped = mapForgeError('mcp', new Error(`failed with ${fakeKey}`))
    expect(remoteErrorOf(mapped)?.code).toBe('forge/rejected')
    expect(mapped.message).not.toContain(fakeKey)
    expect(mapped.message).toContain('[REDACTED]')
  })

  it('supports long-running indexing jobs with coalescing, streaming progress, and cancellation', async () => {
    const baseDir = makeTempDir('forge-71-jobs-base-')
    const usageDir = makeTempDir('forge-71-jobs-usage-')
    const projectDir = makeTempDir('forge-71-jobs-proj-')
    const stack = await mountFullStack({
      storageBaseDir: baseDir,
      usageDbPath: join(usageDir, 'usage.sqlite'),
      allowedProjectRoots: [projectDir],
    })

    let abortedBySignal = false
    const gate = Promise.withResolvers<undefined>()
    stack.codeGraph.onIndex = async (rootDir, options) => {
      await new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
          abortedBySignal = true
          reject(new Error('ABORT_ERR'))
        }
        options?.signal?.addEventListener('abort', onAbort, { once: true })
        void gate.promise.then(() => {
          options?.signal?.removeEventListener('abort', onAbort)
          resolve()
        })
      })
      return {
        projectId: rootDir,
        jobId: 'long-job',
        filesScanned: 5,
        filesAdded: 5,
        filesModified: 0,
        filesRenamed: 0,
        filesDeleted: 0,
        filesSkippedUnchanged: 0,
        filesWithParseErrors: 0,
        symbolsWritten: 10,
        relationshipsWritten: 6,
        interruptedJobsRecovered: 0,
        durationMs: 50,
      }
    }

    const job1 = stack.codeGraphCtrl.startIndex({ projectRoot: projectDir })
    const job2 = stack.codeGraphCtrl.startIndex({ projectRoot: projectDir })
    // Coalesces duplicate non-forced indexing jobs for the same project.
    expect(job2.jobId).toBe(job1.jobId)
    expect(stack.codeGraph.indexCalls).toBe(1)

    const streamAbort = new AbortController()
    const snapshots: ForgeIndexJobView[][] = []
    const reader = (async () => {
      for await (const frame of stack.controller.watchIndexJobs(projectDir, streamAbort.signal)) {
        snapshots.push(frame)
        if (frame.some(j => j.jobId === job1.jobId && j.status === 'cancelled')) {
          streamAbort.abort()
          break
        }
      }
    })()

    await new Promise(resolve => setTimeout(resolve, 20))
    const cancelRes = stack.controller.cancelIndexJob(job1.jobId)
    expect(cancelRes.cancelled).toBe(true)
    expect(cancelRes.status).toBe('cancelled')

    await reader
    const settled = await stack.controller.jobs.waitFor(job1.jobId)
    expect(settled.status).toBe('cancelled')
    expect(abortedBySignal).toBe(true)
    expect(snapshots.length).toBeGreaterThanOrEqual(2)
    gate.resolve(undefined)
  })

  it('handles shared SQLite WAL memory concurrency across Desktop/Web/CLI style callers', async () => {
    const baseDir = makeTempDir('forge-71-db-base-')
    const usageA = makeTempDir('forge-71-db-usage-a-')
    const usageB = makeTempDir('forge-71-db-usage-b-')
    const projectDir = makeTempDir('forge-71-db-proj-')

    const clientA = await mountFullStack({
      storageBaseDir: baseDir,
      usageDbPath: join(usageA, 'usage.sqlite'),
      allowedProjectRoots: [projectDir],
    })
    const clientB = await mountFullStack({
      storageBaseDir: baseDir,
      usageDbPath: join(usageB, 'usage.sqlite'),
      allowedProjectRoots: [projectDir],
    })

    // Concurrent writes from two independent runtimes into the SAME per-project memory.sqlite.
    const writes = await Promise.all([
      clientA.memoryCtrl.remember({
        projectRoot: projectDir,
        category: 'decision',
        title: 'Use SQLite WAL mode',
        content: 'Enable WAL mode so Web, Desktop, and CLI share project memory safely.',
        evidence: [{
          sourceType: 'user',
          sourceRef: 'user:decision-wal',
          excerpt: 'Use SQLite WAL mode for concurrent access.',
        }],
      }),
      clientB.memoryCtrl.remember({
        projectRoot: projectDir,
        category: 'semantic',
        title: 'Unified Typert Remote API',
        content: 'All FORGE subsystems are exposed through Typert @Remote namespaces.',
        evidence: [{
          sourceType: 'user',
          sourceRef: 'user:decision-typert',
          excerpt: 'Expose capabilities using Typert @Remote.',
        }],
      }),
    ])
    expect(writes.length).toBe(2)

    const statsA = await clientA.memoryCtrl.stats({ projectRoot: projectDir })
    const statsB = await clientB.memoryCtrl.stats({ projectRoot: projectDir })
    expect(statsA.projectId).toBe(statsB.projectId)
    expect(statsA.memory.activeEntries).toBe(2)
    expect(statsB.memory.activeEntries).toBe(2)

    const searchFromB = await clientB.memoryCtrl.search({
      projectRoot: projectDir,
      query: 'SQLite WAL mode',
    })
    expect(searchFromB.items.some(item => item.title.includes('SQLite WAL'))).toBe(true)
  })

  it('delegates usage, model router, MCP operations, and coordinates clean shutdown', async () => {
    const baseDir = makeTempDir('forge-71-ops-base-')
    const usageDir = makeTempDir('forge-71-ops-usage-')
    const projectDir = makeTempDir('forge-71-ops-proj-')
    const stack = await mountFullStack({
      storageBaseDir: baseDir,
      usageDbPath: join(usageDir, 'usage.sqlite'),
      allowedProjectRoots: [projectDir],
    })

    // Usage API + live alert stream
    await stack.usageCtrl.setExchangeRates({ ratesToInr: { USD: 84, INR: 1 }, source: 'test' })
    await stack.usageCtrl.setPricingRules([{
      provider: 'openai',
      model: 'test-model',
      unit: 'per_1m_tokens',
      inputRate: 1,
      outputRate: 2,
      currency: 'USD',
    }])
    await stack.usageCtrl.setBudgets({ dailyLimitInr: 100 })
    const recorded = await stack.usageCtrl.recordUsage({
      requestKey: 'req-1',
      provider: 'openai',
      model: 'test-model',
      promptTokens: 1000,
      completionTokens: 500,
      projectId: projectDir,
    })
    expect(recorded.deduplicated).toBe(false)
    const summary = stack.usageCtrl.usageSummary({ projectId: projectDir })
    expect(summary.totalRequests).toBe(1)

    // Model Router API
    const cls = stack.routerCtrl.classifyTask({ prompt: 'Fix the failing unit test crash', hasTools: true })
    expect(cls).toBe('debugging')

    // MCP API over ctx.mcpManager
    const templates = stack.mcpCtrl.listTemplates()
    expect(templates.length).toBeGreaterThan(0)
    const installed = await stack.mcpCtrl.installTemplate({
      projectKey: 'proj-ops',
      templateId: 'custom-http',
      serverName: 'docs',
      parameters: { url: 'https://docs.example.com/mcp' },
      projectRoot: projectDir,
    })
    expect(installed.registered).toBe(true)
    const health = await stack.mcpCtrl.checkHealth({ projectKey: 'proj-ops', serverName: 'docs' })
    expect(health.ok).toBe(true)
    await stack.mcpCtrl.restartServer({ projectKey: 'proj-ops', serverName: 'docs' })
    expect(stack.mcpManager.restarted).toEqual(['proj-ops__docs'])

    // Coordinated shutdown disposes MCP, Code Graph workers, and SQLite memory stores.
    await stack.memoryStore.openProject(projectDir)
    const shutdown = await stack.controller.shutdown()
    expect(shutdown.mcpDisposed).toBe(true)
    expect(shutdown.codeGraphDisposed).toBe(true)
    expect(shutdown.memoryStoreClosed).toBe(true)
    expect(stack.codeGraph.disposed).toBe(true)
    expect(stack.mcpManager.registered.size).toBe(0)
  })
})

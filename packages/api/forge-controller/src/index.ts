/**
 * `@deepseek-ai/dsh-api-forge-controller` — Unified Typert `@Remote` API and
 * shared runtime coordinator for FORGE Phase 7.1.
 *
 * Strictly reuses existing Cordis singleton services across Desktop, Web, and CLI:
 * - `ctx.forgeSkills` (owns its existing `forgeSkills` Remote namespace)
 * - `ctx.forgeMemoryStore`
 * - `ctx.forgeCodeGraph`
 * - `ctx.forgeMemory`
 * - `ctx.forgeModelRouter`
 * - `ctx.forgeUsage`
 * - `ctx.mcpManager`
 * - `ctx.forgeMcpTemplates`
 *
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import { Context } from '@deepseek-ai/cordis'
import type { ForgeSkillsOverview, SkillRoutingMode, SkillSearchResult } from '@deepseek-ai/dsh-forge-skills'
import z from '@deepseek-ai/schemastery'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z as zod } from 'zod'
import { ForgeCodeGraphController } from './controllers/code-graph.ts'
import { ForgeMcpController } from './controllers/mcp.ts'
import { ForgeMemoryController } from './controllers/memory.ts'
import { ForgeModelRouterController } from './controllers/model-router.ts'
import { ForgeUsageController } from './controllers/usage.ts'
import { runForgeAction, unavailableServiceError } from './errors.ts'
import { ForgeIndexJobManager } from './index-jobs.ts'
import { PROJECT_CONFIG_REL_PATH, forgeProjectConfigSchema, readProjectConfig, writeProjectConfig } from './project-config.ts'
import type {
  ForgeIndexJobView,
  ForgeProjectConfig,
  ForgeProjectConfigView,
  ForgeProjectRootRequest,
  ForgeRuntimeStatus,
  ForgeSaveProjectConfigRequest,
  ForgeShutdownResult,
  ForgeSkillsSearchRequest,
  ForgeSkillsSetModeRequest,
  ForgeStartIndexJobRequest,
} from './types.ts'
import { canonicalizeDirectoryPath, parseRequest, resolveAuthorizedProjectRoot } from './validation.ts'

export type * from './types.ts'
export { ForgeCodeGraphController } from './controllers/code-graph.ts'
export { ForgeMemoryController } from './controllers/memory.ts'
export { ForgeModelRouterController } from './controllers/model-router.ts'
export { ForgeUsageController } from './controllers/usage.ts'
export { ForgeMcpController } from './controllers/mcp.ts'
export { ForgeIndexJobManager } from './index-jobs.ts'
export { PROJECT_CONFIG_REL_PATH, forgeProjectConfigSchema, readProjectConfig, writeProjectConfig }
export { mapForgeError, runForgeAction, unavailableServiceError } from './errors.ts'
export { canonicalizeDirectoryPath, parseRequest, resolveAuthorizedProjectRoot } from './validation.ts'

/** Plugin configuration for {@link ForgeController}. */
export interface Config {
  /** Optional allowlist of directory roots accessible through Remote APIs. */
  allowedProjectRoots?: string[]
}

const projectRootSchema = zod.object({
  projectRoot: zod.string().min(1),
})

const saveProjectConfigSchema = zod.object({
  projectRoot: zod.string().min(1),
  config: forgeProjectConfigSchema,
})

const skillsSearchSchema = zod.object({
  query: zod.string().min(1),
  limit: zod.number().int().positive().max(100).optional(),
  includeDisabled: zod.boolean().optional(),
})

const skillsModeSchema = zod.object({
  mode: zod.enum(['off', 'suggest', 'auto']),
  projectRoot: zod.string().min(1).optional(),
})

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeController: ForgeController
    forgeCodeGraphController: ForgeCodeGraphController
    forgeMemoryController: ForgeMemoryController
    forgeModelRouterController: ForgeModelRouterController
    forgeUsageController: ForgeUsageController
    forgeMcpController: ForgeMcpController
  }
}

/**
 * Host Remote owner backing the `forge` namespace and mounting non-duplicating
 * child controllers for Code Graph, Memory, Model Router, Usage, and MCP.
 */
export class ForgeController extends TypertRemoteService {
  static readonly inject: readonly string[] = []

  static readonly Config: z<Config> = z.object({
    allowedProjectRoots: z.array(z.string()),
  })

  readonly jobs: ForgeIndexJobManager
  private readonly allowedProjectRoots: readonly string[]

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeController', { namespace: 'forge' })
    this.allowedProjectRoots = (config.allowedProjectRoots ?? []).map(canonicalizeDirectoryPath)
    this.jobs = new ForgeIndexJobManager(ctx)

    // Mount child Remote controllers delegating strictly to existing Cordis singletons.
    // Note: ForgeSkillsService already owns the `forgeSkills` Remote namespace.
    ctx.plugin(ForgeCodeGraphController, {
      jobs: this.jobs,
      allowedProjectRoots: this.allowedProjectRoots,
    })
    ctx.plugin(ForgeMemoryController, this.allowedProjectRoots)
    ctx.plugin(ForgeModelRouterController)
    ctx.plugin(ForgeUsageController)
    ctx.plugin(ForgeMcpController, this.allowedProjectRoots)

    ctx.effect(() => async () => {
      await this.shutdown()
    }, 'forge-controller.shutdown')
  }

  /** Inspect live availability of all shared FORGE Cordis singletons and active jobs. */
  @Remote('runtimeStatus')
  runtimeStatus(): ForgeRuntimeStatus {
    return {
      timestamp: Date.now(),
      services: {
        skills: { available: this.ctx.get('forgeSkills') !== undefined, serviceKey: 'forgeSkills' },
        memoryStore: { available: this.ctx.get('forgeMemoryStore') !== undefined, serviceKey: 'forgeMemoryStore' },
        codeGraph: { available: this.ctx.get('forgeCodeGraph') !== undefined, serviceKey: 'forgeCodeGraph' },
        memory: { available: this.ctx.get('forgeMemory') !== undefined, serviceKey: 'forgeMemory' },
        modelRouter: { available: this.ctx.get('forgeModelRouter') !== undefined, serviceKey: 'forgeModelRouter' },
        usage: { available: this.ctx.get('forgeUsage') !== undefined, serviceKey: 'forgeUsage' },
        mcpManager: { available: this.ctx.get('mcpManager') !== undefined, serviceKey: 'mcpManager' },
        mcpTemplates: { available: this.ctx.get('forgeMcpTemplates') !== undefined, serviceKey: 'forgeMcpTemplates' },
      },
      activeIndexJobs: this.jobs.activeCount,
      allowedProjectRoots: [...this.allowedProjectRoots],
    }
  }

  /** Read shared non-secret project configuration from `<projectRoot>/.forge/project.json`. */
  @Remote('getProjectConfig')
  getProjectConfig(request: ForgeProjectRootRequest): Promise<ForgeProjectConfigView> {
    return runForgeAction('project-config', async () => {
      const input = parseRequest(projectRootSchema, request, 'forge.getProjectConfig')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return readProjectConfig(this.ctx, root)
    })
  }

  /** Validate, persist, and propagate shared project configuration without secrets. */
  @Remote('updateProjectConfig')
  updateProjectConfig(request: ForgeSaveProjectConfigRequest): Promise<ForgeProjectConfigView> {
    return runForgeAction('project-config', async () => {
      const input = parseRequest(saveProjectConfigSchema, request, 'forge.updateProjectConfig')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return writeProjectConfig(this.ctx, root, input.config as ForgeProjectConfig)
    })
  }

  /** Start or coalesce a long-running indexing job for `projectRoot`. */
  @Remote('startIndexJob')
  startIndexJob(request: ForgeStartIndexJobRequest): ForgeIndexJobView {
    const input = parseRequest(
      zod.object({
        projectRoot: zod.string().min(1),
        forceFullReindex: zod.boolean().optional(),
        maxFileSizeBytes: zod.number().int().positive().max(16 * 1024 * 1024).optional(),
        extraIgnoredDirs: zod.array(zod.string().min(1)).optional(),
      }),
      request,
      'forge.startIndexJob',
    )
    const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
    const store = this.ctx.get('forgeMemoryStore')
    const projectId = store ? store.resolveIdentity(root).projectId : root
    return this.jobs.start({
      projectRoot: root,
      projectId,
      ...(input.forceFullReindex !== undefined ? { forceFullReindex: input.forceFullReindex } : {}),
      ...(input.maxFileSizeBytes !== undefined ? { maxFileSizeBytes: input.maxFileSizeBytes } : {}),
      ...(input.extraIgnoredDirs !== undefined ? { extraIgnoredDirs: input.extraIgnoredDirs } : {}),
    })
  }

  /** Cancel an in-flight indexing job by id. */
  @Remote('cancelIndexJob')
  cancelIndexJob(jobId: string): { jobId: string; cancelled: boolean; status: ForgeIndexJobView['status'] } {
    const id = parseRequest(zod.string().min(1), jobId, 'forge.cancelIndexJob')
    return this.jobs.cancel(id)
  }

  /** Get one indexing job snapshot. */
  @Remote('getIndexJob')
  getIndexJob(jobId: string): ForgeIndexJobView | undefined {
    const id = parseRequest(zod.string().min(1), jobId, 'forge.getIndexJob')
    return this.jobs.get(id)
  }

  /** List indexing jobs, optionally filtered by authorized `projectRoot`. */
  @Remote('listIndexJobs')
  listIndexJobs(projectRoot?: string): ForgeIndexJobView[] {
    if (!projectRoot) return this.jobs.list()
    const root = resolveAuthorizedProjectRoot(projectRoot, this.allowedProjectRoots)
    const store = this.ctx.get('forgeMemoryStore')
    return this.jobs.list(store ? store.resolveIdentity(root).projectId : root)
  }

  /** Stream live indexing job progress snapshots. */
  @Remote({ mode: 'stream' })
  async *watchIndexJobs(projectRoot: string | undefined, signal: AbortSignal): AsyncIterable<ForgeIndexJobView[]> {
    const projectId = projectRoot
      ? (() => {
        const root = resolveAuthorizedProjectRoot(projectRoot, this.allowedProjectRoots)
        const store = this.ctx.get('forgeMemoryStore')
        return store ? store.resolveIdentity(root).projectId : root
      })()
      : undefined
    yield* this.jobs.watch(signal, projectId)
  }

  /** Delegate Skills overview read to existing `ctx.forgeSkills` singleton (no duplicate service). */
  @Remote('skillsOverview')
  skillsOverview(projectRoot?: string): Promise<ForgeSkillsOverview> {
    return runForgeAction('skills', async () => {
      const skills = this.ctx.get('forgeSkills')
      if (!skills) throw unavailableServiceError('forgeSkills')
      const root = projectRoot !== undefined
        ? resolveAuthorizedProjectRoot(projectRoot, this.allowedProjectRoots)
        : undefined
      return skills.overview(root)
    })
  }

  /** Delegate Skills search to existing `ctx.forgeSkills` singleton. */
  @Remote('skillsSearch')
  skillsSearch(request: ForgeSkillsSearchRequest): Promise<SkillSearchResult[]> {
    return runForgeAction('skills', async () => {
      const skills = this.ctx.get('forgeSkills')
      if (!skills) throw unavailableServiceError('forgeSkills')
      const input = parseRequest(skillsSearchSchema, request, 'forge.skillsSearch')
      return skills.search(input.query, input.limit, input.includeDisabled)
    })
  }

  /** Delegate Skills routing mode update to existing `ctx.forgeSkills` singleton. */
  @Remote('skillsSetMode')
  skillsSetMode(request: ForgeSkillsSetModeRequest): Promise<SkillRoutingMode> {
    return runForgeAction('skills', async () => {
      const skills = this.ctx.get('forgeSkills')
      if (!skills) throw unavailableServiceError('forgeSkills')
      const input = parseRequest(skillsModeSchema, request, 'forge.skillsSetMode')
      const root = input.projectRoot !== undefined
        ? resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
        : undefined
      return skills.setMode(input.mode, root)
    })
  }

  /**
   * Coordinate clean shutdown of active indexing jobs, MCP registrations,
   * Code Graph workers/watchers, and per-project SQLite connections.
   */
  async shutdown(): Promise<ForgeShutdownResult> {
    const cancelledJobs = await this.jobs.disposeAll()

    let mcpDisposed = false
    const mcpTemplates = this.ctx.get('forgeMcpTemplates')
    if (mcpTemplates) {
      mcpTemplates.disposeAll()
      mcpDisposed = true
    }

    let codeGraphDisposed = false
    const codeGraph = this.ctx.get('forgeCodeGraph')
    if (codeGraph) {
      await codeGraph.disposeAll()
      codeGraphDisposed = true
    }

    let memoryStoreClosed = false
    const memoryStore = this.ctx.get('forgeMemoryStore')
    if (memoryStore) {
      await memoryStore.closeAll()
      memoryStoreClosed = true
    }

    return {
      cancelledJobs,
      mcpDisposed,
      codeGraphDisposed,
      memoryStoreClosed,
    }
  }
}

export default ForgeController

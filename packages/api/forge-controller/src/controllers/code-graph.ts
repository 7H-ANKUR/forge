/**
 * Typert `@Remote` controller for `forgeCodeGraph` backed strictly by the
 * shared `ctx.forgeCodeGraph` singleton.
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  ArchitectureSummary,
  DependencyCycle,
  DependencyQueryResult,
  FoundSymbolItem,
  GraphPathResult,
  ImpactQueryResult,
  ModuleBoundarySummary,
} from '@deepseek-ai/dsh-forge-code-graph'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { runForgeAction, unavailableServiceError } from '../errors.ts'
import type { ForgeIndexJobManager } from '../index-jobs.ts'
import type {
  ForgeGraphBoundariesRequest,
  ForgeGraphCyclesRequest,
  ForgeGraphFindSymbolsRequest,
  ForgeGraphPathRequest,
  ForgeGraphTraversalRequest,
  ForgeIndexJobView,
  ForgeProjectRootRequest,
  ForgeStartIndexJobRequest,
} from '../types.ts'
import { parseRequest, resolveAuthorizedProjectRoot } from '../validation.ts'

const projectRootSchema = z.object({
  projectRoot: z.string().min(1),
})

const startIndexSchema = z.object({
  projectRoot: z.string().min(1),
  forceFullReindex: z.boolean().optional(),
  maxFileSizeBytes: z.number().int().positive().max(16 * 1024 * 1024).optional(),
  extraIgnoredDirs: z.array(z.string().min(1)).optional(),
})

const findSymbolsSchema = z.object({
  projectRoot: z.string().min(1),
  query: z.string().optional(),
  kind: z.string().optional(),
  language: z.string().optional(),
  filePath: z.string().optional(),
  exportedOnly: z.boolean().optional(),
  limit: z.number().int().positive().max(500).optional(),
})

const traversalSchema = z.object({
  projectRoot: z.string().min(1),
  target: z.string().min(1),
  maxDepth: z.number().int().positive().max(10).optional(),
  limit: z.number().int().positive().max(500).optional(),
  includeInferred: z.boolean().optional(),
})

const pathSchema = z.object({
  projectRoot: z.string().min(1),
  fromTarget: z.string().min(1),
  toTarget: z.string().min(1),
  maxDepth: z.number().int().positive().max(12).optional(),
  directed: z.boolean().optional(),
})

const boundariesSchema = z.object({
  projectRoot: z.string().min(1),
  limit: z.number().int().positive().max(100).optional(),
})

const cyclesSchema = z.object({
  projectRoot: z.string().min(1),
  maxDepth: z.number().int().positive().max(10).optional(),
  limit: z.number().int().positive().max(100).optional(),
})

export interface ForgeCodeGraphControllerOptions {
  jobs: ForgeIndexJobManager
  allowedProjectRoots: readonly string[]
}

/** Remote controller exposing `forgeCodeGraph` over the existing singleton service. */
export class ForgeCodeGraphController extends TypertRemoteService {
  private readonly jobs: ForgeIndexJobManager
  private readonly allowedProjectRoots: readonly string[]

  constructor(ctx: Context, options: ForgeCodeGraphControllerOptions) {
    super(ctx, 'forgeCodeGraphController', { namespace: 'forgeCodeGraph' })
    this.jobs = options.jobs
    this.allowedProjectRoots = options.allowedProjectRoots
  }

  private requireService() {
    const service = this.ctx.get('forgeCodeGraph')
    if (!service) throw unavailableServiceError('forgeCodeGraph')
    return service
  }

  private projectIdFor(root: string): string {
    const store = this.ctx.get('forgeMemoryStore')
    return store ? store.resolveIdentity(root).projectId : root
  }

  @Remote('startIndex')
  startIndex(request: ForgeStartIndexJobRequest): ForgeIndexJobView {
    const input = parseRequest(startIndexSchema, request, 'forgeCodeGraph.startIndex')
    const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
    const projectId = this.projectIdFor(root)
    return this.jobs.start({
      projectRoot: root,
      projectId,
      ...(input.forceFullReindex !== undefined ? { forceFullReindex: input.forceFullReindex } : {}),
      ...(input.maxFileSizeBytes !== undefined ? { maxFileSizeBytes: input.maxFileSizeBytes } : {}),
      ...(input.extraIgnoredDirs !== undefined ? { extraIgnoredDirs: input.extraIgnoredDirs } : {}),
    })
  }

  @Remote('cancelIndex')
  cancelIndex(jobId: string): { jobId: string; cancelled: boolean; status: ForgeIndexJobView['status'] } {
    const id = parseRequest(z.string().min(1), jobId, 'forgeCodeGraph.cancelIndex')
    return this.jobs.cancel(id)
  }

  @Remote('listJobs')
  listJobs(projectRoot?: string): ForgeIndexJobView[] {
    if (!projectRoot) return this.jobs.list()
    const root = resolveAuthorizedProjectRoot(projectRoot, this.allowedProjectRoots)
    return this.jobs.list(this.projectIdFor(root))
  }

  @Remote({ mode: 'stream' })
  async *watchJobs(projectRoot: string | undefined, signal: AbortSignal): AsyncIterable<ForgeIndexJobView[]> {
    const projectId = projectRoot
      ? this.projectIdFor(resolveAuthorizedProjectRoot(projectRoot, this.allowedProjectRoots))
      : undefined
    yield* this.jobs.watch(signal, projectId)
  }

  @Remote('findSymbols')
  findSymbols(request: ForgeGraphFindSymbolsRequest): Promise<FoundSymbolItem[]> {
    return runForgeAction('code-graph', async () => {
      const input = parseRequest(findSymbolsSchema, request, 'forgeCodeGraph.findSymbols')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      const service = this.requireService()
      return service.findSymbols(root, {
        query: input.query ?? '',
        ...(input.kind !== undefined ? { symbolType: input.kind as never } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.exportedOnly !== undefined ? { exportedOnly: input.exportedOnly } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      })
    })
  }

  @Remote('queryDeps')
  queryDeps(request: ForgeGraphTraversalRequest): Promise<DependencyQueryResult> {
    return runForgeAction('code-graph', async () => {
      const input = parseRequest(traversalSchema, request, 'forgeCodeGraph.queryDeps')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireService().queryDeps(root, input.target, {
        ...(input.maxDepth !== undefined ? { maxDepth: input.maxDepth } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
        ...(input.includeInferred !== undefined ? { includeInferred: input.includeInferred } : {}),
      })
    })
  }

  @Remote('queryImpact')
  queryImpact(request: ForgeGraphTraversalRequest): Promise<ImpactQueryResult> {
    return runForgeAction('code-graph', async () => {
      const input = parseRequest(traversalSchema, request, 'forgeCodeGraph.queryImpact')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireService().queryImpact(root, input.target, {
        ...(input.maxDepth !== undefined ? { maxDepth: input.maxDepth } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
        ...(input.includeInferred !== undefined ? { includeInferred: input.includeInferred } : {}),
      })
    })
  }

  @Remote('queryPath')
  queryPath(request: ForgeGraphPathRequest): Promise<GraphPathResult> {
    return runForgeAction('code-graph', async () => {
      const input = parseRequest(pathSchema, request, 'forgeCodeGraph.queryPath')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireService().queryPath(root, input.fromTarget, input.toTarget, {
        ...(input.maxDepth !== undefined ? { maxDepth: input.maxDepth } : {}),
        ...(input.directed !== undefined ? { directed: input.directed } : {}),
      })
    })
  }

  @Remote('queryBoundaries')
  queryBoundaries(request: ForgeGraphBoundariesRequest): Promise<ModuleBoundarySummary[]> {
    return runForgeAction('code-graph', async () => {
      const input = parseRequest(boundariesSchema, request, 'forgeCodeGraph.queryBoundaries')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireService().queryBoundaries(root, input.limit)
    })
  }

  @Remote('detectCycles')
  detectCycles(request: ForgeGraphCyclesRequest): Promise<DependencyCycle[]> {
    return runForgeAction('code-graph', async () => {
      const input = parseRequest(cyclesSchema, request, 'forgeCodeGraph.detectCycles')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireService().detectCycles(root, input.maxDepth, input.limit)
    })
  }

  @Remote('architectureSummary')
  architectureSummary(request: ForgeProjectRootRequest): Promise<ArchitectureSummary> {
    return runForgeAction('code-graph', async () => {
      const input = parseRequest(projectRootSchema, request, 'forgeCodeGraph.architectureSummary')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireService().architectureSummary(root)
    })
  }
}

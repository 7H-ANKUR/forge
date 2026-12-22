/**
 * Typert `@Remote` controller for `forgeMemory` backed strictly by the shared
 * `ctx.forgeMemory` and `ctx.forgeMemoryStore` singletons.
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import type { Context } from '@deepseek-ai/cordis'
import type { CleanupReport, ReconciliationReport } from '@deepseek-ai/dsh-forge-memory'
import type {
  HybridMemoryRetrievalResult,
  ProjectMemoryStats,
  RecordMemoryResult,
} from '@deepseek-ai/dsh-forge-memory-store'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { runForgeAction, unavailableServiceError } from '../errors.ts'
import type {
  ForgeMemoryCleanupRequest,
  ForgeMemoryForgetRequest,
  ForgeMemoryRememberRequest,
  ForgeMemorySearchRequest,
  ForgeProjectRootRequest,
} from '../types.ts'
import { parseRequest, resolveAuthorizedProjectRoot } from '../validation.ts'

const evidenceSchema = z.object({
  sourceType: z.enum(['file', 'commit', 'event', 'user']),
  sourceRef: z.string().min(1),
  excerpt: z.string().min(1),
  symbolName: z.string().optional(),
  lineStart: z.number().int().positive().optional(),
  lineEnd: z.number().int().positive().optional(),
})

const rememberSchema = z.object({
  projectRoot: z.string().min(1),
  agentId: z.string().min(1).default('remote-api'),
  turn: z.number().int().nonnegative().nullable().default(null),
  category: z.enum(['semantic', 'decision', 'episodic']),
  title: z.string().min(1),
  content: z.string().min(1),
  summary: z.string().optional(),
  scopeKey: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  tags: z.array(z.string()).optional(),
  evidence: z.array(evidenceSchema).min(1),
  mergeEvidenceOnDuplicate: z.boolean().optional(),
})

const searchSchema = z.object({
  projectRoot: z.string().min(1),
  query: z.string(),
  category: z.enum(['semantic', 'decision', 'episodic']).optional(),
  seedFiles: z.array(z.string()).optional(),
  seedSymbols: z.array(z.string()).optional(),
  maxGraphDepth: z.number().int().min(0).max(2).optional(),
  limit: z.number().int().positive().max(100).optional(),
  minConfidence: z.number().min(0).max(1).optional(),
  includeStale: z.boolean().optional(),
  memoryTokenBudget: z.number().int().positive().max(4000).optional(),
})

const forgetSchema = z.object({
  projectRoot: z.string().min(1),
  memoryId: z.string().min(1),
  reason: z.string().min(1),
  mode: z.enum(['invalidate', 'delete']),
})

const cleanupSchema = z.object({
  projectRoot: z.string().min(1),
  maxInactiveAgeDays: z.number().int().positive().optional(),
})

const projectRootSchema = z.object({
  projectRoot: z.string().min(1),
})

/** Remote controller exposing `forgeMemory` over the existing singleton service. */
export class ForgeMemoryController extends TypertRemoteService {
  constructor(ctx: Context, private readonly allowedProjectRoots: readonly string[]) {
    super(ctx, 'forgeMemoryController', { namespace: 'forgeMemory' })
  }

  private requireMemory() {
    const service = this.ctx.get('forgeMemory')
    if (!service) throw unavailableServiceError('forgeMemory')
    return service
  }

  private requireStore() {
    const store = this.ctx.get('forgeMemoryStore')
    if (!store) throw unavailableServiceError('forgeMemoryStore')
    return store
  }

  @Remote('remember')
  remember(request: ForgeMemoryRememberRequest): Promise<RecordMemoryResult> {
    return runForgeAction('memory', async () => {
      const input = parseRequest(rememberSchema, request, 'forgeMemory.remember')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireMemory().remember(root, input.agentId, input.turn, {
        category: input.category,
        title: input.title,
        content: input.content,
        evidence: input.evidence.map(ev => ({
          sourceType: ev.sourceType,
          sourceRef: ev.sourceRef,
          excerpt: ev.excerpt,
          ...(ev.symbolName !== undefined ? { symbolName: ev.symbolName } : {}),
          ...(ev.lineStart !== undefined ? { lineStart: ev.lineStart } : {}),
          ...(ev.lineEnd !== undefined ? { lineEnd: ev.lineEnd } : {}),
        })),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.scopeKey !== undefined ? { scopeKey: input.scopeKey } : {}),
        ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
        ...(input.mergeEvidenceOnDuplicate !== undefined
          ? { mergeEvidenceOnDuplicate: input.mergeEvidenceOnDuplicate }
          : {}),
      })
    })
  }

  @Remote('search')
  search(request: ForgeMemorySearchRequest): Promise<HybridMemoryRetrievalResult> {
    return runForgeAction('memory', async () => {
      const input = parseRequest(searchSchema, request, 'forgeMemory.search')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireMemory().search(root, {
        query: input.query,
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.seedFiles !== undefined ? { seedFiles: input.seedFiles } : {}),
        ...(input.seedSymbols !== undefined ? { seedSymbols: input.seedSymbols } : {}),
        ...(input.maxGraphDepth !== undefined ? { maxGraphDepth: input.maxGraphDepth } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
        ...(input.minConfidence !== undefined ? { minConfidence: input.minConfidence } : {}),
        ...(input.includeStale !== undefined ? { includeStale: input.includeStale } : {}),
        ...(input.memoryTokenBudget !== undefined ? { memoryTokenBudget: input.memoryTokenBudget } : {}),
      })
    })
  }

  @Remote('forget')
  forget(
    request: ForgeMemoryForgetRequest,
  ): Promise<{ memoryId: string; mode: 'invalidate' | 'delete'; changed: boolean; validityStatus?: string }> {
    return runForgeAction('memory', async () => {
      const input = parseRequest(forgetSchema, request, 'forgeMemory.forget')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireMemory().forget(root, {
        memoryId: input.memoryId,
        reason: input.reason,
        mode: input.mode,
      })
    })
  }

  @Remote('reconcile')
  reconcile(request: ForgeProjectRootRequest): Promise<ReconciliationReport> {
    return runForgeAction('memory', async () => {
      const input = parseRequest(projectRootSchema, request, 'forgeMemory.reconcile')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireMemory().reconcileProject(root)
    })
  }

  @Remote('cleanup')
  cleanup(request: ForgeMemoryCleanupRequest): Promise<CleanupReport> {
    return runForgeAction('memory', async () => {
      const input = parseRequest(cleanupSchema, request, 'forgeMemory.cleanup')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      return this.requireMemory().cleanupProject(root, {
        ...(input.maxInactiveAgeDays !== undefined ? { maxInactiveAgeDays: input.maxInactiveAgeDays } : {}),
      })
    })
  }

  @Remote('stats')
  stats(request: ForgeProjectRootRequest): Promise<{
    projectId: string
    fileCount: number
    symbolCount: number
    relationshipCount: number
    memory: ProjectMemoryStats
  }> {
    return runForgeAction('memory', async () => {
      const input = parseRequest(projectRootSchema, request, 'forgeMemory.stats')
      const root = resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
      const storeService = this.requireStore()
      const store = await storeService.openProject(root)
      const repo = await storeService.openMemoryRepository(root)
      const graphStats = store.getStats()
      return {
        projectId: store.identity.projectId,
        fileCount: graphStats.fileCount,
        symbolCount: graphStats.symbolCount,
        relationshipCount: graphStats.relationshipCount,
        memory: repo.getMemoryStats(),
      }
    })
  }
}

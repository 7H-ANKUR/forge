/**
 * FORGE Persistent Project Memory Cordis service (`ctx.forgeMemory`).
 *
 * Registers `memory_remember`, `memory_search`, and `memory_forget` on `ctx.tools`,
 * enforces approval gates for sensitive/ambiguous writes via `tools/pre-execute`,
 * injects bounded evidence-backed `<forge_project_memory>` at `agent/pre-step`,
 * and records deterministic episodic turn summaries at `agent/turn-stopping`.
 *
 * @module @deepseek-ai/dsh-forge-memory
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import {
  DEFAULT_COMBINED_TOKEN_BUDGET,
  DEFAULT_MEMORY_TOKEN_BUDGET,
  ForgeMemoryStoreError,
  ProjectMemoryRepository,
  retrieveHybridMemories,
  type HybridMemoryRetrievalResult,
  type MemoryCategory,
  type MemoryEvidenceInput,
  type RecordMemoryResult,
} from '@deepseek-ai/dsh-forge-memory-store'
import { registerMemoryCommands } from './commands.ts'
import { registerTurnEpisodeRecorder, type TurnEpisodePayload } from './episodes.ts'
import { assessMemoryToolApproval } from './policy.ts'
import { registerMemoryPostExecute } from './post-execute.ts'
import { registerMemoryPreStep } from './pre-step.ts'
import {
  cleanupAndDeduplicateMemories,
  reconcileProjectMemories,
  validateMemoriesForPaths,
  type CleanupOptions,
  type CleanupReport,
  type ReconciliationOptions,
  type ReconciliationReport,
} from './staleness.ts'
import { registerMemoryTools } from './tools.ts'

export { assessMemoryToolApproval, assertNoPolicyOverride, sanitizeMemoryTextForPrompt } from './policy.ts'
export { buildTurnEpisodeFromSummary, registerTurnEpisodeRecorder, type TurnEpisodePayload } from './episodes.ts'
export { registerMemoryCommands } from './commands.ts'
export { registerMemoryPostExecute } from './post-execute.ts'
export { registerMemoryPreStep } from './pre-step.ts'
export {
  cleanupAndDeduplicateMemories,
  collectGitChangeSnapshot,
  computeSafeFileHash,
  reconcileProjectMemories,
  validateMemoriesForPaths,
  type CleanupOptions,
  type CleanupReport,
  type GitChangeSnapshot,
  type ReconciliationOptions,
  type ReconciliationReport,
} from './staleness.ts'
export { registerMemoryTools } from './tools.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeMemory: ForgeMemoryService
  }
}

/** Plugin configuration for `forge-memory`. */
export interface Config {
  /** Enable bounded project memory injection at `agent/pre-step` (default true). */
  enablePreStepContext?: boolean
  /** Enable deterministic episodic turn capture at `agent/turn-stopping` (default true). */
  enableTurnEpisodes?: boolean
  /** Hard token budget for `<forge_project_memory>` injection (default 1200). */
  maxMemoryTokens?: number
  /** Hard combined token budget for memory + code graph injection (default 1800). */
  maxCombinedTokens?: number
}

const ForgeMemoryConfig: z<Config> = z.object({
  enablePreStepContext: z.boolean().default(true),
  enableTurnEpisodes: z.boolean().default(true),
  maxMemoryTokens: z.number().default(DEFAULT_MEMORY_TOKEN_BUDGET),
  maxCombinedTokens: z.number().default(DEFAULT_COMBINED_TOKEN_BUDGET),
})

/** Cordis service integrating FORGE Persistent Project Memory into the shared agent runtime. */
export class ForgeMemoryService extends Service {
  static readonly inject = ['forgeMemoryStore', 'tools', 'workingDirectory'] as const

  static readonly Config = ForgeMemoryConfig

  private readonly maxMemoryTokens: number
  private readonly maxCombinedTokens: number
  private readonly reconciledProjects = new Set<string>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeMemory')
    this.maxMemoryTokens = config.maxMemoryTokens ?? DEFAULT_MEMORY_TOKEN_BUDGET
    this.maxCombinedTokens = config.maxCombinedTokens ?? DEFAULT_COMBINED_TOKEN_BUDGET

    const disposeTools = registerMemoryTools(ctx, {
      remember: (rootDir, agentId, turn, input) => this.remember(rootDir, agentId, turn, input),
      search: (rootDir, input) => this.search(rootDir, input),
      forget: (rootDir, input) => this.forget(rootDir, input),
    })
    ctx.effect(() => disposeTools, 'forge-memory.tools')

    const disposeApproval = ctx.on('tools/pre-execute', async (exec, next) => {
      const check = assessMemoryToolApproval(exec.name, exec.arguments)
      if (check.decision === 'deny') {
        return {
          kind: 'deny' as const,
          reason: check.reason,
        }
      }
      if (check.decision === 'ask') {
        return {
          kind: 'ask' as const,
          reason: check.reason,
          displayReason: check.displayReason,
        }
      }
      return next()
    })
    ctx.effect(() => disposeApproval, 'forge-memory.approval')

    if (config.enablePreStepContext ?? true) {
      const disposePreStep = registerMemoryPreStep(
        ctx,
        {
          retrieveForPreStep: (rootDir, query, tokenBudget) =>
            this.retrieveForPreStep(rootDir, query, tokenBudget),
        },
        {
          maxMemoryTokens: this.maxMemoryTokens,
          maxCombinedTokens: this.maxCombinedTokens,
        },
      )
      ctx.effect(() => disposePreStep, 'forge-memory.pre-step')
    }

    if (config.enableTurnEpisodes ?? true) {
      const disposeEpisodes = registerTurnEpisodeRecorder(ctx, {
        recordEpisode: episode => this.recordEpisode(episode),
      })
      ctx.effect(() => disposeEpisodes, 'forge-memory.episodes')
    }

    const disposePostExecute = registerMemoryPostExecute(ctx, {
      onFilesChanged: async (rootDir, relPaths) => {
        const store = await this.ctx.forgeMemoryStore.openProject(rootDir)
        const repo = new ProjectMemoryRepository(store)
        await validateMemoriesForPaths(store, repo, rootDir, relPaths)
      },
      onWorkspaceMutated: async (rootDir) => {
        await this.reconcileProject(rootDir)
      },
    })
    ctx.effect(() => disposePostExecute, 'forge-memory.post-execute')

    registerMemoryCommands(ctx, {
      search: (rootDir, input) => this.search(rootDir, input),
      forget: (rootDir, input) => this.forget(rootDir, input),
      reconcile: rootDir => this.reconcileProject(rootDir),
      cleanup: (rootDir, maxInactiveAgeDays) => this.cleanupProject(rootDir, {
        ...(maxInactiveAgeDays !== undefined ? { maxInactiveAgeDays } : {}),
      }),
    })
  }

  /** Reconcile active memories against Git diff, content hashes, renames, and deleted files. */
  async reconcileProject(rootDir: string, options?: ReconciliationOptions): Promise<ReconciliationReport> {
    const store = await this.ctx.forgeMemoryStore.openProject(rootDir)
    const repo = new ProjectMemoryRepository(store)
    const report = await reconcileProjectMemories(store, repo, rootDir, options)
    this.reconciledProjects.add(store.identity.projectId)
    return report
  }

  /** Deduplicate active memories sharing fingerprints and prune aged inactive rows. */
  async cleanupProject(rootDir: string, options?: CleanupOptions): Promise<CleanupReport> {
    const store = await this.ctx.forgeMemoryStore.openProject(rootDir)
    const repo = new ProjectMemoryRepository(store)
    return cleanupAndDeduplicateMemories(store, repo, options)
  }

  /** Persist a validated, evidence-backed memory entry inside the workspace's `memory.sqlite`. */
  async remember(
    rootDir: string,
    agentId: string,
    turn: number | null,
    input: {
      category: MemoryCategory
      title: string
      content: string
      summary?: string
      scopeKey?: string
      confidence?: number
      tags?: string[]
      evidence: MemoryEvidenceInput[]
      mergeEvidenceOnDuplicate?: boolean
    },
  ): Promise<RecordMemoryResult> {
    const store = await this.ctx.forgeMemoryStore.openProject(rootDir)
    const repo = new ProjectMemoryRepository(store)
    return repo.recordMemory({
      category: input.category,
      title: input.title,
      content: input.content,
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      ...(input.scopeKey !== undefined ? { scopeKey: input.scopeKey } : {}),
      ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.mergeEvidenceOnDuplicate !== undefined
        ? { mergeEvidenceOnDuplicate: input.mergeEvidenceOnDuplicate }
        : {}),
      provenance: {
        actor: input.evidence.some(ev => ev.sourceType === 'user') ? 'user' : 'agent-with-evidence',
        sessionId: agentId,
        ...(turn !== null ? { turn } : {}),
        toolName: 'memory_remember',
      },
      evidence: input.evidence,
    })
  }

  /** Execute deterministic hybrid FTS5 + depth-2 graph memory search for `rootDir`. */
  async search(
    rootDir: string,
    input: {
      query: string
      category?: MemoryCategory
      seedFiles?: string[]
      seedSymbols?: string[]
      maxGraphDepth?: number
      limit?: number
      minConfidence?: number
      includeStale?: boolean
      memoryTokenBudget?: number
    },
  ): Promise<HybridMemoryRetrievalResult> {
    const store = await this.ctx.forgeMemoryStore.openProject(rootDir)
    const repo = new ProjectMemoryRepository(store)
    return retrieveHybridMemories(store, repo, {
      query: input.query,
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.seedFiles !== undefined ? { seedFiles: input.seedFiles } : {}),
      ...(input.seedSymbols !== undefined ? { seedSymbols: input.seedSymbols } : {}),
      ...(input.maxGraphDepth !== undefined ? { maxGraphDepth: input.maxGraphDepth } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.minConfidence !== undefined ? { minConfidence: input.minConfidence } : {}),
      ...(input.includeStale !== undefined ? { includeStale: input.includeStale } : {}),
      memoryTokenBudget: input.memoryTokenBudget ?? this.maxMemoryTokens,
    })
  }

  /** Invalidate or permanently delete a project memory entry within `rootDir`. */
  async forget(
    rootDir: string,
    input: { memoryId: string; reason: string; mode: 'invalidate' | 'delete' },
  ): Promise<{ memoryId: string; mode: 'invalidate' | 'delete'; changed: boolean; validityStatus?: string }> {
    const store = await this.ctx.forgeMemoryStore.openProject(rootDir)
    const repo = new ProjectMemoryRepository(store)
    if (input.mode === 'delete') {
      const deleted = await repo.deleteMemory(input.memoryId)
      if (!deleted) {
        throw new ForgeMemoryStoreError('MEMORY_NOT_FOUND', `Memory entry "${input.memoryId}" not found`)
      }
      return { memoryId: input.memoryId, mode: 'delete', changed: true }
    }
    const updated = await repo.invalidateMemory(input.memoryId, input.reason)
    return {
      memoryId: updated.id,
      mode: 'invalidate',
      changed: true,
      validityStatus: updated.validityStatus,
    }
  }

  private async retrieveForPreStep(
    rootDir: string,
    query: string,
    tokenBudget: number,
  ): Promise<{ projectId: string; lastUpdatedAt: number; result: HybridMemoryRetrievalResult } | null> {
    const store = await this.ctx.forgeMemoryStore.openProject(rootDir)
    const repo = new ProjectMemoryRepository(store)
    if (!this.reconciledProjects.has(store.identity.projectId)) {
      this.reconciledProjects.add(store.identity.projectId)
      try {
        await reconcileProjectMemories(store, repo, rootDir)
      } catch {
        // Fail-open on project-open reconciliation errors.
      }
    }
    const stats = repo.getMemoryStats()
    if (stats.activeEntries === 0) return null
    const latest = repo.listMemories({ validityStatus: 'active', limit: 1 })[0]
    const result = retrieveHybridMemories(store, repo, {
      query,
      limit: 8,
      memoryTokenBudget: tokenBudget,
    })
    return {
      projectId: store.identity.projectId,
      lastUpdatedAt: latest?.updatedAt ?? 0,
      result,
    }
  }

  private async recordEpisode(episode: TurnEpisodePayload): Promise<void> {
    const store = await this.ctx.forgeMemoryStore.openProject(episode.rootDir)
    const repo = new ProjectMemoryRepository(store)
    await repo.recordMemory({
      category: 'episodic',
      title: episode.title,
      content: episode.content,
      summary: episode.summary,
      scopeKey: `session:${episode.agentId}`,
      confidence: 1.0,
      tags: ['episode', ...episode.toolNames.slice(0, 6)],
      provenance: {
        actor: 'system',
        sessionId: episode.agentId,
        turn: episode.turn,
      },
      evidence: [
        {
          sourceType: 'event',
          sourceRef: episode.eventRef,
          excerpt: episode.excerpt,
        },
      ],
    })
  }
}

export default ForgeMemoryService

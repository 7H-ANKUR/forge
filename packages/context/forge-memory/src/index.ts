/**
 * FORGE Persistent Project Memory service (`ctx.forgeMemory` / `ctx.remote.forgeMemory`).
 *
 * Stores evidence-backed semantic, decision, and episodic project memories inside each
 * project's isolated `memory.sqlite` database (`@deepseek-ai/dsh-forge-memory-store`),
 * enforces secret filtering, detects stale evidence on file/git changes, exposes
 * `memory_remember` / `memory_search` / `memory_forget` tools, registers `/memory` and
 * `/index` slash commands, and integrates bounded context at `agent/pre-step`.
 *
 * @module @deepseek-ai/dsh-forge-memory
 */

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-forge-code-graph'
import type { MemoryDetailRecord, ProjectMemoryStore } from '@deepseek-ai/dsh-forge-memory-store'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import { registerForgeMemoryCommands } from './commands.ts'
import { recheckMemoryFreshness, validateSubmittedEvidence } from './evidence.ts'
import { registerForgeMemoryPreStep, type PreStepMemoryTracker } from './pre-step.ts'
import { retrieveProjectMemories } from './retrieval.ts'
import { redactMemorySecrets } from './secrets.ts'
import { registerForgeMemoryTools } from './tools.ts'
import type {
  MemoryDetailDto,
  MemoryListFilterDto,
  MemoryOverviewDto,
  MemoryRecordDto,
  MemorySearchResultDto,
  MemorySettingsDto,
  MemorySettingsPatchDto,
  RememberMemoryInputDto,
  RememberMemoryResultDto,
  SessionMemoryStateDto,
  StaleRecheckResultDto,
} from './types.ts'

export { containsMemorySecret, redactMemorySecrets } from './secrets.ts'
export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeMemory: ForgeMemoryService
  }
}

export interface Config {
  /** Enable bounded project memory context injection on `agent/pre-step` (default true). */
  enablePreStepContext?: boolean
  /** Enable automatic stale check after mutating file tools (default true). */
  enablePostExecuteStaleCheck?: boolean
  /** Enable deterministic episode recording at `agent/turn-stopping` (default true). */
  enableTurnEpisodes?: boolean
}

const ForgeMemoryConfig: z<Config> = z.object({
  enablePreStepContext: z.boolean().default(true),
  enablePostExecuteStaleCheck: z.boolean().default(true),
  enableTurnEpisodes: z.boolean().default(true),
})

function computeMemoryContentHash(input: {
  memoryType: string
  title: string
  content: string
}): string {
  const seed = `${input.memoryType}\0${input.title.trim().toLowerCase()}\0${input.content.trim().toLowerCase()}`
  return createHash('sha256').update(seed, 'utf8').digest('hex')
}

function sanitizeRecord(record: MemoryDetailRecord): MemoryDetailDto {
  return {
    ...record,
    title: redactMemorySecrets(record.title),
    summary: redactMemorySecrets(record.summary),
    content: redactMemorySecrets(record.content),
    rationale: record.rationale ? redactMemorySecrets(record.rationale) : null,
    evidence: record.evidence.map(ev => ({
      ...ev,
      reference: redactMemorySecrets(ev.reference),
      excerpt: ev.excerpt ? redactMemorySecrets(ev.excerpt) : null,
      staleReason: ev.staleReason ? redactMemorySecrets(ev.staleReason) : null,
    })),
    primaryEvidence: record.primaryEvidence
      ? {
        ...record.primaryEvidence,
        reference: redactMemorySecrets(record.primaryEvidence.reference),
        excerpt: record.primaryEvidence.excerpt ? redactMemorySecrets(record.primaryEvidence.excerpt) : null,
        staleReason: record.primaryEvidence.staleReason ? redactMemorySecrets(record.primaryEvidence.staleReason) : null,
      }
      : null,
  }
}

const WRITE_TOOL_NAMES = new Set(['write', 'edit', 'str_replace_editor', 'bash', 'pwsh', 'apply_patch'])

/**
 * Cordis & Typert Remote service powering FORGE Phase 5 Persistent Project Memory.
 */
export class ForgeMemoryService extends TypertRemoteService {
  static readonly inject = ['forgeMemoryStore', 'tools', 'commands', 'workingDirectory'] as const

  static readonly Config = ForgeMemoryConfig

  private readonly serviceConfig: Config
  private readonly preStepTracker: PreStepMemoryTracker | null
  private readonly checkedOnOpen = new Set<string>()
  private readonly turnToolCounts = new Map<string, number>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeMemory')
    this.serviceConfig = config

    const disposeTools = registerForgeMemoryTools(ctx, {
      remember: (root, input) => this.remember(root, input),
      search: (root, query, limit) => this.search(root, query, limit),
      forget: (root, memoryId) => this.forget(root, memoryId),
    })

    const disposeCommands = registerForgeMemoryCommands(ctx, {
      overview: root => this.overview(root),
      list: (root, filter) => this.list(root, filter),
      search: (root, query, limit) => this.search(root, query, limit),
      remember: (root, input) => this.remember(root, input),
      forget: (root, memoryId) => this.forget(root, memoryId),
      recheckStale: (root, memoryId) => this.recheckStale(root, memoryId),
      indexProject: async (root, force) => {
        const graph = ctx.get('forgeCodeGraph')
        if (!graph) {
          throw new Error('Code Graph service is not mounted in this runtime.')
        }
        return await graph.indexProject(root, force ? { forceFullReindex: true } : undefined)
      },
    })

    this.preStepTracker = config.enablePreStepContext !== false
      ? registerForgeMemoryPreStep(
        ctx,
        {
          getSettings: async (root) => {
            const store = await this.openStore(root)
            return store.getMemorySettings()
          },
          search: (root, query) => this.search(root, query),
        },
        () => { ctx.emit('forge-memory/changed') },
      )
      : null

    const disposePostExec = ctx.on('tools/post-execute', async (exec, _result, next) => {
      if (exec.agent && WRITE_TOOL_NAMES.has(exec.name)) {
        const prev = this.turnToolCounts.get(exec.agent.id) ?? 0
        this.turnToolCounts.set(exec.agent.id, prev + 1)
        if (this.serviceConfig.enablePostExecuteStaleCheck !== false && exec.agent.session.header.cwd) {
          void this.recheckStale(exec.agent.session.header.cwd).catch((_staleErr: unknown) => {
            // Best-effort staleness check never interrupts tool execution.
          })
        }
      }
      return await next()
    })

    const disposeTurnStop = ctx.on('agent/turn-stopping', async (event) => {
      if (this.serviceConfig.enableTurnEpisodes === false) return
      const agent = event.agent
      const count = this.turnToolCounts.get(agent.id) ?? 0
      this.turnToolCounts.delete(agent.id)
      const cwd = agent.session.header.cwd
      if (!cwd || count <= 0) return

      const store = await this.openStore(cwd).catch(() => null)
      if (!store) return
      const settings = store.getMemorySettings()
      if (!settings.autoCapture || settings.reviewBeforeSave) return

      await this.remember(cwd, {
        memoryType: 'episode',
        title: `Completed turn with ${count} workspace modification tool call(s)`,
        content: `Agent session ${agent.id} executed ${count} modifying tool operation(s) in ${cwd}.`,
        sessionId: agent.id,
        confidence: 0.75,
        evidence: [{ sourceType: 'event', reference: `session:${agent.id}` }],
      }).catch((_epErr: unknown) => {
        // Episode capture is best-effort and never blocks turn completion.
      })
    })

    ctx.effect(() => () => {
      disposePostExec()
      disposeTurnStop()
      disposeCommands()
      disposeTools()
      this.preStepTracker?.dispose()
      this.checkedOnOpen.clear()
      this.turnToolCounts.clear()
    }, 'forge-memory.lifecycle')
  }

  private async openStore(projectRoot: string): Promise<ProjectMemoryStore> {
    const absRoot = resolve(projectRoot)
    if (!existsSync(absRoot)) {
      throw new Error(`Project directory does not exist: ${projectRoot}`)
    }
    const store = await this.ctx.forgeMemoryStore.openProject(absRoot)
    if (!this.checkedOnOpen.has(store.identity.projectId)) {
      this.checkedOnOpen.add(store.identity.projectId)
      void recheckMemoryFreshness(store, absRoot).then((res) => {
        if (res.updatedMemoryIds.length > 0) this.ctx.emit('forge-memory/changed')
      }).catch((_openCheckErr: unknown) => {
        // Initial freshness check is non-blocking.
      })
    }
    return store
  }

  /** Return live memory overview metrics, recent activity, and settings for a project. */
  @Remote('overview')
  async overview(projectRoot: string): Promise<MemoryOverviewDto> {
    const store = await this.openStore(projectRoot)
    return store.getMemoryOverview()
  }

  /** List memories for `projectRoot` with optional type/validity/source/search/sort filters. */
  @Remote('list')
  async list(projectRoot: string, filter?: MemoryListFilterDto): Promise<MemoryRecordDto[]> {
    const store = await this.openStore(projectRoot)
    return store.listMemories(filter ?? {}).map(m => ({
      ...m,
      title: redactMemorySecrets(m.title),
      summary: redactMemorySecrets(m.summary),
      content: redactMemorySecrets(m.content),
      rationale: m.rationale ? redactMemorySecrets(m.rationale) : null,
      primaryEvidence: m.primaryEvidence
        ? {
          ...m.primaryEvidence,
          reference: redactMemorySecrets(m.primaryEvidence.reference),
          excerpt: m.primaryEvidence.excerpt ? redactMemorySecrets(m.primaryEvidence.excerpt) : null,
          staleReason: m.primaryEvidence.staleReason ? redactMemorySecrets(m.primaryEvidence.staleReason) : null,
        }
        : null,
    }))
  }

  /** Inspect full details and all evidence rows for one memory ID. */
  @Remote('get')
  async get(projectRoot: string, memoryId: string): Promise<MemoryDetailDto | null> {
    const store = await this.openStore(projectRoot)
    const detail = store.getMemoryDetail(memoryId)
    return detail ? sanitizeRecord(detail) : null
  }

  /** Run hybrid FTS5 + depth-2 Code Graph proximity retrieval within token budget. */
  @Remote('search')
  async search(projectRoot: string, query: string, limit?: number): Promise<MemorySearchResultDto> {
    const store = await this.openStore(projectRoot)
    const graph = this.ctx.get('forgeCodeGraph')
    return await retrieveProjectMemories(store, resolve(projectRoot), query, {
      ...(graph ? { codeGraph: graph } : {}),
      limit: limit ?? 8,
    })
  }

  /** Validate evidence, scrub secrets, deduplicate, and persist a memory. */
  @Remote('remember')
  async remember(projectRoot: string, input: RememberMemoryInputDto): Promise<RememberMemoryResultDto> {
    const title = redactMemorySecrets(input.title.trim())
    const content = redactMemorySecrets(input.content.trim())
    if (!title || !content) {
      throw new Error('Memory title and content are required.')
    }

    const store = await this.openStore(projectRoot)
    const evBundle = validateSubmittedEvidence(resolve(projectRoot), input.evidence ?? [])
    const contentHash = computeMemoryContentHash({
      memoryType: input.memoryType,
      title,
      content,
    })

    const saved = await store.upsertMemory({
      memoryType: input.memoryType,
      title,
      content,
      ...(input.summary !== undefined ? { summary: redactMemorySecrets(input.summary) } : {}),
      rationale: input.rationale ? redactMemorySecrets(input.rationale) : null,
      alternatives: (input.alternatives ?? []).map(redactMemorySecrets),
      tradeoffs: (input.tradeoffs ?? []).map(redactMemorySecrets),
      relatedFiles: input.relatedFiles ?? [],
      relatedSymbols: input.relatedSymbols ?? [],
      sessionId: input.sessionId ?? null,
      sourceType: evBundle.primarySourceType,
      confidence: typeof input.confidence === 'number'
        ? Math.max(0.1, Math.min(1.0, input.confidence))
        : evBundle.defaultConfidence,
      validityStatus: evBundle.validityStatus,
      stalenessReason: evBundle.hasVerifiedEvidence ? null : 'Awaiting verifiable file or commit evidence',
      contentHash,
      lastVerifiedAt: evBundle.hasVerifiedEvidence ? Date.now() : null,
      evidence: evBundle.evidence,
    })

    this.ctx.emit('forge-memory/changed')
    return {
      memory: sanitizeRecord(saved.detail),
      deduplicated: saved.deduplicated,
      rejectedEvidence: evBundle.rejectedReasons,
    }
  }

  /** Permanently delete one memory by ID from the active project store. */
  @Remote('forget')
  async forget(projectRoot: string, memoryId: string): Promise<boolean> {
    const store = await this.openStore(projectRoot)
    const deleted = await store.deleteMemory(memoryId)
    if (deleted) this.ctx.emit('forge-memory/changed')
    return deleted
  }

  /** Re-check evidence hashes and git commits for one or all memories in `projectRoot`. */
  @Remote('recheckStale')
  async recheckStale(projectRoot: string, memoryId?: string): Promise<StaleRecheckResultDto> {
    const store = await this.openStore(projectRoot)
    const result = await recheckMemoryFreshness(store, resolve(projectRoot), memoryId)
    if (result.updatedMemoryIds.length > 0) {
      this.ctx.emit('forge-memory/changed')
    }
    return result
  }

  /** Explicitly flag one memory for developer review (`needs_verification`). */
  @Remote('markForReview')
  async markForReview(projectRoot: string, memoryId: string, reason?: string): Promise<MemoryDetailDto | null> {
    const store = await this.openStore(projectRoot)
    const updated = await store.setMemoryValidity(
      memoryId,
      'needs_verification',
      reason ? redactMemorySecrets(reason) : 'Flagged for manual review',
    )
    if (updated) this.ctx.emit('forge-memory/changed')
    return updated ? sanitizeRecord(updated) : null
  }

  /** Update per-project memory settings. */
  @Remote('updateSettings')
  async updateSettings(projectRoot: string, patch: MemorySettingsPatchDto): Promise<MemorySettingsDto> {
    const store = await this.openStore(projectRoot)
    const next = await store.updateMemorySettings(patch)
    this.ctx.emit('forge-memory/changed')
    return next
  }

  /** Return retrieved memory references used in the active chat session. */
  @Remote('sessionMemoryState')
  sessionMemoryState(sessionId: string): SessionMemoryStateDto {
    if (!this.preStepTracker) {
      return {
        sessionId,
        projectRoot: null,
        retrievalEnabled: false,
        tokenBudgetLimit: 1200,
        tokenBudgetUsed: 0,
        lastQuery: null,
        lastUpdatedAt: null,
        memories: [],
      }
    }
    return this.preStepTracker.getSessionState(sessionId)
  }
}

export default ForgeMemoryService

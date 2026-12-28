/**
 * FORGE Codebase Intelligence Engine service (`ctx.forgeCodeGraph`).
 *
 * Indexes workspace source files into an isolated per-project `memory.sqlite` graph
 * using Tree-sitter WASM parsers, background worker threads, serialized SQLite writes,
 * cycle-safe recursive CTE queries, model-facing read-only tools, and bounded
 * `agent/pre-step` context injection.
 *
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-agent'
import type { ProjectMemoryStore } from '@deepseek-ai/dsh-forge-memory-store'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import {
  listWorkspaceGitChanges,
  readWorkspaceGitDiff,
  type GitFileDiffDto,
  type GitWorkspaceChangesDto,
} from './diffs.ts'
import { ForgeCodeGraphError } from './error.ts'
import { GraphQueryEngine } from './query/graph-queries.ts'
import type {
  ArchitectureSummary,
  DependencyCycle,
  DependencyQueryResult,
  FindSymbolsFilter,
  FoundSymbolItem,
  GraphPathResult,
  GraphTraversalOptions,
  ImpactQueryResult,
  ModuleBoundarySummary,
} from './query/types.ts'
import { registerCodeGraphPreStep } from './pre-step.ts'
import { registerCodeGraphTools } from './tools.ts'
import {
  CodeGraphIndexer,
  type IndexWorkspaceOptions,
  type IndexWorkspaceSummary,
  type WatchWorkspaceOptions,
} from './worker/indexer-coordinator.ts'

export { ForgeCodeGraphError, type ForgeCodeGraphErrorCode } from './error.ts'
export type {
  GitChangedFileDto,
  GitChangeKind,
  GitFileDiffDto,
  GitWorkspaceChangesDto,
} from './diffs.ts'
export type {
  ArchitectureSummary,
  DependencyCycle,
  DependencyQueryResult,
  FindSymbolsFilter,
  FoundSymbolItem,
  GraphPathResult,
  GraphTraversalOptions,
  ImpactQueryResult,
  ModuleBoundarySummary,
} from './query/types.ts'
export type {
  IndexWorkspaceOptions,
  IndexWorkspaceSummary,
  WatchWorkspaceOptions,
} from './worker/indexer-coordinator.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeCodeGraph: ForgeCodeGraphService
  }
}

/** Plugin configuration for `forge-code-graph`. */
export interface Config {
  /** Enable bounded code graph context injection in `agent/pre-step` (default true). */
  enablePreStepContext?: boolean
  /** Maximum characters injected by `agent/pre-step` (~600 tokens, default 2200). */
  maxPreStepChars?: number
  /** Timeout budget (ms) for on-demand pre-step indexing when opening an unindexed workspace (default 2500). */
  preStepIndexTimeoutMs?: number
  /** Number of background parse worker threads (default bounded CPU parallelism). */
  workerConcurrency?: number
  /** Override offline `.wasm` grammar directory. */
  grammarsDir?: string
  /** Maximum source file size in bytes (default 1 MiB). */
  maxFileSizeBytes?: number
  /** Automatically watch indexed workspaces for debounced incremental updates (default false in library/test setups). */
  enableWatcher?: boolean
}

const ForgeCodeGraphConfig: z<Config> = z.object({
  enablePreStepContext: z.boolean().default(true),
  maxPreStepChars: z.number().default(2200),
  preStepIndexTimeoutMs: z.number().default(2500),
  workerConcurrency: z.number(),
  grammarsDir: z.string(),
  maxFileSizeBytes: z.number().default(1024 * 1024),
  enableWatcher: z.boolean().default(false),
})

interface WorkspaceGraphHandle {
  readonly canonicalRoot: string
  readonly store: ProjectMemoryStore
  readonly indexer: CodeGraphIndexer
  readonly queries: GraphQueryEngine
}

/**
 * Cordis service owning per-workspace code graph indexers, query engines,
 * read-only model tools (`graph_find`, `graph_deps`, `graph_impact`), and `agent/pre-step` hooks.
 */
export class ForgeCodeGraphService extends TypertRemoteService {
  static readonly inject = ['forgeMemoryStore', 'tools', 'workingDirectory'] as const

  static readonly Config = ForgeCodeGraphConfig

  private readonly serviceConfig: Config
  private readonly handles = new Map<string, WorkspaceGraphHandle>()
  private readonly opening = new Map<string, Promise<WorkspaceGraphHandle>>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeCodeGraph')
    this.serviceConfig = config

    const disposeTools = registerCodeGraphTools(ctx, {
      ensureIndexed: async (rootDir, signal) => {
        await this.ensureIndexed(rootDir, signal)
      },
      findSymbols: (rootDir, filter) => this.findSymbols(rootDir, filter),
      queryDeps: (rootDir, target, options) => this.queryDeps(rootDir, target, options),
      queryImpact: (rootDir, target, options) => this.queryImpact(rootDir, target, options),
    })

    const disposePreStep = config.enablePreStepContext !== false
      ? registerCodeGraphPreStep(
        ctx,
        {
          getPreStepStore: (rootDir, signal) => this.getPreStepStore(rootDir, signal),
        },
        { maxContextChars: config.maxPreStepChars ?? 2200 },
      )
      : () => {}

    ctx.effect(() => async () => {
      disposePreStep()
      disposeTools()
      await this.disposeAll()
    }, 'forge-code-graph.lifecycle')
  }

  private async openHandle(rootDir: string): Promise<WorkspaceGraphHandle> {
    const absRoot = resolve(rootDir)
    if (!existsSync(absRoot)) {
      throw new ForgeCodeGraphError('PATH_OUTSIDE_WORKSPACE', `Workspace directory does not exist: ${rootDir}`)
    }
    const identity = this.ctx.forgeMemoryStore.resolveIdentity(absRoot)
    const existing = this.handles.get(identity.projectId)
    if (existing) return existing

    const inflight = this.opening.get(identity.projectId)
    if (inflight) return inflight

    const openPromise = (async () => {
      const store = await this.ctx.forgeMemoryStore.openProject(absRoot)
      const indexer = new CodeGraphIndexer(identity.canonicalRoot, store, {
        ...(this.serviceConfig.workerConcurrency !== undefined ? { concurrency: this.serviceConfig.workerConcurrency } : {}),
        ...(this.serviceConfig.grammarsDir !== undefined ? { grammarsDir: this.serviceConfig.grammarsDir } : {}),
      })
      const queries = new GraphQueryEngine(store)
      const handle: WorkspaceGraphHandle = {
        canonicalRoot: identity.canonicalRoot,
        store,
        indexer,
        queries,
      }
      if (this.serviceConfig.enableWatcher) {
        indexer.startWatching()
      }
      this.handles.set(identity.projectId, handle)
      return handle
    })().finally(() => {
      this.opening.delete(identity.projectId)
    })

    this.opening.set(identity.projectId, openPromise)
    return openPromise
  }

  /** Run incremental indexing on `rootDir`. */
  async indexProject(rootDir: string, options?: IndexWorkspaceOptions): Promise<IndexWorkspaceSummary> {
    const handle = await this.openHandle(rootDir)
    return handle.indexer.indexWorkspace({
      ...(this.serviceConfig.maxFileSizeBytes !== undefined ? { maxFileSizeBytes: this.serviceConfig.maxFileSizeBytes } : {}),
      ...options,
    })
  }

  /** Ensure `rootDir` is indexed up to date before serving tool or pre-step queries. */
  async ensureIndexed(rootDir: string, signal?: AbortSignal): Promise<IndexWorkspaceSummary> {
    return await this.indexProject(rootDir, signal ? { signal } : undefined)
  }

  /** Obtain indexed store for `agent/pre-step`, indexing quickly on cold start within timeout budget. */
  async getPreStepStore(rootDir: string, signal?: AbortSignal): Promise<ProjectMemoryStore | null> {
    const handle = await this.openHandle(rootDir)
    const stats = handle.store.getStats()
    if (stats.fileCount > 0) {
      return handle.store
    }

    const timeoutMs = this.serviceConfig.preStepIndexTimeoutMs ?? 2500
    const controller = new AbortController()
    const forwardAbort = () =>{  controller.abort(signal?.reason) }
    signal?.addEventListener('abort', forwardAbort, { once: true })
    const timer = setTimeout(() =>{  controller.abort('pre-step-timeout') }, timeoutMs)
    try {
      await handle.indexer.indexWorkspace({
        ...(this.serviceConfig.maxFileSizeBytes !== undefined ? { maxFileSizeBytes: this.serviceConfig.maxFileSizeBytes } : {}),
        signal: controller.signal,
      })
    } catch (_timeoutOrAbort: unknown) {
      // Cold indexing timeout or abort never blocks the agent step; return whatever state exists.
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forwardAbort)
    }
    return handle.store
  }

  /** Find symbols inside a workspace code graph. */
  async findSymbols(rootDir: string, filter: FindSymbolsFilter): Promise<FoundSymbolItem[]> {
    const handle = await this.openHandle(rootDir)
    return handle.queries.findSymbols(filter)
  }

  /** Query outgoing dependencies from a file or symbol target. */
  async queryDeps(
    rootDir: string,
    target: string,
    options?: GraphTraversalOptions,
  ): Promise<DependencyQueryResult> {
    const handle = await this.openHandle(rootDir)
    return handle.queries.queryDeps(target, options)
  }

  /** Query incoming dependents and impacted test files for a target. */
  async queryImpact(
    rootDir: string,
    target: string,
    options?: GraphTraversalOptions,
  ): Promise<ImpactQueryResult> {
    const handle = await this.openHandle(rootDir)
    return handle.queries.queryImpact(target, options)
  }

  /** Find shortest graph path between two targets. */
  async queryPath(
    rootDir: string,
    fromTarget: string,
    toTarget: string,
    options?: { maxDepth?: number; directed?: boolean },
  ): Promise<GraphPathResult> {
    const handle = await this.openHandle(rootDir)
    return handle.queries.queryPath(fromTarget, toTarget, options)
  }

  /** Summarize top module directory boundaries for `rootDir`. */
  async queryBoundaries(rootDir: string, limit: number = 12): Promise<ModuleBoundarySummary[]> {
    const handle = await this.openHandle(rootDir)
    return handle.queries.queryBoundaries(limit)
  }

  /** Detect file-level dependency cycles in `rootDir`. */
  async detectCycles(rootDir: string, maxDepth: number = 5, limit: number = 20): Promise<DependencyCycle[]> {
    const handle = await this.openHandle(rootDir)
    return handle.queries.detectCycles(maxDepth, limit)
  }

  /** Return compact architecture overview for `rootDir`. */
  async architectureSummary(rootDir: string): Promise<ArchitectureSummary> {
    const handle = await this.openHandle(rootDir)
    return handle.queries.architectureSummary()
  }

  // ── Read-only Typert @Remote API for Code Graph Viewer & Diffs panel ──

  @Remote('overview')
  async remoteOverview(rootDir: string): Promise<ArchitectureSummary> {
    return this.architectureSummary(rootDir)
  }

  @Remote('indexWorkspace')
  async remoteIndexWorkspace(rootDir: string, force?: boolean): Promise<IndexWorkspaceSummary> {
    return this.indexProject(rootDir, force !== undefined ? { forceFullReindex: force } : undefined)
  }

  @Remote('findSymbols')
  async remoteFindSymbols(
    rootDir: string,
    query: string,
    symbolType?: string,
    limit?: number,
  ): Promise<FoundSymbolItem[]> {
    const filter: FindSymbolsFilter = { query }
    if (symbolType) {
      filter.symbolType = symbolType as NonNullable<FindSymbolsFilter['symbolType']>
    }
    if (limit !== undefined) filter.limit = limit
    return this.findSymbols(rootDir, filter)
  }

  @Remote('deps')
  async remoteDeps(
    rootDir: string,
    target: string,
    maxDepth?: number,
    maxNodes?: number,
  ): Promise<DependencyQueryResult> {
    return this.queryDeps(rootDir, target, {
      ...(maxDepth !== undefined ? { maxDepth } : {}),
      ...(maxNodes !== undefined ? { maxNodes } : {}),
    })
  }

  @Remote('impact')
  async remoteImpact(
    rootDir: string,
    target: string,
    maxDepth?: number,
    maxNodes?: number,
  ): Promise<ImpactQueryResult> {
    return this.queryImpact(rootDir, target, {
      ...(maxDepth !== undefined ? { maxDepth } : {}),
      ...(maxNodes !== undefined ? { maxNodes } : {}),
    })
  }

  @Remote('path')
  async remotePath(
    rootDir: string,
    fromTarget: string,
    toTarget: string,
    maxDepth?: number,
  ): Promise<GraphPathResult> {
    return this.queryPath(rootDir, fromTarget, toTarget, maxDepth !== undefined ? { maxDepth } : undefined)
  }

  @Remote('boundaries')
  async remoteBoundaries(rootDir: string, limit?: number): Promise<ModuleBoundarySummary[]> {
    return this.queryBoundaries(rootDir, limit)
  }

  @Remote('cycles')
  async remoteCycles(rootDir: string, maxDepth?: number, limit?: number): Promise<DependencyCycle[]> {
    return this.detectCycles(rootDir, maxDepth, limit)
  }

  @Remote('gitChanges')
  async remoteGitChanges(rootDir: string): Promise<GitWorkspaceChangesDto> {
    return listWorkspaceGitChanges(rootDir)
  }

  @Remote('gitFileDiff')
  async remoteGitFileDiff(rootDir: string, relativePath: string, staged?: boolean): Promise<GitFileDiffDto> {
    return readWorkspaceGitDiff(rootDir, relativePath, staged ?? false)
  }

  /** Enable debounced background file watching on an open workspace. */
  async startWatching(rootDir: string, options?: WatchWorkspaceOptions): Promise<void> {
    const handle = await this.openHandle(rootDir)
    handle.indexer.startWatching(options)
  }

  /** Stop file watching on an open workspace. */
  stopWatching(rootDir: string): void {
    const absRoot = resolve(rootDir)
    const identity = this.ctx.forgeMemoryStore.resolveIdentity(absRoot)
    const handle = this.handles.get(identity.projectId)
    handle?.indexer.stopWatching()
  }

  /** Dispose all indexers, worker threads, and file watchers cleanly. */
  async disposeAll(): Promise<void> {
    const current = Array.from(this.handles.values())
    this.handles.clear()
    await Promise.all(current.map(handle => handle.indexer.dispose()))
  }
}

export default ForgeCodeGraphService

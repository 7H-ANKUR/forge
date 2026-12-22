/**
 * Reactive `SnapshotStore`-backed controllers for Code Graph, Memory Inspector,
 * Usage Dashboard, and MCP Manager panels.
 * @module @deepseek-ai/dsh-client-ui-forge-panels/client
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  unwrapRemote,
  type BudgetCheckView,
  type ForgeRemoteNamespaces,
  type GraphArchitectureView,
  type GraphDependencyView,
  type GraphImpactView,
  type GraphSymbolItem,
  type IndexJobSnapshot,
  type McpHealthView,
  type McpServerView,
  type McpTemplateView,
  type MemoryItemView,
  type MemoryStatsView,
  type UsageEntryView,
  type UsageSummaryView,
} from './remote-types.ts'

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function patchStore<T extends object>(store: SnapshotStore<T>, patch: Partial<T>): void {
  store.update((draft) => {
    Object.assign(draft, patch)
  })
}

export interface CodeGraphPanelState {
  projectRoot: string
  query: string
  loading: boolean
  architecture: GraphArchitectureView | null
  symbols: readonly GraphSymbolItem[]
  jobs: readonly IndexJobSnapshot[]
  selectedTarget: string | null
  deps: GraphDependencyView | null
  impact: GraphImpactView | null
  error: string | null
  notice: string | null
}

/** State & RPC controller for the Code Graph Viewer panel. */
export class CodeGraphPanelStore {
  readonly store: SnapshotStore<CodeGraphPanelState>

  constructor(private readonly getRemote: () => ForgeRemoteNamespaces | undefined, initialProjectRoot = '') {
    this.store = createSnapshotStore<CodeGraphPanelState>({
      projectRoot: initialProjectRoot,
      query: '',
      loading: false,
      architecture: null,
      symbols: [],
      jobs: [],
      selectedTarget: null,
      deps: null,
      impact: null,
      error: null,
      notice: null,
    })
  }

  setProjectRoot(projectRoot: string): void {
    patchStore(this.store, { projectRoot })
  }

  setQuery(query: string): void {
    patchStore(this.store, { query })
  }

  async load(): Promise<void> {
    const api = this.getRemote()?.forgeCodeGraph
    const root = this.store.getSnapshot().projectRoot.trim()
    if (!api) {
      patchStore(this.store, { error: 'forgeCodeGraph remote API is unavailable.' })
      return
    }
    if (!root) {
      patchStore(this.store, { error: 'Select or enter a project directory to inspect.' })
      return
    }
    patchStore(this.store, { loading: true, error: null })
    try {
      const [archRes, jobsRes, symsRes] = await Promise.all([
        api.architectureSummary({ projectRoot: root }),
        api.listJobs(root),
        api.findSymbols({ projectRoot: root, query: this.store.getSnapshot().query, limit: 50 }),
      ])
      patchStore(this.store, {
        loading: false,
        architecture: unwrapRemote(archRes),
        jobs: unwrapRemote(jobsRes),
        symbols: unwrapRemote(symsRes),
      })
    } catch (error) {
      patchStore(this.store, { loading: false, error: errMsg(error) })
    }
  }

  async startIndex(forceFullReindex = false): Promise<void> {
    const api = this.getRemote()?.forgeCodeGraph
    const root = this.store.getSnapshot().projectRoot.trim()
    if (!api || !root) return
    try {
      const job = unwrapRemote(await api.startIndex({ projectRoot: root, forceFullReindex }))
      const jobs = unwrapRemote(await api.listJobs(root))
      patchStore(this.store, { jobs, notice: `Indexing job ${job.jobId} (${job.status})`, error: null })
    } catch (error) {
      patchStore(this.store, { error: errMsg(error) })
    }
  }

  async cancelJob(jobId: string): Promise<void> {
    const api = this.getRemote()?.forgeCodeGraph
    if (!api) return
    try {
      unwrapRemote(await api.cancelIndex(jobId))
      const root = this.store.getSnapshot().projectRoot.trim()
      const jobs = root ? unwrapRemote(await api.listJobs(root)) : []
      patchStore(this.store, { jobs, notice: `Cancelled job ${jobId}` })
    } catch (error) {
      patchStore(this.store, { error: errMsg(error) })
    }
  }

  async inspectTarget(target: string): Promise<void> {
    const api = this.getRemote()?.forgeCodeGraph
    const root = this.store.getSnapshot().projectRoot.trim()
    if (!api || !root) return
    patchStore(this.store, { selectedTarget: target, loading: true, error: null })
    try {
      const [depsRes, impactRes] = await Promise.all([
        api.queryDeps({ projectRoot: root, target, maxDepth: 2 }),
        api.queryImpact({ projectRoot: root, target, maxDepth: 2 }),
      ])
      patchStore(this.store, {
        loading: false,
        deps: unwrapRemote(depsRes),
        impact: unwrapRemote(impactRes),
      })
    } catch (error) {
      patchStore(this.store, { loading: false, error: errMsg(error) })
    }
  }
}

export interface MemoryPanelState {
  projectRoot: string
  query: string
  category: 'all' | 'semantic' | 'decision' | 'episodic'
  includeStale: boolean
  loading: boolean
  stats: MemoryStatsView | null
  items: readonly MemoryItemView[]
  error: string | null
  notice: string | null
}

/** State & RPC controller for the Memory Inspector panel. */
export class MemoryPanelStore {
  readonly store: SnapshotStore<MemoryPanelState>

  constructor(private readonly getRemote: () => ForgeRemoteNamespaces | undefined, initialProjectRoot = '') {
    this.store = createSnapshotStore<MemoryPanelState>({
      projectRoot: initialProjectRoot,
      query: '',
      category: 'all',
      includeStale: true,
      loading: false,
      stats: null,
      items: [],
      error: null,
      notice: null,
    })
  }

  setProjectRoot(projectRoot: string): void {
    patchStore(this.store, { projectRoot })
  }

  setQuery(query: string): void {
    patchStore(this.store, { query })
  }

  setCategory(category: MemoryPanelState['category']): void {
    patchStore(this.store, { category })
  }

  setIncludeStale(includeStale: boolean): void {
    patchStore(this.store, { includeStale })
  }

  async load(): Promise<void> {
    const api = this.getRemote()?.forgeMemory
    const snap = this.store.getSnapshot()
    const root = snap.projectRoot.trim()
    if (!api) {
      patchStore(this.store, { error: 'forgeMemory remote API is unavailable.' })
      return
    }
    if (!root) {
      patchStore(this.store, { error: 'Select or enter a project directory to inspect memories.' })
      return
    }
    patchStore(this.store, { loading: true, error: null })
    try {
      const [statsRes, searchRes] = await Promise.all([
        api.stats({ projectRoot: root }),
        api.search({
          projectRoot: root,
          query: snap.query,
          ...(snap.category !== 'all' ? { category: snap.category } : {}),
          includeStale: snap.includeStale,
          limit: 40,
        }),
      ])
      patchStore(this.store, {
        loading: false,
        stats: unwrapRemote(statsRes),
        items: unwrapRemote(searchRes).items,
      })
    } catch (error) {
      patchStore(this.store, { loading: false, error: errMsg(error) })
    }
  }

  async forget(memoryId: string, mode: 'invalidate' | 'delete' = 'invalidate'): Promise<void> {
    const api = this.getRemote()?.forgeMemory
    const root = this.store.getSnapshot().projectRoot.trim()
    if (!api || !root) return
    try {
      unwrapRemote(await api.forget({
        projectRoot: root,
        memoryId,
        reason: 'Forgotten via Memory Inspector UI',
        mode,
      }))
      patchStore(this.store, { notice: `Memory ${memoryId} (${mode}d).` })
      await this.load()
    } catch (error) {
      patchStore(this.store, { error: errMsg(error) })
    }
  }

  async reconcile(): Promise<void> {
    const api = this.getRemote()?.forgeMemory
    const root = this.store.getSnapshot().projectRoot.trim()
    if (!api || !root) return
    try {
      const report = unwrapRemote(await api.reconcile({ projectRoot: root }))
      patchStore(this.store, {
        notice: `Reconciled ${report.checkedEntries} memories (${report.invalidatedDeleted} invalidated, ${report.renamesMigrated} renamed).`,
      })
      await this.load()
    } catch (error) {
      patchStore(this.store, { error: errMsg(error) })
    }
  }
}

export interface UsagePanelState {
  projectId: string
  loading: boolean
  summary: UsageSummaryView | null
  entries: readonly UsageEntryView[]
  budgetCheck: BudgetCheckView | null
  dailyLimitInput: string
  projectLimitInput: string
  error: string | null
  notice: string | null
}

/** State & RPC controller for the Usage Dashboard panel. */
export class UsagePanelStore {
  readonly store: SnapshotStore<UsagePanelState>

  constructor(private readonly getRemote: () => ForgeRemoteNamespaces | undefined, initialProjectId = '') {
    this.store = createSnapshotStore<UsagePanelState>({
      projectId: initialProjectId,
      loading: false,
      summary: null,
      entries: [],
      budgetCheck: null,
      dailyLimitInput: '',
      projectLimitInput: '',
      error: null,
      notice: null,
    })
  }

  setProjectId(projectId: string): void {
    patchStore(this.store, { projectId })
  }

  setDailyLimitInput(dailyLimitInput: string): void {
    patchStore(this.store, { dailyLimitInput })
  }

  setProjectLimitInput(projectLimitInput: string): void {
    patchStore(this.store, { projectLimitInput })
  }

  async load(): Promise<void> {
    const api = this.getRemote()?.forgeUsage
    if (!api) {
      patchStore(this.store, { error: 'forgeUsage remote API is unavailable.' })
      return
    }
    const projectId = this.store.getSnapshot().projectId.trim() || undefined
    patchStore(this.store, { loading: true, error: null })
    try {
      const [sumRes, logRes, budRes] = await Promise.all([
        api.usageSummary(projectId ? { projectId } : {}),
        api.usageLog(projectId ? { projectId, limit: 30 } : { limit: 30 }),
        api.checkBudget(projectId ? { projectId } : {}),
      ])
      patchStore(this.store, {
        loading: false,
        summary: unwrapRemote(sumRes),
        entries: unwrapRemote(logRes),
        budgetCheck: unwrapRemote(budRes),
      })
    } catch (error) {
      patchStore(this.store, { loading: false, error: errMsg(error) })
    }
  }

  async saveBudgets(): Promise<void> {
    const api = this.getRemote()?.forgeUsage
    if (!api) return
    const snap = this.store.getSnapshot()
    const daily = Number(snap.dailyLimitInput)
    const project = Number(snap.projectLimitInput)
    try {
      unwrapRemote(await api.setBudgets({
        ...(Number.isFinite(daily) && daily > 0 ? { dailyLimitInr: daily } : {}),
        ...(Number.isFinite(project) && project > 0 ? { projectLimitInr: project } : {}),
        enforceHardLimit: true,
      }))
      patchStore(this.store, { notice: 'Updated INR budget thresholds.' })
      await this.load()
    } catch (error) {
      patchStore(this.store, { error: errMsg(error) })
    }
  }
}

export interface McpPanelState {
  projectKey: string
  projectRoot: string
  templateQuery: string
  loading: boolean
  templates: readonly McpTemplateView[]
  servers: readonly McpServerView[]
  healthByKey: Readonly<Record<string, McpHealthView>>
  error: string | null
  notice: string | null
}

/** State & RPC controller for the MCP Manager panel. */
export class McpPanelStore {
  readonly store: SnapshotStore<McpPanelState>

  constructor(private readonly getRemote: () => ForgeRemoteNamespaces | undefined, initialProjectRoot = '') {
    this.store = createSnapshotStore<McpPanelState>({
      projectKey: 'default',
      projectRoot: initialProjectRoot,
      templateQuery: '',
      loading: false,
      templates: [],
      servers: [],
      healthByKey: {},
      error: null,
      notice: null,
    })
  }

  setProjectKey(projectKey: string): void {
    patchStore(this.store, { projectKey })
  }

  setTemplateQuery(templateQuery: string): void {
    patchStore(this.store, { templateQuery })
  }

  async load(): Promise<void> {
    const api = this.getRemote()?.forgeMcp
    if (!api) {
      patchStore(this.store, { error: 'forgeMcp remote API is unavailable.' })
      return
    }
    const snap = this.store.getSnapshot()
    patchStore(this.store, { loading: true, error: null })
    try {
      const [tplRes, srvRes] = await Promise.all([
        api.searchTemplates({ query: snap.templateQuery }),
        api.listServers(snap.projectKey.trim() ? { projectKey: snap.projectKey.trim() } : {}),
      ])
      patchStore(this.store, {
        loading: false,
        templates: unwrapRemote(tplRes),
        servers: unwrapRemote(srvRes),
      })
    } catch (error) {
      patchStore(this.store, { loading: false, error: errMsg(error) })
    }
  }

  async install(templateId: string, approved: boolean): Promise<void> {
    const api = this.getRemote()?.forgeMcp
    const snap = this.store.getSnapshot()
    if (!api || !snap.projectKey.trim()) return
    try {
      unwrapRemote(await api.installTemplate({
        projectKey: snap.projectKey.trim(),
        templateId,
        approved,
        ...(snap.projectRoot.trim() ? { projectRoot: snap.projectRoot.trim() } : {}),
      }))
      patchStore(this.store, { notice: `Installed template "${templateId}".` })
      await this.load()
    } catch (error) {
      patchStore(this.store, { error: errMsg(error) })
    }
  }

  async toggleServer(projectKey: string, serverName: string, enabled: boolean): Promise<void> {
    const api = this.getRemote()?.forgeMcp
    if (!api) return
    try {
      unwrapRemote(await api.setEnabled({ projectKey, serverName, enabled }))
      patchStore(this.store, { notice: `${enabled ? 'Enabled' : 'Disabled'} ${serverName}.` })
      await this.load()
    } catch (error) {
      patchStore(this.store, { error: errMsg(error) })
    }
  }

  async checkHealth(projectKey: string, serverName: string): Promise<void> {
    const api = this.getRemote()?.forgeMcp
    if (!api) return
    try {
      const health = unwrapRemote(await api.checkHealth({ projectKey, serverName }))
      const key = `${projectKey}__${serverName}`
      patchStore(this.store, {
        healthByKey: { ...this.store.getSnapshot().healthByKey, [key]: health },
        notice: health.ok ? `${serverName}: healthy` : `${serverName}: ${health.error ?? 'unhealthy'}`,
      })
    } catch (error) {
      patchStore(this.store, { error: errMsg(error) })
    }
  }

  async removeServer(projectKey: string, serverName: string): Promise<void> {
    const api = this.getRemote()?.forgeMcp
    if (!api) return
    try {
      unwrapRemote(await api.removeServer({ projectKey, serverName }))
      patchStore(this.store, { notice: `Removed ${serverName}.` })
      await this.load()
    } catch (error) {
      patchStore(this.store, { error: errMsg(error) })
    }
  }
}

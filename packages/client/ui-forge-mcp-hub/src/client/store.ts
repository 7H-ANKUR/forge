import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  CustomMcpServerInputDto,
  McpActivityEntryDto,
  McpCatalogItemDto,
  McpCategory,
  McpConnectedServerDto,
  McpHubOverviewDto,
  McpToolPermissionDto,
  SetToolPermissionInputDto,
} from '@deepseek-ai/dsh-api-remotes/client'

export type McpHubTab = 'discover' | 'connected' | 'custom' | 'permissions' | 'activity'

export interface McpHubUiState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  activeTab: McpHubTab
  overview: McpHubOverviewDto | null
  catalogue: readonly McpCatalogItemDto[]
  searchQuery: string
  selectedCategory: McpCategory | 'all'
  connected: readonly McpConnectedServerDto[]
  permissions: readonly McpToolPermissionDto[]
  activity: readonly McpActivityEntryDto[]
  draftFromCatalog: McpCatalogItemDto | null
  busyAction: string | null
  notice: string | null
  error: string | null
}

const INITIAL_STATE: McpHubUiState = {
  status: 'idle',
  activeTab: 'discover',
  overview: null,
  catalogue: [],
  searchQuery: '',
  selectedCategory: 'all',
  connected: [],
  permissions: [],
  activity: [],
  draftFromCatalog: null,
  busyAction: null,
  notice: null,
  error: null,
}

export class ForgeMcpHubController {
  readonly store: SnapshotStore<McpHubUiState> = createSnapshotStore<McpHubUiState>(INITIAL_STATE)
  private readonly ctx: ClientContext

  constructor(ctx: ClientContext) {
    this.ctx = ctx
  }

  private patch(next: Partial<McpHubUiState>): void {
    this.store.set({ ...this.store.getSnapshot(), ...next })
  }

  setTab(tab: McpHubTab): void {
    this.patch({ activeTab: tab, notice: null })
  }

  setSearch(query: string): void {
    this.patch({ searchQuery: query })
    void this.loadCatalogue()
  }

  setCategory(category: McpCategory | 'all'): void {
    this.patch({ selectedCategory: category })
    void this.loadCatalogue()
  }

  configureFromCatalog(item: McpCatalogItemDto): void {
    this.patch({ draftFromCatalog: item, activeTab: 'custom', notice: null, error: null })
  }

  async loadCatalogue(): Promise<void> {
    const snap = this.store.getSnapshot()
    const res = await this.ctx.remote.forgeMcpHub.catalogue(
      snap.searchQuery || undefined,
      snap.selectedCategory === 'all' ? undefined : snap.selectedCategory,
    )
    if (res.ok) this.patch({ catalogue: res.value })
  }

  async load(): Promise<void> {
    const snap = this.store.getSnapshot()
    this.patch({ status: 'loading', error: null })
    try {
      const [ov, cat, conn, perms, act] = await Promise.all([
        this.ctx.remote.forgeMcpHub.overview(),
        this.ctx.remote.forgeMcpHub.catalogue(
          snap.searchQuery || undefined,
          snap.selectedCategory === 'all' ? undefined : snap.selectedCategory,
        ),
        this.ctx.remote.forgeMcpHub.connected(),
        this.ctx.remote.forgeMcpHub.listToolPermissions(),
        this.ctx.remote.forgeMcpHub.activity(50),
      ])
      if (!ov.ok) {
        this.patch({ status: 'error', error: ov.error.message })
        return
      }
      this.patch({
        status: 'ready',
        overview: ov.value,
        catalogue: cat.ok ? cat.value : [],
        connected: conn.ok ? conn.value : [],
        permissions: perms.ok ? perms.value : [],
        activity: act.ok ? act.value : [],
        error: null,
      })
    } catch (err: unknown) {
      this.patch({ status: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }

  async refreshRegistry(): Promise<void> {
    this.patch({ busyAction: 'registry', error: null, notice: null })
    try {
      const res = await this.ctx.remote.forgeMcpHub.refreshRegistry()
      if (!res.ok) {
        this.patch({ busyAction: null, error: res.error.message })
        return
      }
      if (!res.value.ok) {
        this.patch({ busyAction: null, error: res.value.error ?? 'Registry refresh failed.' })
        return
      }
      this.patch({
        busyAction: null,
        notice: `registry:${res.value.importedCount}:${res.value.rejectedCount}`,
      })
      await this.load()
    } catch (err: unknown) {
      this.patch({ busyAction: null, error: err instanceof Error ? err.message : String(err) })
    }
  }

  async addCustomServer(input: CustomMcpServerInputDto): Promise<boolean> {
    this.patch({ busyAction: 'addCustom', error: null, notice: null })
    try {
      const res = await this.ctx.remote.forgeMcpHub.addCustomServer(input)
      if (!res.ok) {
        this.patch({ busyAction: null, error: res.error.message })
        return false
      }
      this.patch({ busyAction: null, draftFromCatalog: null, activeTab: 'connected', notice: 'serverAdded' })
      await this.load()
      return true
    } catch (err: unknown) {
      this.patch({ busyAction: null, error: err instanceof Error ? err.message : String(err) })
      return false
    }
  }

  async probeServer(name: string): Promise<void> {
    this.patch({ busyAction: `probe:${name}`, error: null })
    try {
      const res = await this.ctx.remote.forgeMcpHub.probeServer(name)
      if (!res.ok) {
        this.patch({ busyAction: null, error: res.error.message })
        return
      }
      this.patch({
        busyAction: null,
        ...(res.value.ok ? { notice: `Probe OK: ${res.value.toolCount} tool(s)` } : { error: res.value.error ?? 'Probe failed' }),
      })
      await this.load()
    } catch (err: unknown) {
      this.patch({ busyAction: null, error: err instanceof Error ? err.message : String(err) })
    }
  }

  async restartServer(name: string): Promise<void> {
    this.patch({ busyAction: `restart:${name}`, error: null })
    try {
      const res = await this.ctx.remote.forgeMcpHub.restartServer(name)
      this.patch({ busyAction: null, ...(res.ok ? {} : { error: res.error.message }) })
      await this.load()
    } catch (err: unknown) {
      this.patch({ busyAction: null, error: err instanceof Error ? err.message : String(err) })
    }
  }

  async disconnectServer(name: string): Promise<void> {
    await this.ctx.remote.forgeMcpHub.disconnectServer(name)
    await this.load()
  }

  async removeCustomServer(name: string): Promise<void> {
    await this.ctx.remote.forgeMcpHub.removeCustomServer(name)
    await this.load()
  }

  async setToolPermission(input: SetToolPermissionInputDto): Promise<void> {
    const res = await this.ctx.remote.forgeMcpHub.setToolPermission(input)
    if (!res.ok) {
      this.patch({ error: res.error.message })
      return
    }
    await this.load()
  }
}

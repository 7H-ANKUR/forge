import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  CloudProviderCatalogEntryDto,
  LocalDiscoveryResultDto,
  LocalRuntimeDescriptorDto,
  LocalRuntimeKind,
  ModelBudgetConfigDto,
  ModelBudgetPatchDto,
  ModelHubOverviewDto,
  ModelProfileDto,
  ModelRoutingPatchDto,
  RoutingDecisionDto,
  UsageSummaryDto,
} from '@deepseek-ai/dsh-api-remotes/client'

export type ModelHubTab = 'overview' | 'providers' | 'local' | 'routing' | 'usage' | 'profiles'

export interface ModelHubUiState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  activeTab: ModelHubTab
  overview: ModelHubOverviewDto | null
  providers: readonly CloudProviderCatalogEntryDto[]
  localRuntimes: readonly LocalRuntimeDescriptorDto[]
  discoveryByRuntime: Readonly<Partial<Record<LocalRuntimeKind, LocalDiscoveryResultDto>>>
  probingRuntime: LocalRuntimeKind | null
  profiles: readonly ModelProfileDto[]
  usage: UsageSummaryDto | null
  budgets: ModelBudgetConfigDto | null
  previewDecision: RoutingDecisionDto | null
  busyAction: string | null
  notice: string | null
  error: string | null
}

const INITIAL_STATE: ModelHubUiState = {
  status: 'idle',
  activeTab: 'overview',
  overview: null,
  providers: [],
  localRuntimes: [],
  discoveryByRuntime: {},
  probingRuntime: null,
  profiles: [],
  usage: null,
  budgets: null,
  previewDecision: null,
  busyAction: null,
  notice: null,
  error: null,
}

export class ForgeModelHubController {
  readonly store: SnapshotStore<ModelHubUiState> = createSnapshotStore<ModelHubUiState>(INITIAL_STATE)
  private readonly ctx: ClientContext

  constructor(ctx: ClientContext) {
    this.ctx = ctx
  }

  private patch(next: Partial<ModelHubUiState>): void {
    this.store.set({ ...this.store.getSnapshot(), ...next })
  }

  setTab(tab: ModelHubTab): void {
    this.patch({ activeTab: tab, notice: null })
  }

  async load(): Promise<void> {
    this.patch({ status: 'loading', error: null })
    try {
      const [ov, prov, local, prof, usage, budgets] = await Promise.all([
        this.ctx.remote.forgeModelHub.overview(),
        this.ctx.remote.forgeModelHub.providers(),
        this.ctx.remote.forgeModelHub.localRuntimes(),
        this.ctx.remote.forgeModelHub.listProfiles(),
        this.ctx.remote.forgeModelHub.getUsageSummary(40),
        this.ctx.remote.forgeModelHub.getBudgets(),
      ])
      if (!ov.ok) {
        this.patch({ status: 'error', error: ov.error.message })
        return
      }
      this.patch({
        status: 'ready',
        overview: ov.value,
        providers: prov.ok ? prov.value : [],
        localRuntimes: local.ok ? local.value : [],
        profiles: prof.ok ? prof.value : [],
        usage: usage.ok ? usage.value : ov.value.usageSummary,
        budgets: budgets.ok ? budgets.value : null,
        error: null,
      })
    } catch (err: unknown) {
      this.patch({ status: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }

  async discoverLocal(runtime: LocalRuntimeKind, endpoint: string): Promise<void> {
    this.patch({ probingRuntime: runtime, error: null })
    try {
      const res = await this.ctx.remote.forgeModelHub.discoverLocal(runtime, endpoint)
      if (!res.ok) {
        this.patch({ probingRuntime: null, error: res.error.message })
        return
      }
      this.patch({
        probingRuntime: null,
        discoveryByRuntime: { ...this.store.getSnapshot().discoveryByRuntime, [runtime]: res.value },
      })
    } catch (err: unknown) {
      this.patch({ probingRuntime: null, error: err instanceof Error ? err.message : String(err) })
    }
  }

  async updateRouting(patch: ModelRoutingPatchDto): Promise<boolean> {
    this.patch({ busyAction: 'routing', error: null, notice: null })
    try {
      const res = await this.ctx.remote.forgeModelHub.updateRouting(patch)
      if (!res.ok) {
        this.patch({ busyAction: null, error: res.error.message })
        return false
      }
      const prev = this.store.getSnapshot().overview
      this.patch({
        busyAction: null,
        notice: 'routingSaved',
        ...(prev ? { overview: { ...prev, routing: res.value } } : {}),
      })
      return true
    } catch (err: unknown) {
      this.patch({ busyAction: null, error: err instanceof Error ? err.message : String(err) })
      return false
    }
  }

  async previewRoute(promptText: string): Promise<void> {
    const ov = this.store.getSnapshot().overview
    const fallbackRef = ov?.routing.defaultModel ?? { provider: 'openai', model: 'gpt-4o-mini' }
    const res = await this.ctx.remote.forgeModelHub.routePreview(fallbackRef, promptText, false)
    if (res.ok) this.patch({ previewDecision: res.value })
  }

  async updateBudgets(patch: ModelBudgetPatchDto): Promise<boolean> {
    this.patch({ busyAction: 'budgets', error: null, notice: null })
    try {
      const res = await this.ctx.remote.forgeModelHub.updateBudgets(patch)
      if (!res.ok) {
        this.patch({ busyAction: null, error: res.error.message })
        return false
      }
      this.patch({ busyAction: null, budgets: res.value, notice: 'budgetsSaved' })
      await this.load()
      return true
    } catch (err: unknown) {
      this.patch({ busyAction: null, error: err instanceof Error ? err.message : String(err) })
      return false
    }
  }

  async deleteProfile(id: string): Promise<void> {
    this.patch({ busyAction: `del:${id}` })
    try {
      await this.ctx.remote.forgeModelHub.deleteProfile(id)
      this.patch({ busyAction: null })
      await this.load()
    } catch (err: unknown) {
      this.patch({ busyAction: null, error: err instanceof Error ? err.message : String(err) })
    }
  }
}

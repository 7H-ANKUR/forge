/**
 * Client-side state controller for FORGE Phase 5 Persistent Project Memory.
 * All mutations and reads flow directly to `ctx.remote.forgeMemory`.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  MemoryDetailDto,
  MemoryOverviewDto,
  MemoryRecordDto,
  MemorySearchResultDto,
  MemorySettingsPatchDto,
  MemorySortOrder,
  MemorySourceType,
  MemoryType,
  MemoryValidityStatus,
  RememberMemoryInputDto,
} from '@deepseek-ai/dsh-api-remotes/client'

export type MemoryTab = 'overview' | 'all' | 'decisions' | 'semantic' | 'episodes' | 'settings'

export type MemoryErrorCategory = 'backend_unavailable' | 'db_unavailable' | 'generic' | null

export interface MemoryFilters {
  memoryType: MemoryType | 'all'
  validityStatus: MemoryValidityStatus | 'all'
  sourceType: MemorySourceType | 'all'
  sort: MemorySortOrder
}

export interface MemoryUiState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  activeTab: MemoryTab
  projectRoot: string | null
  sessionId: string | null
  overview: MemoryOverviewDto | null
  memories: readonly MemoryRecordDto[]
  filters: MemoryFilters
  searchDraft: string
  searchQuery: string
  searchLoading: boolean
  searchResult: MemorySearchResultDto | null
  selectedMemoryId: string | null
  selectedDetail: MemoryDetailDto | null
  detailLoading: boolean
  busyAction: string | null
  showAddModal: boolean
  addError: string | null
  addWarnings: readonly string[]
  confirmForgetTarget: MemoryRecordDto | MemoryDetailDto | null
  forgetError: string | null
  error: string | null
  errorCategory: MemoryErrorCategory
  notice: string | null
}

const INITIAL_FILTERS: MemoryFilters = {
  memoryType: 'all',
  validityStatus: 'all',
  sourceType: 'all',
  sort: 'recent',
}

const INITIAL_STATE: MemoryUiState = {
  status: 'idle',
  activeTab: 'overview',
  projectRoot: null,
  sessionId: null,
  overview: null,
  memories: [],
  filters: INITIAL_FILTERS,
  searchDraft: '',
  searchQuery: '',
  searchLoading: false,
  searchResult: null,
  selectedMemoryId: null,
  selectedDetail: null,
  detailLoading: false,
  busyAction: null,
  showAddModal: false,
  addError: null,
  addWarnings: [],
  confirmForgetTarget: null,
  forgetError: null,
  error: null,
  errorCategory: null,
  notice: null,
}

export function classifyMemoryError(message: string): Exclude<MemoryErrorCategory, null> {
  const lower = message.toLowerCase()
  if (
    lower.includes('sqlite')
    || lower.includes('database')
    || lower.includes('locked')
    || lower.includes('ebusy')
    || lower.includes('eacces')
    || lower.includes('directory does not exist')
  ) {
    return 'db_unavailable'
  }
  if (
    lower.includes('unavailable')
    || lower.includes('without inject')
    || lower.includes('connection')
    || lower.includes('not mounted')
    || lower.includes('remote')
    || lower.includes('fetch')
  ) {
    return 'backend_unavailable'
  }
  return 'generic'
}

export class ForgeMemoryController {
  readonly store: SnapshotStore<MemoryUiState> = createSnapshotStore<MemoryUiState>(INITIAL_STATE)
  private readonly ctx: ClientContext
  private readonly sessionListeners = new Set<() => void>()
  private loadSeq = 0
  private detailSeq = 0
  private searchSeq = 0

  constructor(ctx: ClientContext) {
    this.ctx = ctx
  }

  private patch(next: Partial<MemoryUiState>): void {
    this.store.set({ ...this.store.getSnapshot(), ...next })
  }

  subscribeSessionChanges(listener: () => void): () => void {
    this.sessionListeners.add(listener)
    return () => {
      this.sessionListeners.delete(listener)
    }
  }

  notifySessionChange(): void {
    for (const listener of this.sessionListeners) listener()
  }

  syncRuntimeContext(next: { projectRoot: string | null; sessionId: string | null }): void {
    const prev = this.store.getSnapshot()
    const projectChanged = prev.projectRoot !== next.projectRoot
    if (!projectChanged && prev.sessionId === next.sessionId) return
    this.patch({
      projectRoot: next.projectRoot,
      sessionId: next.sessionId,
      ...(projectChanged ? {
        overview: null,
        memories: [],
        searchResult: null,
        searchQuery: '',
        searchDraft: '',
        selectedMemoryId: null,
        selectedDetail: null,
        error: null,
        errorCategory: null,
      } : {}),
    })
    if (projectChanged && prev.status !== 'idle' && next.projectRoot !== null) {
      void this.load()
    }
  }

  private effectiveListFilter(): {
    memoryType?: MemoryType
    validityStatus?: MemoryValidityStatus
    sourceType?: MemorySourceType
    sort: MemorySortOrder
    limit: number
  } {
    const { activeTab, filters } = this.store.getSnapshot()
    const tabType: MemoryType | undefined =
      activeTab === 'decisions' ? 'decision'
        : activeTab === 'semantic' ? 'semantic'
          : activeTab === 'episodes' ? 'episode'
            : filters.memoryType === 'all' ? undefined : filters.memoryType
    return {
      ...(tabType !== undefined ? { memoryType: tabType } : {}),
      ...(filters.validityStatus !== 'all' ? { validityStatus: filters.validityStatus } : {}),
      ...(filters.sourceType !== 'all' ? { sourceType: filters.sourceType } : {}),
      sort: filters.sort,
      limit: 200,
    }
  }

  async load(): Promise<void> {
    const root = this.store.getSnapshot().projectRoot
    if (root === null || root === '') {
      this.patch({ status: 'ready', overview: null, memories: [], error: null, errorCategory: null })
      return
    }
    const seq = ++this.loadSeq
    this.patch({ status: 'loading', error: null, errorCategory: null })
    try {
      const [overviewRes, listRes] = await Promise.all([
        this.ctx.remote.forgeMemory.overview(root),
        this.ctx.remote.forgeMemory.list(root, this.effectiveListFilter()),
      ])
      if (seq !== this.loadSeq) return
      if (!overviewRes.ok) {
        const msg = overviewRes.error.message
        this.patch({ status: 'error', error: msg, errorCategory: classifyMemoryError(msg) })
        return
      }
      if (!listRes.ok) {
        const msg = listRes.error.message
        this.patch({ status: 'error', error: msg, errorCategory: classifyMemoryError(msg) })
        return
      }
      this.patch({
        status: 'ready',
        overview: overviewRes.value,
        memories: listRes.value,
        error: null,
        errorCategory: null,
      })
    } catch (err: unknown) {
      if (seq !== this.loadSeq) return
      const msg = err instanceof Error ? err.message : String(err)
      this.patch({ status: 'error', error: msg, errorCategory: classifyMemoryError(msg) })
    }
  }

  setTab(tab: MemoryTab): void {
    const prev = this.store.getSnapshot()
    if (prev.activeTab === tab) return
    this.patch({
      activeTab: tab,
      notice: null,
      ...(tab === 'all' ? {} : { searchQuery: '', searchResult: null }),
    })
    if (prev.projectRoot !== null) void this.load()
  }

  openStaleReview(): void {
    this.patch({
      activeTab: 'all',
      filters: { ...this.store.getSnapshot().filters, memoryType: 'all', validityStatus: 'stale', sourceType: 'all' },
      searchQuery: '',
      searchDraft: '',
      searchResult: null,
    })
    void this.load()
  }

  updateFilters(patch: Partial<MemoryFilters>): void {
    this.patch({ filters: { ...this.store.getSnapshot().filters, ...patch } })
    void this.load()
  }

  setSearchDraft(draft: string): void {
    this.patch({ searchDraft: draft })
  }

  async runSearch(explicitQuery?: string): Promise<void> {
    const snap = this.store.getSnapshot()
    const query = (explicitQuery ?? snap.searchDraft).trim()
    if (!query) {
      this.clearSearch()
      return
    }
    const root = snap.projectRoot
    if (root === null) return
    const seq = ++this.searchSeq
    this.patch({ activeTab: 'all', searchDraft: query, searchQuery: query, searchLoading: true, error: null, errorCategory: null })
    try {
      const res = await this.ctx.remote.forgeMemory.search(root, query, snap.overview?.settings.maxResults ?? 8)
      if (seq !== this.searchSeq) return
      if (!res.ok) {
        const msg = res.error.message
        this.patch({ searchLoading: false, error: msg, errorCategory: classifyMemoryError(msg) })
        return
      }
      this.patch({ searchLoading: false, searchResult: res.value })
    } catch (err: unknown) {
      if (seq !== this.searchSeq) return
      const msg = err instanceof Error ? err.message : String(err)
      this.patch({ searchLoading: false, error: msg, errorCategory: classifyMemoryError(msg) })
    }
  }

  clearSearch(): void {
    this.searchSeq++
    this.patch({ searchDraft: '', searchQuery: '', searchResult: null, searchLoading: false })
  }

  async selectMemory(memoryId: string | null): Promise<void> {
    if (memoryId === null) {
      this.detailSeq++
      this.patch({ selectedMemoryId: null, selectedDetail: null, detailLoading: false })
      return
    }
    const root = this.store.getSnapshot().projectRoot
    if (root === null) return
    const seq = ++this.detailSeq
    this.patch({ selectedMemoryId: memoryId, detailLoading: true, notice: null })
    try {
      const res = await this.ctx.remote.forgeMemory.get(root, memoryId)
      if (seq !== this.detailSeq) return
      if (!res.ok) {
        const msg = res.error.message
        this.patch({ detailLoading: false, error: msg, errorCategory: classifyMemoryError(msg) })
        return
      }
      this.patch({ detailLoading: false, selectedDetail: res.value })
    } catch (err: unknown) {
      if (seq !== this.detailSeq) return
      const msg = err instanceof Error ? err.message : String(err)
      this.patch({ detailLoading: false, error: msg, errorCategory: classifyMemoryError(msg) })
    }
  }

  openAddModal(): void {
    this.patch({ showAddModal: true, addError: null, addWarnings: [], notice: null })
  }

  closeAddModal(): void {
    this.patch({ showAddModal: false, addError: null })
  }

  async remember(input: RememberMemoryInputDto): Promise<boolean> {
    const root = this.store.getSnapshot().projectRoot
    if (root === null) {
      this.patch({ addError: 'No active project selected.' })
      return false
    }
    this.patch({ busyAction: 'remember', addError: null, addWarnings: [], notice: null })
    try {
      const res = await this.ctx.remote.forgeMemory.remember(root, input)
      if (!res.ok) {
        this.patch({ busyAction: null, addError: res.error.message })
        return false
      }
      const warnings = res.value.rejectedEvidence
      this.patch({
        busyAction: null,
        showAddModal: false,
        addWarnings: warnings,
        selectedMemoryId: res.value.memory.id,
        selectedDetail: res.value.memory,
        notice: res.value.deduplicated ? 'dedup' : 'saved',
      })
      this.notifySessionChange()
      await this.load()
      return true
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      this.patch({ busyAction: null, addError: msg })
      return false
    }
  }

  requestForget(target: MemoryRecordDto | MemoryDetailDto): void {
    this.patch({ confirmForgetTarget: target, forgetError: null })
  }

  cancelForget(): void {
    this.patch({ confirmForgetTarget: null, forgetError: null })
  }

  async confirmForget(): Promise<boolean> {
    const snap = this.store.getSnapshot()
    const target = snap.confirmForgetTarget
    const root = snap.projectRoot
    if (target === null || root === null) return false
    this.patch({ busyAction: `forget:${target.id}`, forgetError: null })
    try {
      const res = await this.ctx.remote.forgeMemory.forget(root, target.id)
      if (!res.ok) {
        this.patch({ busyAction: null, forgetError: res.error.message })
        return false
      }
      const clearSelection = snap.selectedMemoryId === target.id
      this.patch({
        busyAction: null,
        confirmForgetTarget: null,
        forgetError: null,
        ...(clearSelection ? { selectedMemoryId: null, selectedDetail: null } : {}),
        notice: 'forgotten',
      })
      if (snap.searchQuery) {
        await this.runSearch(snap.searchQuery)
      }
      this.notifySessionChange()
      await this.load()
      return true
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      this.patch({ busyAction: null, forgetError: msg })
      return false
    }
  }

  async recheckStale(memoryId?: string): Promise<void> {
    const root = this.store.getSnapshot().projectRoot
    if (root === null) return
    this.patch({ busyAction: memoryId ? `recheck:${memoryId}` : 'recheck:all', error: null, errorCategory: null })
    try {
      const res = await this.ctx.remote.forgeMemory.recheckStale(root, memoryId)
      if (!res.ok) {
        const msg = res.error.message
        this.patch({ busyAction: null, error: msg, errorCategory: classifyMemoryError(msg) })
        return
      }
      this.patch({ busyAction: null, notice: 'rechecked' })
      await this.load()
      if (memoryId) await this.selectMemory(memoryId)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      this.patch({ busyAction: null, error: msg, errorCategory: classifyMemoryError(msg) })
    }
  }

  async markForReview(memoryId: string): Promise<void> {
    const root = this.store.getSnapshot().projectRoot
    if (root === null) return
    this.patch({ busyAction: `review:${memoryId}`, error: null, errorCategory: null })
    try {
      const res = await this.ctx.remote.forgeMemory.markForReview(root, memoryId, 'Flagged for developer review')
      if (!res.ok) {
        const msg = res.error.message
        this.patch({ busyAction: null, error: msg, errorCategory: classifyMemoryError(msg) })
        return
      }
      this.patch({ busyAction: null, selectedDetail: res.value, notice: 'reviewed' })
      await this.load()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      this.patch({ busyAction: null, error: msg, errorCategory: classifyMemoryError(msg) })
    }
  }

  async updateSettings(patch: MemorySettingsPatchDto): Promise<boolean> {
    const root = this.store.getSnapshot().projectRoot
    if (root === null) return false
    this.patch({ busyAction: 'settings', error: null, errorCategory: null, notice: null })
    try {
      const res = await this.ctx.remote.forgeMemory.updateSettings(root, patch)
      if (!res.ok) {
        const msg = res.error.message
        this.patch({ busyAction: null, error: msg, errorCategory: classifyMemoryError(msg) })
        return false
      }
      const prevOverview = this.store.getSnapshot().overview
      this.patch({
        busyAction: null,
        notice: 'settingsSaved',
        ...(prevOverview !== null ? { overview: { ...prevOverview, settings: res.value } } : {}),
      })
      this.notifySessionChange()
      return true
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      this.patch({ busyAction: null, error: msg, errorCategory: classifyMemoryError(msg) })
      return false
    }
  }
}

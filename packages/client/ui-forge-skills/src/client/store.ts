/** Reactive SnapshotStore backing the FORGE Skills Settings UI section. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  ForgeSkillsOverview,
  RemoteResult,
  SessionSkillState,
  SkillIngestReport,
  SkillRoutingMode,
  SkillSearchResult,
  SkillTrustLevel,
  VaultSkillDetail,
  VaultSkillSummary,
} from '@deepseek-ai/dsh-api-remotes/client'

export type LibraryFilter = 'all' | 'selected' | 'auto_enabled' | 'attention'
export type SourceFilter = LibraryFilter
export type ModeScope = 'global' | 'project'
export type VaultErrorCategory = 'runtime_unavailable' | 'disabled' | 'indexing' | 'config' | null

export interface SkillsSectionState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  overview: ForgeSkillsOverview | null
  skills: readonly VaultSkillSummary[]
  searchQuery: string
  searching: boolean
  searchResults: readonly SkillSearchResult[] | null
  libraryFilter: LibraryFilter
  /** Legacy alias kept aligned with libraryFilter. */
  sourceFilter: LibraryFilter
  modeScope: ModeScope
  activeSessionId: string | null
  activeProjectRoot: string | null
  sessionState: SessionSkillState | null
  busy: boolean
  busyAction: 'mode' | 'import' | 'sync' | 'reload' | 'mutate' | 'session' | null
  notice: string | null
  error: string | null
  errorCategory: VaultErrorCategory
  selectedSkillId: string | null
  selectedDetail: VaultSkillDetail | null
  detailLoading: boolean
  selectedResourcePath: string | null
  selectedResourceContent: string | null
  resourceLoading: boolean
}

function unwrapRemote<T>(result: RemoteResult<T>): T {
  if (result.ok) return result.value
  throw new Error(result.error.message)
}

export function classifyVaultError(message: string): Exclude<VaultErrorCategory, null> {
  const lower = message.toLowerCase()
  if (
    lower.includes('disabled')
    || lower.includes('service unavailable')
    || lower.includes('not registered')
    || lower.includes('without inject')
  ) {
    return 'disabled'
  }
  if (
    lower.includes('econnrefused')
    || lower.includes('network error reaching git')
    || lower.includes('transport')
    || lower.includes('disconnected')
    || lower.includes('failed to spawn')
    || lower.includes('worker has been disposed')
    || lower.includes('rpc timeout')
    || lower.includes('exited unexpectedly')
    || lower.includes('not connected')
  ) {
    return 'runtime_unavailable'
  }
  if (
    lower.includes('sqlite')
    || lower.includes('fts')
    || lower.includes('database')
    || lower.includes('schema')
    || lower.includes('rejected')
    || lower.includes('ingest')
    || lower.includes('git ')
  ) {
    return 'indexing'
  }
  return 'config'
}

export class SkillsSettingsStore {
  readonly store: SnapshotStore<SkillsSectionState> = createSnapshotStore<SkillsSectionState>({
    status: 'idle',
    overview: null,
    skills: [],
    searchQuery: '',
    searching: false,
    searchResults: null,
    libraryFilter: 'all',
    sourceFilter: 'all',
    modeScope: 'global',
    activeSessionId: null,
    activeProjectRoot: null,
    sessionState: null,
    busy: false,
    busyAction: null,
    notice: null,
    error: null,
    errorCategory: null,
    selectedSkillId: null,
    selectedDetail: null,
    detailLoading: false,
    selectedResourcePath: null,
    selectedResourceContent: null,
    resourceLoading: false,
  })

  private loadInFlight: Promise<void> | null = null
  private searchSeq = 0
  private readonly sessionChangeListeners = new Set<() => void>()

  constructor(private readonly ctx: ClientContext) {}

  subscribeSessionChanges(listener: () => void): () => void {
    this.sessionChangeListeners.add(listener)
    return () => {
      this.sessionChangeListeners.delete(listener)
    }
  }

  notifySessionChange(): void {
    for (const listener of this.sessionChangeListeners) {
      listener()
    }
  }

  syncRuntimeContext(next: { sessionId: string | null; projectRoot: string | null }): void {
    const cur = this.store.getSnapshot()
    if (cur.activeSessionId === next.sessionId && cur.activeProjectRoot === next.projectRoot) {
      return
    }
    const nextScope: ModeScope = next.projectRoot === null && cur.modeScope === 'project'
      ? 'global'
      : cur.modeScope
    this.store.set({
      ...cur,
      activeSessionId: next.sessionId,
      activeProjectRoot: next.projectRoot,
      modeScope: nextScope,
      ...(next.sessionId === null ? { sessionState: null } : {}),
    })
    if (cur.status !== 'idle') {
      void this.load()
    }
  }

  async load(): Promise<void> {
    if (this.loadInFlight !== null) return this.loadInFlight
    const current = this.store.getSnapshot()
    if (current.status === 'idle') {
      this.store.set({ ...current, status: 'loading', error: null, errorCategory: null })
    }
    const run = (async () => {
      try {
        const snap = this.store.getSnapshot()
        const projectRoot = snap.activeProjectRoot ?? undefined
        const [overviewRes, skillsRes] = await Promise.all([
          this.ctx.remote.forgeSkills.overview(projectRoot),
          this.ctx.remote.forgeSkills.list(undefined, true),
        ])
        const overview = unwrapRemote(overviewRes)
        const skills = unwrapRemote(skillsRes)

        let sessionState: SessionSkillState | null = null
        const sessionId = this.store.getSnapshot().activeSessionId
        if (sessionId !== null && typeof this.ctx.remote.forgeSkills.sessionState === 'function') {
          try {
            sessionState = unwrapRemote(
              await this.ctx.remote.forgeSkills.sessionState(sessionId as never, projectRoot),
            )
          } catch {
            sessionState = null
          }
        }

        const nextScope: ModeScope = snap.activeProjectRoot !== null && overview.projectMode != null
          ? 'project'
          : snap.modeScope

        this.store.set({
          ...this.store.getSnapshot(),
          status: 'ready',
          overview,
          skills,
          sessionState,
          modeScope: snap.activeProjectRoot !== null ? nextScope : 'global',
          error: null,
          errorCategory: null,
        })

        const activeQuery = this.store.getSnapshot().searchQuery.trim()
        if (activeQuery !== '') {
          await this.runFtsSearch(activeQuery)
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        this.store.set({
          ...this.store.getSnapshot(),
          status: 'error',
          error: msg,
          errorCategory: classifyVaultError(msg),
        })
      } finally {
        this.loadInFlight = null
      }
    })()
    this.loadInFlight = run
    return run
  }

  setModeScope(scope: ModeScope): void {
    const cur = this.store.getSnapshot()
    if (scope === 'project' && cur.activeProjectRoot === null) return
    this.store.set({ ...cur, modeScope: scope })
  }

  async clearProjectOverride(): Promise<void> {
    const projectRoot = this.store.getSnapshot().activeProjectRoot
    if (projectRoot === null) return
    await this.mutate('mode', async () => {
      const nextGlobal = unwrapRemote(await this.ctx.remote.forgeSkills.clearProjectMode(projectRoot))
      this.store.set({ ...this.store.getSnapshot(), modeScope: 'global' })
      return `Cleared project override; inheriting global routing mode "${nextGlobal}".`
    })
  }

  setSearchQuery(query: string): void {
    const trimmed = query.trim()
    const seq = ++this.searchSeq
    if (trimmed === '') {
      this.store.set({
        ...this.store.getSnapshot(),
        searchQuery: query,
        searching: false,
        searchResults: null,
      })
      return
    }
    this.store.set({
      ...this.store.getSnapshot(),
      searchQuery: query,
      searching: true,
    })
    void this.runFtsSearch(trimmed, seq)
  }

  private async runFtsSearch(trimmedQuery: string, explicitSeq?: number): Promise<void> {
    const seq = explicitSeq ?? ++this.searchSeq
    try {
      const res = unwrapRemote(await this.ctx.remote.forgeSkills.search(trimmedQuery, 50, true))
      if (seq !== this.searchSeq) return
      this.store.set({
        ...this.store.getSnapshot(),
        searching: false,
        searchResults: res,
      })
    } catch (err) {
      if (seq !== this.searchSeq) return
      const msg = err instanceof Error ? err.message : String(err)
      this.store.set({
        ...this.store.getSnapshot(),
        searching: false,
        error: msg,
        errorCategory: classifyVaultError(msg),
      })
    }
  }

  setLibraryFilter(filter: LibraryFilter): void {
    this.store.set({ ...this.store.getSnapshot(), libraryFilter: filter, sourceFilter: filter })
  }

  setSourceFilter(filter: SourceFilter): void {
    this.setLibraryFilter(filter)
  }

  async inspectSkill(skillId: string): Promise<void> {
    const cur = this.store.getSnapshot()
    if (cur.selectedSkillId === skillId) {
      this.store.set({
        ...cur,
        selectedSkillId: null,
        selectedDetail: null,
        detailLoading: false,
        selectedResourcePath: null,
        selectedResourceContent: null,
        resourceLoading: false,
      })
      return
    }
    this.store.set({
      ...cur,
      selectedSkillId: skillId,
      selectedDetail: null,
      detailLoading: true,
      selectedResourcePath: null,
      selectedResourceContent: null,
      resourceLoading: false,
    })
    try {
      const detail = unwrapRemote(await this.ctx.remote.forgeSkills.get(skillId))
      if (this.store.getSnapshot().selectedSkillId !== skillId) return
      this.store.set({
        ...this.store.getSnapshot(),
        selectedDetail: detail,
        detailLoading: false,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.store.set({
        ...this.store.getSnapshot(),
        detailLoading: false,
        error: msg,
        errorCategory: classifyVaultError(msg),
      })
    }
  }

  async loadResource(skillId: string, relativePath: string): Promise<void> {
    this.store.set({
      ...this.store.getSnapshot(),
      selectedResourcePath: relativePath,
      selectedResourceContent: null,
      resourceLoading: true,
    })
    try {
      const content = unwrapRemote(await this.ctx.remote.forgeSkills.loadResource(skillId, relativePath))
      this.store.set({
        ...this.store.getSnapshot(),
        selectedResourcePath: relativePath,
        selectedResourceContent: content,
        resourceLoading: false,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.store.set({
        ...this.store.getSnapshot(),
        resourceLoading: false,
        error: msg,
        errorCategory: classifyVaultError(msg),
      })
    }
  }

  async setMode(mode: SkillRoutingMode): Promise<void> {
    const snap = this.store.getSnapshot()
    const targetProjectRoot = snap.modeScope === 'project' ? (snap.activeProjectRoot ?? undefined) : undefined
    await this.mutate('mode', async () => {
      unwrapRemote(await this.ctx.remote.forgeSkills.setMode(mode, targetProjectRoot))
      const scopeDesc = targetProjectRoot !== undefined ? 'for current project' : 'globally'
      return `Routing mode updated to "${mode}" (${scopeDesc}).`
    })
  }

  async setEnabled(nameOrId: string, enabled: boolean): Promise<void> {
    await this.mutate('mutate', async () => {
      unwrapRemote(await this.ctx.remote.forgeSkills.setEnabled(nameOrId, enabled))
      return null
    })
  }

  async setTrust(nameOrId: string, trust: SkillTrustLevel): Promise<void> {
    await this.mutate('mutate', async () => {
      unwrapRemote(await this.ctx.remote.forgeSkills.setTrust(nameOrId, trust))
      return null
    })
  }

  async activateInSession(skillName: string): Promise<void> {
    const sessionId = this.store.getSnapshot().activeSessionId
    if (sessionId === null) {
      this.store.set({
        ...this.store.getSnapshot(),
        error: 'Open a chat session first to activate skills for a session.',
        errorCategory: 'config',
      })
      return
    }
    await this.mutate('session', async () => {
      unwrapRemote(await this.ctx.remote.forgeSkills.addSessionSkill(sessionId as never, skillName))
      return `Skill "${skillName}" queued for active session.`
    })
  }

  async deactivateFromSession(skillName: string): Promise<void> {
    const sessionId = this.store.getSnapshot().activeSessionId
    if (sessionId === null) return
    await this.mutate('session', async () => {
      unwrapRemote(await this.ctx.remote.forgeSkills.removeSessionSkill(sessionId as never, skillName))
      return `Skill "${skillName}" removed from active session.`
    })
  }

  async approveSuggestion(skillName: string): Promise<void> {
    const sessionId = this.store.getSnapshot().activeSessionId
    if (sessionId === null) return
    await this.mutate('session', async () => {
      unwrapRemote(await this.ctx.remote.forgeSkills.approveSuggested(sessionId as never, skillName))
      return `Approved "${skillName}" for active session.`
    })
  }

  async removeSkill(nameOrId: string): Promise<void> {
    await this.mutate('mutate', async () => {
      unwrapRemote(await this.ctx.remote.forgeSkills.removeSkill(nameOrId))
      const cur = this.store.getSnapshot()
      if (cur.selectedSkillId === nameOrId) {
        this.store.set({ ...cur, selectedSkillId: null, selectedDetail: null })
      }
      return `Removed "${nameOrId}" from Skill Vault.`
    })
  }

  async reloadSkill(nameOrId: string): Promise<SkillIngestReport | null> {
    let report: SkillIngestReport | null = null
    await this.mutate('reload', async () => {
      const res = unwrapRemote(await this.ctx.remote.forgeSkills.reloadSkill(nameOrId))
      report = res
      return `Refreshed "${nameOrId}" (${res.updated} updated, ${res.unchanged} unchanged, ${res.rejected} rejected).`
    })
    return report
  }

  async syncAntigravity(): Promise<SkillIngestReport | null> {
    let report: SkillIngestReport | null = null
    await this.mutate('sync', async () => {
      const res = unwrapRemote(await this.ctx.remote.forgeSkills.syncAntigravity())
      report = res
      return `Synced Antigravity catalog: ${res.imported} imported, ${res.updated} updated, ${res.unchanged} unchanged, ${res.rejected} rejected.`
    })
    return report
  }

  async importSource(source: string): Promise<SkillIngestReport | null> {
    const trimmed = source.trim()
    if (!trimmed) return null
    let report: SkillIngestReport | null = null
    await this.mutate('import', async () => {
      const res = unwrapRemote(await this.ctx.remote.forgeSkills.installSkill(trimmed))
      report = res
      if (res.discovered === 0) {
        throw new Error(
          `No SKILL.md found at "${trimmed}". Pass a skill folder containing SKILL.md, a direct SKILL.md file path, a parent skills folder, a Git URL, or a .../tree/branch/subdir URL.`,
        )
      }
      const firstRejection = res.rejections[0]?.reasons.join('; ')
      const rejectionHint = firstRejection !== undefined ? ` Rejection reason: ${firstRejection}` : ''
      if (res.imported === 0 && res.updated === 0 && res.unchanged === 0 && res.rejected > 0) {
        throw new Error(`Rejected ${res.rejected} skill(s) from "${trimmed}".${rejectionHint}`)
      }
      return `Imported from ${trimmed}: ${res.imported} new, ${res.updated} updated, ${res.unchanged} unchanged, ${res.rejected} rejected.${rejectionHint}`
    })
    return report
  }

  async reload(): Promise<void> {
    await this.mutate('reload', async () => {
      const reports = unwrapRemote(await this.ctx.remote.forgeSkills.reload())
      const totals = reports.reduce(
        (acc, r) => ({
          imported: acc.imported + r.imported,
          updated: acc.updated + r.updated,
          rejected: acc.rejected + r.rejected,
        }),
        { imported: 0, updated: 0, rejected: 0 },
      )
      return `Reloaded index (${totals.imported} imported, ${totals.updated} updated, ${totals.rejected} rejected).`
    })
  }

  private async mutate(
    actionKind: NonNullable<SkillsSectionState['busyAction']>,
    action: () => Promise<string | null>,
  ): Promise<void> {
    this.store.set({
      ...this.store.getSnapshot(),
      busy: true,
      busyAction: actionKind,
      error: null,
      errorCategory: null,
      notice: null,
    })
    try {
      const notice = await action()
      this.store.set({ ...this.store.getSnapshot(), busy: false, busyAction: null, notice })
      await this.load()
      if (actionKind === 'session' || actionKind === 'mutate') {
        this.notifySessionChange()
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.store.set({
        ...this.store.getSnapshot(),
        busy: false,
        busyAction: null,
        error: msg,
        errorCategory: classifyVaultError(msg),
      })
    }
  }
}

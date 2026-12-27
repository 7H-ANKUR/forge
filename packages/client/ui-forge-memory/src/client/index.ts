/**
 * Browser registration for the FORGE Phase 5 Persistent Project Memory workspace
 * panel (`sidebar.panellist` + `main`) and conversation context dock.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { en, type ForgeMemoryLocaleKey } from './locales.ts'
import { MemoryPage, type MemoryPageInjected } from './MemoryPage.tsx'
import { MemoryPanelIcon } from './MemoryPanelIcon.tsx'
import { SessionMemoryDock, type SessionMemoryDockInjected } from './SessionMemoryDock.tsx'
import { ForgeMemoryController } from './store.ts'

export type { ForgeMemoryLocaleKey } from './locales.ts'
export type { MemoryPageInjected, MemoryPageProps } from './MemoryPage.tsx'
export { MemoryPage } from './MemoryPage.tsx'
export type { SessionMemoryDockInjected, SessionMemoryDockProps } from './SessionMemoryDock.tsx'
export { SessionMemoryDock } from './SessionMemoryDock.tsx'
export type { MemoryErrorCategory, MemoryFilters, MemoryTab, MemoryUiState } from './store.ts'
export { classifyMemoryError, ForgeMemoryController } from './store.ts'

const NS = 'forgeMemory'

/** Panel id shared between `sidebar.panellist` and `main`. */
export const PANEL_ID = 'forge-memory' as MainPanelId

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeMemoryNavigation: {
      openPanel(): void
      openMemory(memoryId: string): void
      openStale(): void
    }
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    forgeMemory: ForgeMemoryLocaleKey
  }
}

interface SessionListSnapshotLike {
  readonly ids?: readonly string[]
  readonly byId?: Readonly<Record<string, {
    readonly id?: string
    readonly cwd?: string
    readonly retainedBy?: Readonly<{ mainView?: number }>
    readonly updatedAt?: number
  }>>
}

interface SessionsLike {
  readonly list?: {
    readonly getSnapshot: () => SessionListSnapshotLike
    readonly subscribe?: (listener: () => void) => () => void
  }
}

interface WorkspacesLike {
  readonly list?: {
    readonly getSnapshot: () => { readonly items?: readonly { readonly path?: string; readonly sessionIds?: readonly string[] }[] }
    readonly subscribe?: (listener: () => void) => () => void
  }
}

function readRuntimeContext(ctx: ClientContext): { sessionId: string | null; projectRoot: string | null } {
  const getter = Reflect.get(ctx, 'get')
  if (typeof getter !== 'function') return { sessionId: null, projectRoot: null }
  const sessions = getter.call(ctx, 'sessions') as SessionsLike | undefined
  const workspaces = getter.call(ctx, 'workspaces') as WorkspacesLike | undefined

  const sessionSnap = sessions?.list?.getSnapshot()
  const ids = sessionSnap?.ids ?? []
  const byId = sessionSnap?.byId ?? {}

  let activeId = ids.find(id => (byId[id]?.retainedBy?.mainView ?? 0) > 0) ?? null
  if (activeId === null && ids.length > 0) {
    let bestTime = Number.NEGATIVE_INFINITY
    for (const id of ids) {
      const t = byId[id]?.updatedAt ?? 0
      if (t >= bestTime) {
        bestTime = t
        activeId = id
      }
    }
  }

  let projectRoot = activeId !== null ? (byId[activeId]?.cwd ?? null) : null
  if ((projectRoot === null || projectRoot === '') && workspaces?.list?.getSnapshot !== undefined) {
    const wsItems = workspaces.list.getSnapshot().items ?? []
    if (activeId !== null) {
      const matchingWs = wsItems.find(ws => ws.sessionIds?.includes(activeId))
      projectRoot = matchingWs?.path ?? null
    }
    if ((projectRoot === null || projectRoot === '') && wsItems.length > 0) {
      projectRoot = wsItems[0]?.path ?? null
    }
  }

  return {
    sessionId: activeId,
    projectRoot: projectRoot !== null && projectRoot !== '' ? projectRoot : null,
  }
}

export const inject = ['slots', 'locale', 'remote', 'remote.forgeMemory', 'layout']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh: en }), 'ui-forge-memory: locale dictionary')

  const controller = new ForgeMemoryController(ctx)
  const t = ctx.locale.bind(NS) as MemoryPageInjected['t']

  const openPanel = (): void => {
    ctx.layout.selectPanel(PANEL_ID)
  }
  const openMemory = (memoryId: string): void => {
    ctx.layout.selectPanel(PANEL_ID)
    controller.setTab('all')
    void controller.selectMemory(memoryId)
  }
  const openStale = (): void => {
    ctx.layout.selectPanel(PANEL_ID)
    controller.openStaleReview()
  }

  ctx.effect(() => {
    const disposeNav = ctx.reflect.provide('forgeMemoryNavigation', {
      openPanel,
      openMemory,
      openStale,
    })
    return () => {
      void disposeNav()
    }
  }, 'ui-forge-memory: navigation service')

  ctx.effect(() => {
    const syncCtx = (): void => {
      controller.syncRuntimeContext(readRuntimeContext(ctx))
    }
    syncCtx()

    const refresh = (): void => {
      syncCtx()
      if (controller.store.getSnapshot().status === 'idle') return
      void controller.load()
    }

    const disposers: Array<() => void> = [
      ctx.remote.$on('forge-memory/changed', refresh),
      ctx.on('connection/reset', refresh),
    ]

    const getter = Reflect.get(ctx, 'get')
    if (typeof getter === 'function') {
      const sessions = getter.call(ctx, 'sessions') as SessionsLike | undefined
      const workspaces = getter.call(ctx, 'workspaces') as WorkspacesLike | undefined
      const unsubSessions = sessions?.list?.subscribe?.(syncCtx)
      if (unsubSessions !== undefined) disposers.push(unsubSessions)
      const unsubWorkspaces = workspaces?.list?.subscribe?.(syncCtx)
      if (unsubWorkspaces !== undefined) disposers.push(unsubWorkspaces)
    }

    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'ui-forge-memory: remote invalidation & context subscription')

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 2,
    label: () => t('panel'),
    locale: NS,
  }, MemoryPanelIcon))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: (): MemoryPageInjected => ({
      controller,
      hooks: { snapshot: controller.store },
      t,
    }),
  }, MemoryPage))

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'forge-session-memory',
    order: 6,
    locale: NS,
    inject: (sessionId: SessionId): SessionMemoryDockInjected => ({
      sessionId,
      t,
      openMemory,
      subscribe: (listener) => {
        const unsubLocal = controller.subscribeSessionChanges(listener)
        const unsubRemote = ctx.remote.$on('forge-memory/changed', listener)
        const unsubReset = ctx.on('connection/reset', listener)
        return () => {
          unsubLocal()
          unsubRemote()
          unsubReset()
        }
      },
      getSessionMemoryState: async (id) => {
        const res = await ctx.remote.forgeMemory.sessionMemoryState(id)
        return res.ok ? res.value : null
      },
    }),
  }, SessionMemoryDock))
}

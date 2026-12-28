/**
 * Browser registration for the FORGE Phase 7 Interactive Code Graph Viewer
 * (`forge-code-graph`) and read-only Git Diffs panel (`forge-diffs`).
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { CodeGraphPage, type CodeGraphPageInjected } from './CodeGraphPage.tsx'
import { DiffsPage, type DiffsPageInjected } from './DiffsPage.tsx'
import { en, type ForgeCodeGraphLocaleKey } from './locales.ts'
import { CodeGraphPanelIcon, DiffsPanelIcon } from './PanelIcons.tsx'
import { ForgeCodeGraphController } from './store.ts'

export { CodeGraphPage, type CodeGraphPageInjected, type CodeGraphPageProps } from './CodeGraphPage.tsx'
export { DiffsPage, type DiffsPageInjected, type DiffsPageProps } from './DiffsPage.tsx'
export type { ForgeCodeGraphLocaleKey } from './locales.ts'
export { buildCanvasGraph, ForgeCodeGraphController, type CodeGraphMode, type CodeGraphUiState } from './store.ts'

const NS = 'forgeCodeGraph'

export const CODE_GRAPH_PANEL_ID = 'forge-code-graph' as MainPanelId
export const DIFFS_PANEL_ID = 'forge-diffs' as MainPanelId

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeCodeGraphNavigation: {
      openGraph(): void
      openDiffs(): void
    }
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    forgeCodeGraph: ForgeCodeGraphLocaleKey
  }
}

interface SessionListSnapshotLike {
  readonly ids?: readonly string[]
  readonly byId?: Readonly<Record<string, {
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

function readActiveProjectRoot(ctx: ClientContext): string | null {
  const getter = Reflect.get(ctx, 'get')
  if (typeof getter !== 'function') return null
  const sessions = getter.call(ctx, 'sessions') as SessionsLike | undefined
  const workspaces = getter.call(ctx, 'workspaces') as WorkspacesLike | undefined

  const sessionSnap = sessions?.list?.getSnapshot()
  const ids = sessionSnap?.ids ?? []
  const byId = sessionSnap?.byId ?? {}

  let activeId = ids.find(id => (byId[id]?.retainedBy?.mainView ?? 0) > 0) ?? null
  if (activeId === null && ids.length > 0) {
    let bestTime = Number.NEGATIVE_INFINITY
    for (const id of ids) {
      const time = byId[id]?.updatedAt ?? 0
      if (time >= bestTime) {
        bestTime = time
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

  return projectRoot !== null && projectRoot !== '' ? projectRoot : null
}

export const inject = ['slots', 'locale', 'remote', 'layout']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh: en }), 'ui-forge-code-graph: locale dictionary')

  const controller = new ForgeCodeGraphController(ctx)
  const t = ctx.locale.bind(NS) as CodeGraphPageInjected['t']

  const openGraph = (): void => { ctx.layout.selectPanel(CODE_GRAPH_PANEL_ID) }
  const openDiffs = (): void => { ctx.layout.selectPanel(DIFFS_PANEL_ID) }

  ctx.effect(() => {
    const disposeNav = ctx.reflect.provide('forgeCodeGraphNavigation', { openGraph, openDiffs })
    return () => { void disposeNav() }
  }, 'ui-forge-code-graph: navigation service')

  ctx.effect(() => {
    const sync = (): void => { controller.syncProjectRoot(readActiveProjectRoot(ctx)) }
    sync()
    const disposers: Array<() => void> = [ctx.on('connection/reset', sync)]
    const getter = Reflect.get(ctx, 'get')
    if (typeof getter === 'function') {
      const sessions = getter.call(ctx, 'sessions') as SessionsLike | undefined
      const workspaces = getter.call(ctx, 'workspaces') as WorkspacesLike | undefined
      const unsubSessions = sessions?.list?.subscribe?.(sync)
      if (unsubSessions !== undefined) disposers.push(unsubSessions)
      const unsubWorkspaces = workspaces?.list?.subscribe?.(sync)
      if (unsubWorkspaces !== undefined) disposers.push(unsubWorkspaces)
    }
    return () => { for (const d of disposers) d() }
  }, 'ui-forge-code-graph: workspace subscription')

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: CODE_GRAPH_PANEL_ID,
    order: 3,
    label: () => t('panelGraph'),
    locale: NS,
  }, CodeGraphPanelIcon))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: DIFFS_PANEL_ID,
    order: 4,
    label: () => t('panelDiffs'),
    locale: NS,
  }, DiffsPanelIcon))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: CODE_GRAPH_PANEL_ID,
    locale: NS,
    inject: (): CodeGraphPageInjected => ({
      controller,
      hooks: { snapshot: controller.store },
      t,
    }),
  }, CodeGraphPage))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: DIFFS_PANEL_ID,
    locale: NS,
    inject: (): DiffsPageInjected => ({
      controller,
      hooks: { snapshot: controller.store },
      t,
    }),
  }, DiffsPage))
}

/**
 * Browser registration for the FORGE Skills Settings panel.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { en, zh, ja, es, fr, de, ru, pt, type ForgeSkillsKey } from './locales.ts'
import { SkillsSettingsStore } from './store.ts'
import { SkillsSection, type SkillsSectionInjected } from './SkillsSection.tsx'
import { SessionSkillDock, type SessionSkillDockInjected } from './SessionSkillDock.tsx'

export type { SkillsSectionInjected, SkillsSectionProps } from './SkillsSection.tsx'
export type { SessionSkillDockInjected, SessionSkillDockProps } from './SessionSkillDock.tsx'
export { SessionSkillDock } from './SessionSkillDock.tsx'
export type { ForgeSkillsKey } from './locales.ts'
export type { ModeScope, SkillsSectionState, LibraryFilter, SourceFilter, VaultErrorCategory } from './store.ts'
export { SkillsSettingsStore, classifyVaultError } from './store.ts'
export { formatSkillDisplayName, formatSkillCategory } from './format.ts'

const NS = 'settings.skills'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    'settings.skills': ForgeSkillsKey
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
  const getter = (ctx as unknown as { get?: (key: string) => unknown }).get
  const sessions = getter?.call(ctx, 'sessions') as SessionsLike | undefined
  const workspaces = getter?.call(ctx, 'workspaces') as WorkspacesLike | undefined

  const sessionSnap = sessions?.list?.getSnapshot?.()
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

export const inject = ['slots', 'locale', 'remote', 'remote.forgeSkills']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }), 'ui-forge-skills: locale dictionary')

  const controller = new SkillsSettingsStore(ctx)
  const t = ctx.locale.bind(NS) as SkillsSectionInjected['t']

  const injected = (): SkillsSectionInjected => ({
    controller,
    hooks: { snapshot: controller.store },
    t,
  })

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
      ctx.remote.$on('forge-skills/changed', refresh),
      ctx.on('connection/reset', refresh),
    ]

    const getter = (ctx as unknown as { get?: (key: string) => unknown }).get
    const sessions = getter?.call(ctx, 'sessions') as SessionsLike | undefined
    const workspaces = getter?.call(ctx, 'workspaces') as WorkspacesLike | undefined
    const unsubSessions = sessions?.list?.subscribe?.(syncCtx)
    if (unsubSessions !== undefined) disposers.push(unsubSessions)
    const unsubWorkspaces = workspaces?.list?.subscribe?.(syncCtx)
    if (unsubWorkspaces !== undefined) disposers.push(unsubWorkspaces)

    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'ui-forge-skills: remote invalidation & context subscription')

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'forge-skills',
    order: 25,
    label: () => t('nav'),
    inject: injected,
  }, SkillsSection))

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'forge-session-skills',
    order: 5,
    locale: NS,
    inject: (sessionId: SessionId): SessionSkillDockInjected => ({
      sessionId,
      t,
      subscribe: (listener) => {
        const unsubLocal = controller.subscribeSessionChanges(listener)
        const unsubRemote = ctx.remote.$on('forge-skills/changed', listener)
        const unsubReset = ctx.on('connection/reset', listener)
        return () => {
          unsubLocal()
          unsubRemote()
          unsubReset()
        }
      },
      getSessionState: async (id) => {
        const res = await ctx.remote.forgeSkills.sessionState(id as never)
        return res.ok ? res.value : null
      },
      removeSessionSkill: async (id, skillName) => {
        await ctx.remote.forgeSkills.removeSessionSkill(id as never, skillName)
        controller.notifySessionChange()
        if (controller.store.getSnapshot().status !== 'idle') {
          void controller.load()
        }
      },
      approveSuggested: async (id, skillName) => {
        await ctx.remote.forgeSkills.approveSuggested(id as never, skillName)
        controller.notifySessionChange()
        if (controller.store.getSnapshot().status !== 'idle') {
          void controller.load()
        }
      },
    }),
  }, SessionSkillDock))
}

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { en, type ForgeMcpHubLocaleKey } from './locales.ts'
import { McpHubPage, type McpHubPageInjected } from './McpHubPage.tsx'
import { McpHubPanelIcon } from './McpHubPanelIcon.tsx'
import { ForgeMcpHubController } from './store.ts'

export type { ForgeMcpHubLocaleKey } from './locales.ts'
export type { McpHubPageInjected, McpHubPageProps } from './McpHubPage.tsx'
export { McpHubPage } from './McpHubPage.tsx'
export type { McpHubTab, McpHubUiState } from './store.ts'
export { ForgeMcpHubController } from './store.ts'

const NS = 'forgeMcpHub'
export const PANEL_ID = 'forge-mcp-hub' as MainPanelId

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    forgeMcpHub: ForgeMcpHubLocaleKey
  }
}

export const inject = ['slots', 'locale', 'remote', 'remote.forgeMcpHub', 'layout']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh: en }), 'ui-forge-mcp-hub: locale dictionary')
  const controller = new ForgeMcpHubController(ctx)
  const t = ctx.locale.bind(NS) as McpHubPageInjected['t']

  ctx.effect(() => {
    const refresh = (): void => {
      if (controller.store.getSnapshot().status === 'idle') return
      void controller.load()
    }
    const d1 = ctx.remote.$on('forge-mcp-hub/changed', refresh)
    const d2 = ctx.on('connection/reset', refresh)
    return () => { d1(); d2() }
  }, 'ui-forge-mcp-hub: remote subscription')

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 4,
    label: () => t('panel'),
    locale: NS,
  }, McpHubPanelIcon))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: (): McpHubPageInjected => ({
      controller,
      hooks: { snapshot: controller.store },
      t,
    }),
  }, McpHubPage))
}

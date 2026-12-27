import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { en, type ForgeModelHubLocaleKey } from './locales.ts'
import { ModelHubPage, type ModelHubPageInjected } from './ModelHubPage.tsx'
import { ModelHubPanelIcon } from './ModelHubPanelIcon.tsx'
import { ForgeModelHubController } from './store.ts'

export type { ForgeModelHubLocaleKey } from './locales.ts'
export type { ModelHubPageInjected, ModelHubPageProps } from './ModelHubPage.tsx'
export { ModelHubPage } from './ModelHubPage.tsx'
export type { ModelHubTab, ModelHubUiState } from './store.ts'
export { ForgeModelHubController } from './store.ts'

const NS = 'forgeModelHub'
export const PANEL_ID = 'forge-model-hub' as MainPanelId

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    forgeModelHub: ForgeModelHubLocaleKey
  }
}

export const inject = ['slots', 'locale', 'remote', 'remote.forgeModelHub', 'layout']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh: en }), 'ui-forge-model-hub: locale dictionary')
  const controller = new ForgeModelHubController(ctx)
  const t = ctx.locale.bind(NS) as ModelHubPageInjected['t']

  ctx.effect(() => {
    const refresh = (): void => {
      if (controller.store.getSnapshot().status === 'idle') return
      void controller.load()
    }
    const d1 = ctx.remote.$on('forge-model-hub/changed', refresh)
    const d2 = ctx.on('connection/reset', refresh)
    return () => { d1(); d2() }
  }, 'ui-forge-model-hub: remote subscription')

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 3,
    label: () => t('panel'),
    locale: NS,
  }, ModelHubPanelIcon))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: (): ModelHubPageInjected => ({
      controller,
      hooks: { snapshot: controller.store },
      t,
    }),
  }, ModelHubPage))
}

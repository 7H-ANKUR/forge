/** FORGE official brand occupants for sidebar mark/name and hero mark slots. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { OfficialBrandMark, OfficialBrandName } from './Brand.tsx'

/** Required services: the UI slot registry, locale dictionary, and `theme` service. */
export const inject = ['slots', 'locale', 'theme']

/**
 * Register the official FORGE icon mark and wordmark across sidebar and blank hero surfaces.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind('common')
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark' }, OfficialBrandMark))
  ctx.slots.inject('sidebar.brand.name', () =>
    ctx.slots.register({ name: 'sidebar.brand.name', inject: () => ({ brandTitle: t('brand.localBuild') }) }, OfficialBrandName))
  ctx.slots.inject('conversation.hero.brand.mark', () =>
    ctx.slots.register({ name: 'conversation.hero.brand.mark' }, OfficialBrandMark))
}

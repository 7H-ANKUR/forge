/**
 * Browser registration for FORGE Phase 7.2 Settings panels:
 * Code Graph Viewer, Memory Inspector, Usage Dashboard, and MCP Manager.
 * Preserves the existing application shell and `ui-forge-skills` intact.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { CodeGraphSection } from './CodeGraphSection.tsx'
import { McpSection } from './McpSection.tsx'
import { MemorySection } from './MemorySection.tsx'
import { UsageSection } from './UsageSection.tsx'
import type { ForgeRemoteNamespaces } from './remote-types.ts'
import { CodeGraphPanelStore, McpPanelStore, MemoryPanelStore, UsagePanelStore } from './stores.ts'

export { CodeGraphSection, MemorySection, UsageSection, McpSection }
export { CodeGraphPanelStore, MemoryPanelStore, UsagePanelStore, McpPanelStore }
export type * from './remote-types.ts'
export type { CodeGraphPanelState, MemoryPanelState, UsagePanelState, McpPanelState } from './stores.ts'

function readRemote(ctx: ClientContext): ForgeRemoteNamespaces | undefined {
  return (ctx as unknown as { remote?: ForgeRemoteNamespaces }).remote
}

export const inject = ['slots']

export function apply(ctx: ClientContext): void {
  const getRemote = (): ForgeRemoteNamespaces | undefined => readRemote(ctx)
  const codeGraphCtrl = new CodeGraphPanelStore(getRemote)
  const memoryCtrl = new MemoryPanelStore(getRemote)
  const usageCtrl = new UsagePanelStore(getRemote)
  const mcpCtrl = new McpPanelStore(getRemote)

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'forge-code-graph',
    order: 26,
    label: () => 'Code Graph',
    inject: () => ({ controller: codeGraphCtrl }),
  }, CodeGraphSection))

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'forge-memory',
    order: 27,
    label: () => 'Project Memory',
    inject: () => ({ controller: memoryCtrl }),
  }, MemorySection))

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'forge-usage',
    order: 28,
    label: () => 'Usage & Budgets',
    inject: () => ({ controller: usageCtrl }),
  }, UsageSection))

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'forge-mcp',
    order: 29,
    label: () => 'MCP Manager',
    inject: () => ({ controller: mcpCtrl }),
  }, McpSection))
}

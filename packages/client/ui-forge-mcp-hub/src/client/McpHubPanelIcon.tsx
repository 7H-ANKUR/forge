import type { ReactNode } from 'react'
import { IconAppsAddOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

export function McpHubPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconAppsAddOutlineRegular size={size} />
}

/** Sidebar icons for the FORGE Phase 7 Code Graph and Diffs workspace panels. */

import type { ReactNode } from 'react'
import { IconBranchOutlineRegular, IconFilesDiffOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

export function CodeGraphPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconBranchOutlineRegular size={size} />
}

export function DiffsPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconFilesDiffOutlineRegular size={size} />
}

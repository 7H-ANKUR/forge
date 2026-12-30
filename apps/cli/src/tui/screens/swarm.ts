/**
 * FORGE Live Subagents & Swarm Monitor — modeled directly on `forge_cli_subagents_swarm`.
 *
 * Renders the real delegation tree (with Unicode half-block pixel robot faces),
 * real live activity/message feed, selected post detail pane, and the real
 * Agent Teams shared task board (when enabled).
 */

import type { SwarmAgentState, TuiState } from '../state/types.ts'
import {
  AVATAR_PALETTES,
  centerVisible,
  formatFullTime,
  formatShortTime,
  padEndVisible,
  renderPixelAvatar,
  truncateVisible,
  visibleWidth,
  wrapText,
  type TuiTheme,
} from '../theme/theme.ts'

function stateBadge(theme: TuiTheme, state: SwarmAgentState): string {
  switch (state) {
    case 'running':
      return theme.success('● working')
    case 'starting':
      return theme.warning('● starting')
    case 'waiting':
      return theme.warning('○ waiting')
    case 'needs_approval':
      return theme.warning('! approval')
    case 'completed':
      return theme.success('✓ done')
    case 'failed':
      return theme.error('✗ failed')
    case 'stopping':
      return theme.warning('○ stopping')
    case 'unavailable':
      return theme.muted('· unavailable')
    case 'inactive':
    default:
      return theme.muted('· inactive')
  }
}

export function renderSwarmScreen(
  state: TuiState,
  theme: TuiTheme,
  cols: number,
  rows: number,
): string[] {
  const width = Math.max(50, cols)
  const height = Math.max(20, rows)
  const lines: string[] = []

  // Minimal top bar (matching Stitch: `~/project`)
  const topLeft = ` ${theme.muted(`~/${state.workspaceName}`)}`
  const teamLabel = !state.teamAvailable
    ? theme.muted('team: unavailable')
    : state.teamEnabled
      ? theme.success('team: enabled')
      : theme.muted('team: off (T to enable)')
  const topGap = Math.max(2, width - visibleWidth(topLeft) - visibleWidth(teamLabel) - 2)
  lines.push(`${topLeft}${' '.repeat(topGap)}${teamLabel} `)

  // Centered fading orange→white FORGE header + swarm subtitle
  const logoLines = width >= 54 && height >= 28 ? theme.bigWordmark() : [theme.wordmark()]
  for (const logoLine of logoLines) lines.push(centerVisible(logoLine, width))
  const followText = state.swarmFollow ? theme.success('follow: on') : theme.muted('follow: off')
  const taskTitle = truncateVisible(state.sessionTitle || 'active session', 32)
  const sub = `${theme.muted('swarm ·')} ${theme.text(`"${taskTitle}"`)} ${theme.muted('·')} ${followText}`
  lines.push(centerVisible(sub, width))
  lines.push(theme.border('─'.repeat(width)))

  // Horizontal Agent Roster strip with Unicode pixel robot faces (up to 4 columns)
  const roster = state.swarmAgents.slice(0, width >= 96 ? 4 : 2)
  const colCount = Math.max(1, roster.length)
  const colWidth = Math.floor((width - 2) / colCount)
  const row0: string[] = []
  const row1: string[] = []
  const row2: string[] = []

  for (let i = 0; i < roster.length; i++) {
    const agent = roster[i]
    if (!agent) continue
    const [faceTop, faceMid] = renderPixelAvatar(theme, agent.paletteIndex)
    const pal = AVATAR_PALETTES[agent.paletteIndex % AVATAR_PALETTES.length] ?? AVATAR_PALETTES[0]
    const isSelected = state.swarmPane === 'roster' && i === state.swarmSelectedIndex
    const nameStyled = isSelected
      ? theme.underline(theme.bold(theme.fg(pal.label, truncateVisible(agent.name, colWidth - 9))))
      : theme.fg(pal.label, truncateVisible(agent.name, colWidth - 9))
    row0.push(padEndVisible(` ${faceTop}  ${nameStyled}`, colWidth))
    row1.push(padEndVisible(` ${faceMid}  ${stateBadge(theme, agent.state)}`, colWidth))
    row2.push(padEndVisible(`        ${theme.muted(truncateVisible(agent.lastActivity, colWidth - 9))}`, colWidth))
  }
  lines.push(row0.join(''))
  lines.push(row1.join(''))
  lines.push(row2.join(''))
  lines.push(theme.border('─'.repeat(width)))

  // Optional shared task board summary (only when Team mode is enabled & tasks exist)
  const showTasks = state.teamEnabled && state.swarmTasks.length > 0
  const taskReserve = showTasks ? Math.min(5, state.swarmTasks.length + 2) : 0
  const detailReserve = 5
  const feedHeight = Math.max(4, height - lines.length - taskReserve - detailReserve - 2)

  // Activity & Message Feed
  const feed = state.swarmActivity
  const feedLabel = state.swarmPane === 'feed'
    ? theme.bold(theme.text(' ACTIVITY & MESSAGES'))
    : theme.muted(' ACTIVITY & MESSAGES')
  lines.push(`${feedLabel} ${theme.dim(`(${String(feed.length)} real events)`)}`)

  if (feed.length === 0) {
    lines.push(`   ${theme.muted('No subagent or tool activity yet.')}`)
    lines.push(`   ${theme.dim('Delegate a task in chat (e.g. "run 2 subagents in parallel") or press Esc to return.')}`)
    for (let i = 2; i < feedHeight - 1; i++) lines.push('')
  } else {
    const selectedFeedIdx = state.swarmFollow && state.swarmPane !== 'feed'
      ? feed.length - 1
      : Math.max(0, Math.min(feed.length - 1, state.swarmSelectedIndex))
    const visibleCount = Math.max(1, feedHeight - 1)
    const startIdx = Math.max(0, Math.min(feed.length - visibleCount, selectedFeedIdx - visibleCount + 2))
    const slice = feed.slice(startIdx, startIdx + visibleCount)

    for (let i = 0; i < slice.length; i++) {
      const ev = slice[i]
      if (!ev) continue
      const absIdx = startIdx + i
      const isSelected = state.swarmPane === 'feed' && absIdx === selectedFeedIdx
      const num = isSelected ? theme.info(`#${String(ev.seq)}`) : theme.text(`#${String(ev.seq)}`)
      const time = theme.muted(formatShortTime(ev.timestamp))
      const sender = ev.agentName === 'coordinator' ? theme.warning(ev.agentName) : theme.info(ev.agentName)
      const recipient = ev.recipientName ? ` ${theme.text(`@${ev.recipientName}`)}` : ''
      const body = truncateVisible(ev.summary, width - visibleWidth(`#00 00:00 ${ev.agentName} `) - 8)
      const rawLine = ` ${num} ${time} ${sender}${recipient}  ${isSelected ? theme.text(body) : theme.muted(body)}`
      if (isSelected) {
        lines.push(`${theme.accentBar('#60A5FA')}${theme.surface(padEndVisible(rawLine, width - 1))}`)
      } else {
        lines.push(` ${rawLine}`)
      }
    }
    for (let i = slice.length; i < visibleCount; i++) lines.push('')
  }

  lines.push(theme.border('─'.repeat(width)))

  // Selected message / event detail pane
  const selectedEv = feed.length > 0
    ? feed[Math.max(0, Math.min(feed.length - 1, state.swarmPane === 'feed' ? state.swarmSelectedIndex : feed.length - 1))]
    : undefined
  if (selectedEv) {
    lines.push(` ${theme.muted(`Event #${String(selectedEv.seq)} · ${selectedEv.agentName} · ${formatFullTime(selectedEv.timestamp)}`)}`)
    const detailLines = wrapText(selectedEv.detail || selectedEv.summary, width - 4).slice(0, 3)
    for (const dl of detailLines) lines.push(` ${theme.text(dl)}`)
    for (let i = detailLines.length; i < 3; i++) lines.push('')
  } else if (state.swarmError) {
    lines.push(` ${theme.error(truncateVisible(state.swarmError, width - 4))}`)
    lines.push(''); lines.push(''); lines.push('')
  } else {
    lines.push(` ${theme.muted('Note: Subagents in Agent Teams share the same checkout — check write-scope warnings.')}`)
    lines.push(''); lines.push(''); lines.push('')
  }

  // Shared Task Board (real ctx.agentTeams projection)
  if (showTasks) {
    lines.push(theme.border('─'.repeat(width)))
    const taskTitleLine = state.swarmPane === 'tasks' ? theme.bold(theme.text(' SHARED TASK BOARD')) : theme.muted(' SHARED TASK BOARD')
    lines.push(taskTitleLine)
    for (const task of state.swarmTasks.slice(0, 3)) {
      const mark = task.status === 'completed'
        ? theme.success('✓')
        : task.status === 'in_progress'
          ? theme.warning('●')
          : theme.muted('○')
      const owner = task.ownerName ? theme.muted(task.ownerName) : theme.dim('unassigned')
      const warn = task.writeScopeWarnings.length > 0 ? ` ${theme.warning('[overlap]')}` : ''
      lines.push(`   ${mark} ${truncateVisible(task.subject, width - 32)}  ${owner}${warn}`)
    }
  }

  while (lines.length < height - 1) lines.push('')
  const postMeta = feed.length > 0
    ? theme.muted(`Post ${String(Math.min(feed.length, (state.swarmSelectedIndex % feed.length) + 1))}/${String(feed.length)}`)
    : theme.muted(`${String(state.swarmAgents.length)} agent(s)`)
  const footerLeft = ` ${theme.text('tab')} ${theme.muted('pane')}  ${theme.text('enter')} ${theme.muted('inspect')}  ${theme.text('m')} ${theme.muted('message')}  ${theme.text('t')} ${theme.muted('team')}  ${theme.text('f')} ${theme.muted('follow')}  ${theme.text('esc')} ${theme.muted('back')}`
  const fGap = Math.max(2, width - visibleWidth(footerLeft) - visibleWidth(postMeta) - 2)
  lines.push(`${footerLeft}${' '.repeat(fGap)}${postMeta} `)

  return lines.slice(0, height)
}

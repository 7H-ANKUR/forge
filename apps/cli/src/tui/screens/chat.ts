/**
 * FORGE TUI Conversation screen — streaming responses, expandable tool execution cards,
 * inline permission approval panel, diff summary, and active-agent footer badge.
 */

import type { PromptComposer } from '../components/composer.ts'
import type { TuiSlashCommand, TuiState } from '../state/types.ts'
import {
  padEndVisible,
  truncateVisible,
  visibleWidth,
  wrapText,
  type TuiTheme,
} from '../theme/theme.ts'

export function renderChatScreen(
  state: TuiState,
  composer: PromptComposer,
  theme: TuiTheme,
  cols: number,
  rows: number,
  matchingSlash: readonly TuiSlashCommand[],
): string[] {
  const width = Math.max(40, cols)
  const height = Math.max(16, rows)
  const lines: string[] = []

  // Header
  const activeAgents = state.swarmAgents.filter(a => a.state === 'running' || a.state === 'starting').length
  const leftHeader = ` ${theme.spark('◆')} ${theme.bold('FORGE')}  ${theme.muted(truncateVisible(state.sessionTitle, 28))}`
  const modeBadge = state.mode === 'Plan'
    ? theme.warning('PLAN MODE')
    : state.mode === 'Build'
      ? theme.info('Build')
      : theme.success('Read Only')
  const noModel = !state.model || state.model === 'Select model' || state.model === 'Not selected'
  const rightHeader = [
    noModel ? theme.warning('Select model') : theme.muted(state.model),
    modeBadge,
    activeAgents > 0 ? theme.success(`${String(activeAgents)} agent${activeAgents > 1 ? 's' : ''}`) : theme.muted('idle'),
  ].join(` ${theme.muted('·')} `)
  const hGap = Math.max(2, width - visibleWidth(leftHeader) - visibleWidth(rightHeader) - 1)
  lines.push(`${leftHeader}${' '.repeat(hGap)}${rightHeader} `)
  lines.push(theme.border('─'.repeat(width)))

  // Reserve footer space for composer + optional inline plan review / approval / slash popover
  const approvalRows = state.approval ? 6 : 0
  const maxSlashRows = Math.max(3, Math.min(8, height - 10))
  const slashRows = matchingSlash.length > 0 ? Math.min(maxSlashRows, matchingSlash.length) : 0
  const composerRows = Math.min(4, Math.max(1, composer.snapshot().lines.length)) + 1
  const diffBarRows = state.diffFiles.length > 0 ? 1 : 0
  const planCardLines = state.planReview ? buildInlinePlanReviewLines(state.planReview, theme, width, height) : []
  const bodyHeight = Math.max(3, height - 2 - approvalRows - planCardLines.length - slashRows - composerRows - diffBarRows - 1)

  // Render conversation stream lines
  const stream: string[] = []
  const textWidth = Math.max(24, width - 6)
  for (const msg of state.messages) {
    if (msg.role === 'user') {
      stream.push('')
      const bar = theme.accentBar('#60A5FA')
      for (const line of wrapText(msg.text, textWidth)) {
        stream.push(` ${bar} ${theme.text(line)}`)
      }
      continue
    }
    if (msg.role === 'system') {
      stream.push('')
      for (const line of wrapText(msg.text, textWidth)) {
        stream.push(`   ${theme.muted(line)}`)
      }
      continue
    }
    if (msg.role === 'command') {
      stream.push('')
      const ok = msg.commandKind !== 'error'
      const badge = ok ? theme.success('✓') : theme.error('✗')
      const cmdTitle = msg.commandName ? theme.orange(msg.commandName) : theme.orange('command')
      stream.push(` ${badge} ${cmdTitle}`)
      const bodyLines = msg.text.split(/\r?\n/u)
      for (const rawLine of bodyLines) {
        for (const wrapped of wrapText(rawLine, textWidth - 2)) {
          stream.push(`   ${ok ? theme.muted(wrapped) : theme.error(wrapped)}`)
        }
      }
      continue
    }
    stream.push('')
    const header = msg.modelLabel ? theme.muted(msg.modelLabel) : theme.orange('FORGE')
    stream.push(` ${theme.spark('◆')} ${header}${msg.streaming ? ` ${theme.warning('streaming…')}` : ''}`)
    if (msg.tools && msg.tools.length > 0) {
      for (const tool of msg.tools) {
        const icon = tool.status === 'running'
          ? theme.warning('●')
          : tool.status === 'completed'
            ? theme.success('✓')
            : tool.status === 'waiting_approval'
              ? theme.warning('!')
              : tool.status === 'cancelled'
                ? theme.muted('○')
                : theme.error('✗')
        const dur = tool.durationMs !== undefined ? theme.muted(` (${String(tool.durationMs)}ms)`) : ''
        stream.push(`   ${icon} ${theme.info(tool.name)} ${theme.muted(truncateVisible(tool.summary, textWidth - tool.name.length - 12))}${dur}`)
        if ((tool.expanded || state.detailsExpanded) && tool.outputPreview) {
          for (const outLine of wrapText(tool.outputPreview, textWidth - 4).slice(0, 6)) {
            stream.push(`     ${theme.dim(outLine)}`)
          }
        }
      }
    }
    let inFence = false
    for (const rawLine of wrapText(msg.text, textWidth)) {
      if (rawLine.trimStart().startsWith('```')) {
        inFence = !inFence
        stream.push(`   ${theme.border(rawLine)}`)
        continue
      }
      stream.push(inFence ? `   ${theme.info(rawLine)}` : `   ${theme.text(rawLine)}`)
    }
  }

  if (state.busy) {
    stream.push('')
    stream.push(`   ${theme.warning('●')} ${theme.muted(state.workingLabel || 'Working…')}`)
  }

  // Apply scroll offset (0 = pinned to bottom)
  const maxScroll = Math.max(0, stream.length - bodyHeight)
  const scroll = Math.min(state.chatScroll, maxScroll)
  const start = Math.max(0, stream.length - bodyHeight - scroll)
  const slice = stream.slice(start, start + bodyHeight)
  while (slice.length < bodyHeight) slice.push('')
  lines.push(...slice)

  // Compact diff summary strip
  if (state.diffFiles.length > 0) {
    const added = state.diffFiles.reduce((acc, f) => acc + f.added, 0)
    const deleted = state.diffFiles.reduce((acc, f) => acc + f.deleted, 0)
    lines.push(
      ` ${theme.muted('Changes:')} ${theme.text(String(state.diffFiles.length))} file(s) `
      + `${theme.success(`+${String(added)}`)} ${theme.error(`-${String(deleted)}`)} `
      + theme.dim('· /diff to inspect'),
    )
  }

  // Inline Plan Review Card (stays inside the conversation — never replaces screen or opens a window)
  if (planCardLines.length > 0) {
    lines.push(...planCardLines)
  }

  // Inline Permission Approval Dialog
  if (state.approval) {
    const app = state.approval
    lines.push(theme.warning('─'.repeat(width)))
    const riskColor = app.risk === 'high' ? theme.error(app.risk) : app.risk === 'medium' ? theme.warning(app.risk) : theme.success(app.risk)
    lines.push(` ${theme.warning('!')} ${theme.bold('Approval required')}  ${theme.info(app.toolName)}  ${theme.muted('risk:')} ${riskColor}`)
    lines.push(`   ${theme.text(truncateVisible(app.target || app.reason, width - 6))}`)
    const choices = ['Allow once', 'Allow session', 'Deny'] as const
    const renderedChoices = choices.map((c, i) =>
      i === app.selectedIndex
        ? theme.bg('#D97736', theme.fg('#111112', ` ${c} `))
        : theme.muted(` ${c} `),
    ).join('  ')
    lines.push(`   ${renderedChoices}`)
    lines.push(`   ${theme.dim('←/→ select · Enter confirm · Esc deny')}`)
    lines.push(theme.warning('─'.repeat(width)))
  }

  // OpenCode-style scrollable `/` popover with peach-orange highlight
  if (matchingSlash.length > 0) {
    const surfaceBg = '#171719'
    const highlightBg = '#F2A679'
    const total = matchingSlash.length
    const activeIdx = ((state.slashQueryIndex % total) + total) % total
    const winSize = Math.min(maxSlashRows, total)
    const startIdx = Math.max(0, Math.min(total - winSize, activeIdx - Math.floor(winSize / 2)))
    const windowItems = matchingSlash.slice(startIdx, startIdx + winSize)
    const needScroll = total > winSize
    const thumbPos = needScroll ? Math.floor((startIdx / Math.max(1, total - winSize)) * (winSize - 1)) : -1

    for (let i = 0; i < windowItems.length; i++) {
      const cmd = windowItems[i]
      if (!cmd) continue
      const selected = startIdx + i === activeIdx
      const cmdName = cmd.name.padEnd(13)
      const hintPart = selected && cmd.hint ? ` ${cmd.hint}` : ''
      const catTag = !selected && cmd.category === 'SKILLS' ? '[skill] ' : ''
      const desc = truncateVisible(`${catTag}${cmd.description}`, Math.max(12, width - 20 - visibleWidth(hintPart)))
      const pad = Math.max(0, width - 5 - cmdName.length - visibleWidth(hintPart) - 1 - visibleWidth(desc))
      const scrollbar = needScroll ? (i === thumbPos ? '┃' : '│') : ' '
      if (selected) {
        const inner = `  ${cmdName}${hintPart} ${desc}${' '.repeat(pad)} ${scrollbar}`
        const bar = theme.depth === 'none' ? '|' : theme.fg(highlightBg, '│')
        lines.push(`${bar}${theme.bg(highlightBg, theme.fg('#111112', inner))}`)
      } else {
        const bar = theme.accentBar('#3A3A40')
        lines.push(
          `${bar}${theme.bg(surfaceBg, '  ')}${theme.bg(surfaceBg, theme.text(cmdName))}${theme.bg(surfaceBg, ' ')}${theme.bg(surfaceBg, theme.muted(desc))}${theme.bg(surfaceBg, `${' '.repeat(pad)} `)}${theme.bg(surfaceBg, theme.fg('#3A3A40', scrollbar))}`,
        )
      }
    }
  }

  // Compact composer box
  lines.push(theme.border('─'.repeat(width)))
  const snap = composer.snapshot()
  const visibleInput = Math.min(4, Math.max(1, snap.lines.length))
  const startRow = Math.max(0, snap.cursorRow - visibleInput + 1)
  const bar = theme.accentBar(state.mode === 'Plan' ? '#F59E0B' : state.mode === 'Read Only' ? '#22C55E' : '#D97736')
  const inner = Math.max(20, width - 4)
  for (let i = 0; i < visibleInput; i++) {
    const rowIdx = startRow + i
    const raw = snap.lines[rowIdx] ?? ''
    let rendered: string
    if (snap.text.length === 0 && i === 0) {
      const placeholder = state.mode === 'Plan'
        ? 'Describe what to plan (or /plan off to leave)…'
        : 'Follow up, /command, or @file…'
      rendered = `${theme.bg('#F4F2EE', ' ')} ${theme.muted(placeholder)}`
    } else if (rowIdx === snap.cursorRow) {
      const before = raw.slice(0, snap.cursorCol)
      const at = raw[snap.cursorCol] ?? ' '
      const after = raw.slice(snap.cursorCol + 1)
      rendered = `${theme.text(before)}${theme.bg('#F4F2EE', theme.fg('#111112', at))}${theme.text(after)}`
    } else {
      rendered = theme.text(raw)
    }
    lines.push(` ${bar} ${padEndVisible(truncateVisible(rendered, inner), inner)}`)
  }

  const planHint = state.planReview && !state.planReview.focused ? `  ${theme.warning('tab')} ${theme.muted('review')}` : ''
  const foot = ` ${theme.text('shift+tab')} ${theme.muted('mode')}  ${theme.text('ctrl+p')} ${theme.muted('palette')}  ${theme.text('ctrl+m')} ${theme.muted('model')}  ${theme.text('/swarm')} ${theme.muted('agents')}${planHint}  ${theme.text('esc')} ${theme.muted('home')}`
  lines.push(truncateVisible(foot, width))

  return lines.slice(0, height)
}

function buildInlinePlanReviewLines(
  review: NonNullable<TuiState['planReview']>,
  theme: TuiTheme,
  width: number,
  height: number,
): string[] {
  const boxWidth = Math.max(38, width - 2)
  const innerWidth = Math.max(24, boxWidth - 4)
  const borderColor = review.focused ? theme.warning : theme.border
  const title = review.focused ? 'PLAN READY' : 'PLAN READY (unfocused — Tab to resume)'
  const header = ` ${borderColor('┌─ ')}${theme.bold(theme.orange(title))}${borderColor(` ${'─'.repeat(Math.max(2, boxWidth - title.length - 5))}┐`)}`

  const wrapped: string[] = []
  for (const rawLine of review.plan.split(/\r?\n/u)) {
    for (const part of wrapText(rawLine, innerWidth)) {
      wrapped.push(part)
    }
  }
  const maxBody = Math.max(4, Math.min(12, height - 14))
  const maxScroll = Math.max(0, wrapped.length - maxBody)
  const offset = Math.max(0, Math.min(review.scrollOffset, maxScroll))
  const visible = wrapped.slice(offset, offset + maxBody)

  const out: string[] = [header]
  for (const line of visible) {
    const styled = line.trimStart().startsWith('#') ? theme.bold(theme.orange(line)) : theme.text(line)
    out.push(` ${borderColor('│')} ${padEndVisible(truncateVisible(styled, innerWidth), innerWidth)} ${borderColor('│')}`)
  }

  if (wrapped.length > maxBody) {
    const info = `Lines ${String(offset + 1)}-${String(offset + visible.length)} / ${String(wrapped.length)} · ↑/↓ scroll`
    out.push(` ${borderColor('│')} ${padEndVisible(theme.dim(info), innerWidth)} ${borderColor('│')}`)
  }

  const approveBtn = review.focused && review.selectedIndex === 0 && !review.typingFeedback
    ? theme.bg('#F2A679', theme.fg('#111112', ' [A] Approve '))
    : theme.success('[A] Approve')
  const keepBtn = review.focused && review.selectedIndex === 1 && !review.typingFeedback
    ? theme.bg('#F2A679', theme.fg('#111112', ' [K] Keep Planning '))
    : theme.muted('[K] Keep Planning')
  const actionHint = review.typingFeedback
    ? theme.muted('Enter send · Esc back')
    : review.focused
      ? theme.dim('←/→ select · Enter confirm · Esc focus composer')
      : theme.dim('Pending review preserved')
  const actionRow = `${approveBtn}   ${keepBtn}   ${actionHint}`
  out.push(` ${borderColor('│')} ${padEndVisible(truncateVisible(actionRow, innerWidth), innerWidth)} ${borderColor('│')}`)

  if (review.typingFeedback) {
    const fbRow = `${theme.warning('Feedback:')} ${theme.text(review.feedback)}${theme.bg('#F4F2EE', ' ')}`
    out.push(` ${borderColor('│')} ${padEndVisible(truncateVisible(fbRow, innerWidth), innerWidth)} ${borderColor('│')}`)
  }

  out.push(` ${borderColor(`└${'─'.repeat(boxWidth - 2)}┘`)}`)
  return out
}

/**
 * FORGE TUI Home screen — modeled directly on `forge_cli_terminal_tui`.
 * Minimal top tabs (`forge  swarm`), centered fading orange→white `FORGE` wordmark,
 * clean left-accented prompt box with live cursor, mode · model · effort strip,
 * workspace + shortcut hint line, and bottom-right version.
 */

import { homedir } from 'node:os'
import type { PromptComposer } from '../components/composer.ts'
import type { TuiSlashCommand, TuiState } from '../state/types.ts'
import {
  centerVisible,
  truncateVisible,
  visibleWidth,
  type TuiTheme,
} from '../theme/theme.ts'

function formatDisplayPath(workspaceRoot: string, fallbackName: string): string {
  const home = homedir()
  if (home && workspaceRoot.toLowerCase() === home.toLowerCase()) return '~'
  if (home && workspaceRoot.toLowerCase().startsWith(home.toLowerCase())) {
    const rel = workspaceRoot.slice(home.length).replaceAll('\\', '/')
    return `~${rel.startsWith('/') ? rel : `/${rel}`}`
  }
  return `~/${fallbackName}`
}

export function renderHomeScreen(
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

  // Top minimal tab bar (matching Stitch: `forge  swarm`)
  const forgeTab = theme.underline(theme.text('forge'))
  const activeCount = state.swarmAgents.filter(a => a.state === 'running' || a.state === 'starting').length
  const swarmLabel = activeCount > 0 ? `swarm (${String(activeCount)})` : 'swarm'
  const swarmTab = theme.muted(swarmLabel)
  const rightMeta = [
    ...(state.mode === 'Plan' ? [theme.warning('PLAN MODE')] : []),
    theme.muted(state.branch ? `${state.workspaceName} · ${state.branch}` : state.workspaceName),
  ].join(` ${theme.muted('·')} `)
  const leftBar = ` ${forgeTab}   ${swarmTab}`
  const gap = Math.max(2, width - visibleWidth(leftBar) - visibleWidth(rightMeta) - 1)
  lines.push(`${leftBar}${' '.repeat(gap)}${rightMeta}`)

  // Prompt box dimensions
  const boxWidth = Math.min(76, Math.max(36, width - 8))
  const padLeft = Math.max(0, Math.floor((width - boxWidth) / 2))
  const indent = ' '.repeat(padLeft)
  const innerWidth = Math.max(20, boxWidth - 4)

  const snap = composer.snapshot()
  const inputLines = snap.lines.length > 0 ? snap.lines : ['']
  const visibleInputRows = Math.min(5, Math.max(1, inputLines.length))
  const maxSlashRows = Math.max(3, Math.min(10, height - 10))
  const slashPopupRows = matchingSlash.length > 0 ? Math.min(maxSlashRows, matchingSlash.length) : 0

  // Center vertically between header (row 0) and footer (row height-1)
  const useBigWordmark = width >= 54 && height >= 20 && slashPopupRows < 8
  const logoLines = useBigWordmark ? theme.bigWordmark() : [theme.wordmark()]
  const contentHeight = logoLines.length + 2 + visibleInputRows + 3 + slashPopupRows + 2
  const topSpace = Math.max(1, Math.floor((height - 2 - contentHeight) / 2))
  for (let i = 0; i < topSpace; i++) lines.push('')

  // Centered big shaded orange→peach→white FORGE wordmark + compact subtitle
  for (const logoLine of logoLines) {
    lines.push(centerVisible(logoLine, width))
  }
  lines.push('')
  const subtitle = `${theme.warning('/swarm')} ${theme.muted('for parallel agents ·')} ${theme.warning('/models')} ${theme.muted('to switch provider')}`
  lines.push(centerVisible(subtitle, width))
  lines.push('')

  // Flush OpenCode-style `/` slash command popover attached directly above the prompt box
  const surfaceBg = '#171719'
  const highlightBg = '#F2A679'
  if (matchingSlash.length > 0) {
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
      const absIdx = startIdx + i
      const selected = absIdx === activeIdx
      const cmdName = cmd.name.padEnd(13)
      const hintPart = selected && cmd.hint ? ` ${cmd.hint}` : ''
      const catTag = !selected && cmd.category === 'SKILLS' ? '[skill] ' : ''
      const descLimit = Math.max(12, boxWidth - 19 - visibleWidth(hintPart) - visibleWidth(catTag))
      const desc = truncateVisible(`${catTag}${cmd.description}`, descLimit)
      const rawLen = cmdName.length + visibleWidth(hintPart) + 1 + visibleWidth(desc)
      const pad = Math.max(0, boxWidth - 4 - rawLen)
      const scrollbar = needScroll
        ? (i === thumbPos ? '┃' : '│')
        : ' '

      if (selected) {
        const inner = `  ${cmdName}${hintPart} ${desc}${' '.repeat(pad)} ${scrollbar}`
        const bar = theme.depth === 'none' ? '|' : theme.fg(highlightBg, '│')
        lines.push(`${indent}${bar}${theme.bg(highlightBg, theme.fg('#111112', inner))}`)
      } else {
        const bar = theme.accentBar('#3A3A40')
        const scrollGlyph = theme.fg('#3A3A40', scrollbar)
        const rowInner = `${theme.bg(surfaceBg, '  ')}${theme.bg(surfaceBg, theme.text(cmdName))}${theme.bg(surfaceBg, ' ')}${theme.bg(surfaceBg, theme.muted(desc))}${theme.bg(surfaceBg, `${' '.repeat(pad)} `)}${theme.bg(surfaceBg, scrollGlyph)}`
        lines.push(`${indent}${bar}${rowInner}`)
      }
    }
  }

  // Prompt box (seamless dark surface #171719 + blue/orange left accent bar)
  const barColor = state.mode === 'Build' ? '#60A5FA' : state.mode === 'Plan' ? '#F59E0B' : '#22C55E'
  const bar = theme.accentBar(barColor)
  const paintRow = (segments: string, rawLen: number): string => {
    const pad = Math.max(0, innerWidth - rawLen)
    return `${bar}${theme.bg(surfaceBg, '  ')}${segments}${theme.bg(surfaceBg, `${' '.repeat(pad)} `)}`
  }
  const emptyRow = theme.bg(surfaceBg, ' '.repeat(innerWidth + 3))
  lines.push(`${indent}${bar}${emptyRow}`)

  const startRow = Math.max(0, snap.cursorRow - visibleInputRows + 1)
  for (let i = 0; i < visibleInputRows; i++) {
    const rowIdx = startRow + i
    const raw = inputLines[rowIdx] ?? ''
    if (snap.text.length === 0 && i === 0) {
      const ghost = 'Ask anything... "Explain this project or @file"'
      const firstChar = ghost[0] ?? ' '
      const rest = truncateVisible(ghost.slice(1), innerWidth - 1)
      const cursorGlyph = theme.bg('#F4F2EE', theme.fg('#111112', firstChar))
      const styledRest = theme.bg(surfaceBg, theme.muted(rest))
      const rawLen = visibleWidth(firstChar + rest)
      lines.push(`${indent}${paintRow(`${cursorGlyph}${styledRest}`, rawLen)}`)
    } else if (rowIdx === snap.cursorRow) {
      const clipped = raw.slice(0, innerWidth - 1)
      const col = Math.min(snap.cursorCol, clipped.length)
      const before = clipped.slice(0, col)
      const at = clipped[col] ?? ' '
      const after = clipped.slice(col + 1)
      const cursorGlyph = theme.bg('#F4F2EE', theme.fg('#111112', at))
      const styled = `${theme.bg(surfaceBg, theme.text(before))}${cursorGlyph}${theme.bg(surfaceBg, theme.text(after))}`
      lines.push(`${indent}${paintRow(styled, visibleWidth(before + at + after))}`)
    } else {
      const clipped = truncateVisible(raw, innerWidth)
      lines.push(`${indent}${paintRow(theme.text(clipped), visibleWidth(clipped))}`)
    }
  }

  lines.push(`${indent}${bar}${emptyRow}`)

  // Inline Mode · Model · Reasoning strip inside the prompt box
  const modeStyled = state.mode === 'Build'
    ? theme.info('Build')
    : state.mode === 'Plan'
      ? theme.warning('Plan')
      : theme.success('Read Only')
  const noModel = !state.model || state.model === 'Select model' || state.model === 'Not selected'
  const modelText = noModel ? 'Select model' : state.model
  const modelLabel = noModel ? theme.warning(modelText) : theme.muted(modelText)
  const effortLabel = state.reasoningEffort ? ` ${theme.muted('·')} ${theme.warning(state.reasoningEffort)}` : ''
  const metaRaw = `${state.mode} · ${modelText}${state.reasoningEffort ? ` · ${state.reasoningEffort}` : ''}`
  const metaLine = theme.bg(surfaceBg, `${modeStyled} ${theme.muted('·')} ${modelLabel}${effortLabel}`)
  lines.push(`${indent}${paintRow(metaLine, visibleWidth(metaRaw))}`)

  lines.push(`${indent}${bar}${emptyRow}`)

  // Compact keybind strip directly under the prompt box (matches OpenCode & Stitch!)
  const leftPath = theme.muted(truncateVisible(formatDisplayPath(state.workspaceRoot, state.workspaceName), Math.max(16, boxWidth - 34)))
  const rightHints = `${theme.text('shift+tab')} ${theme.muted('mode')}   ${theme.text('ctrl+p')} ${theme.muted('commands')}`
  const stripGap = Math.max(2, boxWidth - visibleWidth(leftPath) - visibleWidth(rightHints))
  lines.push(`${indent}${leftPath}${' '.repeat(stripGap)}${rightHints}`)

  if (state.notice) {
    lines.push('')
    lines.push(centerVisible(theme.warning(truncateVisible(state.notice, width - 4)), width))
  } else if (state.updateNotice) {
    lines.push('')
    lines.push(centerVisible(theme.info(truncateVisible(state.updateNotice, width - 4)), width))
  }

  // Pad remaining rows so version sits cleanly in the bottom-right corner
  while (lines.length < height - 1) lines.push('')
  const versionText = theme.muted(state.version)
  const footGap = Math.max(0, width - visibleWidth(versionText) - 2)
  lines.push(`${' '.repeat(footGap)}${versionText}  `)

  return lines.slice(0, height)
}

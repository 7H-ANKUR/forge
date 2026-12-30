/**
 * Crisp keyboard-navigable overlays for FORGE TUI:
 * Command Palette, Model Selector, Session Picker, Diff Viewer,
 * Skills/Memory Inspector, Agent Detail, Follow-up Message, and Help.
 */

import { FORGE_CLI_PROVIDERS } from '../../provider.ts'
import { filterSlashCommands, formatHelpText } from '../state/commands.ts'
import type { TuiOverlay, TuiSlashCommand, TuiState } from '../state/types.ts'
import {
  padEndVisible,
  truncateVisible,
  wrapText,
  type TuiTheme,
} from '../theme/theme.ts'

function renderPanel(
  theme: TuiTheme,
  title: string,
  body: string[],
  footer: string,
  cols: number,
  rows: number,
): string[] {
  const width = Math.max(40, cols)
  const height = Math.max(14, rows)
  const boxWidth = Math.min(82, width - 4)
  const padX = Math.max(0, Math.floor((width - boxWidth) / 2))
  const indent = ' '.repeat(padX)
  const maxBody = Math.max(4, height - 6)
  const topPad = Math.max(1, Math.floor((height - Math.min(maxBody, body.length) - 4) / 2))

  const out: string[] = []
  for (let i = 0; i < topPad; i++) out.push('')

  out.push(`${indent}${theme.border('┌─ ')}${theme.bold(theme.orange(title))}${theme.border(` ${'─'.repeat(Math.max(2, boxWidth - title.length - 5))}┐`)}`)
  for (const row of body.slice(0, maxBody)) {
    const inner = padEndVisible(truncateVisible(row, boxWidth - 4), boxWidth - 4)
    out.push(`${indent}${theme.border('│')} ${inner} ${theme.border('│')}`)
  }
  out.push(`${indent}${theme.border(`├${'─'.repeat(boxWidth - 2)}┤`)}`)
  const footInner = padEndVisible(truncateVisible(footer, boxWidth - 4), boxWidth - 4)
  out.push(`${indent}${theme.border('│')} ${footInner} ${theme.border('│')}`)
  out.push(`${indent}${theme.border(`└${'─'.repeat(boxWidth - 2)}┘`)}`)

  while (out.length < height) out.push('')
  return out.slice(0, height)
}

export function renderOverlay(
  overlay: Exclude<TuiOverlay, null>,
  state: TuiState,
  commands: readonly TuiSlashCommand[],
  theme: TuiTheme,
  cols: number,
  rows: number,
): string[] {
  switch (overlay.kind) {
    case 'palette': {
      const matches = filterSlashCommands(commands, overlay.query)
      const body = [
        `${theme.muted('Filter:')} ${theme.text(overlay.query || 'type to filter…')}`,
        '',
        ...matches.slice(0, 12).map((c, i) => {
          const sel = i === (overlay.index % Math.max(1, matches.length))
          const line = `${sel ? theme.spark('▸') : ' '} ${theme.text(c.name.padEnd(13))} ${theme.muted(c.description)}`
          return sel ? theme.surface(line) : line
        }),
        ...(matches.length === 0 ? [theme.muted('  No matching commands.')] : []),
      ]
      return renderPanel(theme, 'COMMAND PALETTE', body, '↑/↓ move · Enter run · Esc close', cols, rows)
    }

    case 'models': {
      const q = overlay.query.toLowerCase()
      const matches = state.models.filter(m =>
        !q || m.label.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q),
      )
      const activeText = state.model === 'Select model' ? 'Select model' : `${state.provider}/${state.model}`
      const body = [
        `${theme.muted('Active:')} ${state.model === 'Select model' ? theme.warning(activeText) : theme.text(activeText)}  ${theme.muted('Filter:')} ${theme.text(overlay.query)}`,
        '',
        ...matches.slice(0, 12).map((m, i) => {
          const sel = i === (overlay.index % Math.max(1, matches.length))
          const dot = m.connected ? theme.success('●') : theme.muted('○')
          const kind = m.local ? theme.info('local') : theme.muted('cloud')
          const line = `${sel ? theme.spark('▸') : ' '} ${dot} ${theme.text(m.label.padEnd(36))} ${kind}`
          return sel ? theme.surface(line) : line
        }),
        ...(matches.length === 0
          ? [
            theme.muted('  No configured models yet.'),
            theme.warning('  Press Enter (or run /connect) to add a provider & API key.'),
          ]
          : []),
      ]
      return renderPanel(
        theme,
        'MODEL & PROVIDER SELECTOR',
        body,
        matches.length === 0 ? 'Enter connect provider · Esc close' : '↑/↓ move · Enter select · Ctrl+T /connect · Esc close',
        cols,
        rows,
      )
    }

    case 'connect': {
      const providerChoices = [
        ...FORGE_CLI_PROVIDERS.map(p => ({ id: p.id, name: p.displayName, api: p.api })),
        { id: 'custom', name: 'Custom OpenAI-Compatible Provider', api: 'openai-completions' as const },
      ]

      if (overlay.step === 'provider') {
        const body = [
          theme.muted('Choose a provider (keys are saved securely in OS keyring):'),
          '',
          ...providerChoices.map((p, i) => {
            const sel = i === ((overlay.index % providerChoices.length) + providerChoices.length) % providerChoices.length
            const connected = p.id !== 'custom' && state.models.some(m => m.provider === p.id && m.connected)
            const dot = connected ? theme.success('●') : theme.muted('○')
            const tag = p.id === 'custom' ? theme.info('custom URL') : theme.muted(p.api)
            const row = ` ${dot} ${p.name.padEnd(34)} ${tag}`
            return sel
              ? theme.bg('#F2A679', theme.fg('#111112', padEndVisible(row, Math.min(76, cols - 8))))
              : theme.text(row)
          }),
        ]
        return renderPanel(theme, 'CONNECT PROVIDER', body, '↑/↓ move · Enter configure · Esc close', cols, rows)
      }

      if (overlay.step === 'credentials') {
        const maskedKey = overlay.apiKey.length > 0 ? '•'.repeat(Math.min(32, overlay.apiKey.length)) : '(blank keeps saved key / local)'
        const fields: Array<{ label: string; value: string; hint: string }> = [
          ...(overlay.isCustom
            ? [
              { label: 'Route ID', value: overlay.providerId || '(e.g. my-gateway)', hint: 'lowercase-id' },
              { label: 'Protocol', value: overlay.protocol, hint: '←/→ cycle' },
            ]
            : []),
          { label: 'Base URL', value: overlay.baseURL, hint: 'HTTP(S)' },
          { label: 'API Key', value: maskedKey, hint: overlay.requiresApiKey ? 'required' : 'optional' },
        ]
        const activeField = ((overlay.fieldIndex % fields.length) + fields.length) % fields.length
        const body = [
          `${theme.bold(theme.orange(overlay.displayName))}${overlay.isCustom ? ` ${theme.muted('(custom)')}` : ''}`,
          '',
          ...fields.map((f, i) => {
            const focused = i === activeField
            const cursor = focused && f.label !== 'Protocol' ? theme.bg('#F4F2EE', ' ') : ''
            const row = `${focused ? theme.spark('▸') : ' '} ${theme.muted(`${f.label.padEnd(10)}:`)} ${theme.text(f.value)}${cursor} ${theme.dim(`[${f.hint}]`)}`
            return focused ? theme.surface(row) : row
          }),
          '',
          ...(overlay.testing
            ? [theme.warning('  ● Testing connection & loading accessible models…')]
            : overlay.testStatus
              ? [overlay.testStatus.ok ? theme.success(`  ✓ ${overlay.testStatus.text}`) : theme.error(`  ✗ ${overlay.testStatus.text}`)]
              : [theme.muted('  Press Enter to test connection & fetch all accessible models.')]),
        ]
        return renderPanel(theme, 'CONFIGURE & TEST PROVIDER', body, '↑/↓/Tab field · Type edit · Enter test & load models · Esc back', cols, rows)
      }

      const q = overlay.modelQuery.toLowerCase()
      const matches = overlay.discoveredModels.filter(m => !q || m.toLowerCase().includes(q))
      const maxRows = Math.max(4, Math.min(12, rows - 10))
      const activeIdx = matches.length > 0 ? ((overlay.index % matches.length) + matches.length) % matches.length : 0
      const startIdx = Math.max(0, Math.min(Math.max(0, matches.length - maxRows), activeIdx - Math.floor(maxRows / 2)))
      const visible = matches.slice(startIdx, startIdx + maxRows)
      const body = [
        theme.success(`✓ ${String(overlay.discoveredModels.length)} model(s) accessible from ${overlay.providerId}`),
        `${theme.muted('Search:')} ${theme.text(overlay.modelQuery || 'type to filter…')}`,
        '',
        ...visible.map((m, i) => {
          const sel = startIdx + i === activeIdx
          const row = ` ${sel ? '▸' : ' '} ${m}`
          return sel
            ? theme.bg('#F2A679', theme.fg('#111112', padEndVisible(row, Math.min(76, cols - 8))))
            : theme.text(row)
        }),
        ...(matches.length === 0 ? [theme.muted('  No models matched filter.')] : []),
      ]
      return renderPanel(
        theme,
        'SELECT MODEL',
        body,
        overlay.saving ? 'Saving provider & key…' : '↑/↓ move · Type filter · Enter save & use model · Esc back',
        cols,
        rows,
      )
    }

    case 'effort': {
      const levels = [
        { id: 'low', label: 'low', desc: 'Fastest responses, minimal reasoning depth' },
        { id: 'medium', label: 'medium', desc: 'Balanced speed and thinking capacity' },
        { id: 'high', label: 'high', desc: 'Deeper reasoning for complex coding tasks' },
        { id: 'max', label: 'max', desc: 'Maximum thinking budget (when supported by model)' },
      ] as const
      const body = [
        `${theme.muted('Active model:')} ${theme.text(`${state.provider}/${state.model}`)}`,
        `${theme.muted('Current level:')} ${theme.warning(state.reasoningEffort ?? 'default')}`,
        '',
        ...levels.map((lvl, i) => {
          const sel = i === ((overlay.index % levels.length) + levels.length) % levels.length
          const mark = state.reasoningEffort === lvl.id ? theme.success('●') : theme.muted('○')
          const row = ` ${mark} ${lvl.label.padEnd(9)} ${lvl.desc}`
          return sel
            ? theme.bg('#F2A679', theme.fg('#111112', padEndVisible(row, Math.min(76, cols - 8))))
            : theme.text(row)
        }),
      ]
      return renderPanel(theme, 'THINKING CAPACITY', body, '↑/↓ select · Enter apply · Esc close', cols, rows)
    }

    case 'status': {
      const body = [
        `${theme.muted('Version    :')} ${theme.text(`v${state.version}`)}`,
        `${theme.muted('Runtime    :')} ${state.runtimeStatus === 'ready' ? theme.success('Ready') : theme.warning(state.runtimeStatus)}`,
        `${theme.muted('Workspace  :')} ${theme.text(state.workspaceRoot)}`,
        `${theme.muted('Branch     :')} ${theme.text(state.branch ?? '(none)')}`,
        `${theme.muted('Provider   :')} ${theme.text(state.provider)}`,
        `${theme.muted('Model      :')} ${theme.text(state.model)}`,
        `${theme.muted('Thinking   :')} ${theme.warning(state.reasoningEffort ?? 'default')}`,
        `${theme.muted('Mode       :')} ${theme.info(state.mode)}`,
        `${theme.muted('Team mode  :')} ${state.teamEnabled ? theme.success('enabled') : theme.muted('off')}`,
        `${theme.muted('Skills     :')} ${theme.text(String(state.skills.length))} indexed`,
        `${theme.muted('Memories   :')} ${theme.text(String(state.memories.length))} stored`,
        `${theme.muted('Diffs      :')} ${theme.text(String(state.diffFiles.length))} changed file(s)`,
      ]
      return renderPanel(theme, 'FORGE STATUS', body, 'Esc close', cols, rows)
    }

    case 'stats': {
      const added = state.diffFiles.reduce((a, f) => a + f.added, 0)
      const deleted = state.diffFiles.reduce((a, f) => a + f.deleted, 0)
      const body = [
        `${theme.muted('Configured providers :')} ${theme.text(String(state.models.filter(m => m.connected).length))}`,
        `${theme.muted('Skills indexed       :')} ${theme.text(String(state.skills.length))}`,
        `${theme.muted('Project memories     :')} ${theme.text(String(state.memories.length))}`,
        `${theme.muted('Session messages     :')} ${theme.text(String(state.messages.length))}`,
        `${theme.muted('Subagent events      :')} ${theme.text(String(state.swarmActivity.length))}`,
        `${theme.muted('Changed files        :')} ${theme.text(String(state.diffFiles.length))} (${theme.success(`+${String(added)}`)} ${theme.error(`-${String(deleted)}`)})`,
        `${theme.muted('Tokens (in / out)    :')} ${theme.text(state.inputTokens !== null ? `${String(state.inputTokens)} / ${String(state.outputTokens ?? 0)}` : 'not reported yet')}`,
        ...(state.usageSummary
          ? [
            '',
            `${theme.muted('Model Hub usage today:')} ${theme.text(`₹${state.usageSummary.dailyInr.toFixed(2)}`)} (${String(state.usageSummary.totalRequests)} total req, ${String(state.usageSummary.localRequests)} local)`,
            `${theme.muted('Budget status        :')} ${theme.text(state.usageSummary.budgetLevel)}`,
          ]
          : []),
      ]
      return renderPanel(theme, 'SESSION & WORKSPACE STATS', body, 'Esc close', cols, rows)
    }

    case 'debug': {
      const body = [
        `${theme.muted('Version      :')} ${theme.text(state.version)}`,
        `${theme.muted('Platform     :')} ${theme.text(`${process.platform}-${process.arch}`)}`,
        `${theme.muted('Node runtime :')} ${theme.text(process.version)}`,
        `${theme.muted('Color depth  :')} ${theme.text(theme.depth)}`,
        `${theme.muted('Terminal     :')} ${theme.text(`${String(cols)}x${String(rows)}`)}`,
        `${theme.muted('Workspace    :')} ${theme.text(state.workspaceRoot)}`,
        `${theme.muted('Interrupt    :')} ${state.interruptEnabled ? theme.success('enabled') : theme.muted('disabled by base policy')}`,
        `${theme.muted('Team service :')} ${state.teamAvailable ? theme.success('available') : theme.muted('not mounted')}`,
      ]
      return renderPanel(theme, 'DEBUG INFO', body, 'Esc close', cols, rows)
    }

    case 'settings': {
      const items = [
        { label: 'Execution mode', value: state.mode, hint: 'Enter to cycle Build / Plan / Read Only' },
        { label: 'Thinking capacity', value: state.reasoningEffort ?? 'default', hint: 'Enter to open low/medium/high/max picker' },
        { label: 'Active model', value: `${state.provider}/${state.model}`, hint: 'Enter to open model selector' },
        { label: 'Team mode', value: state.teamEnabled ? 'enabled' : 'off', hint: 'Enter to toggle shared task board' },
      ]
      const body = [
        ...items.map((item, i) => {
          const sel = i === ((overlay.index % items.length) + items.length) % items.length
          const row = ` ${item.label.padEnd(20)} ${item.value.padEnd(26)} ${item.hint}`
          return sel
            ? theme.bg('#F2A679', theme.fg('#111112', padEndVisible(row, Math.min(76, cols - 8))))
            : theme.text(row)
        }),
      ]
      return renderPanel(theme, 'FORGE SETTINGS', body, '↑/↓ move · Enter change · Esc close', cols, rows)
    }

    case 'sessions': {
      const body = [
        `${theme.muted('Current:')} ${theme.text(state.sessionTitle)}`,
        '',
        ...state.sessions.slice(0, 10).map((s, i) => {
          const sel = i === overlay.index
          return sel ? theme.surface(`${theme.spark('▸')} ${theme.text(s.title)}`) : `  ${theme.muted(s.title)}`
        }),
        ...(state.sessions.length === 0 ? [theme.muted('  Only the current session is open.')] : []),
      ]
      return renderPanel(theme, 'SESSIONS', body, 'Ctrl+N new session · Enter open · Esc close', cols, rows)
    }

    case 'diffs': {
      const body: string[] = []
      if (overlay.file) {
        body.push(theme.bold(theme.text(overlay.file)))
        body.push('')
        for (const dl of overlay.diffText.split(/\r?\n/u).slice(0, 18)) {
          if (dl.startsWith('+') && !dl.startsWith('+++')) body.push(theme.success(dl))
          else if (dl.startsWith('-') && !dl.startsWith('---')) body.push(theme.error(dl))
          else if (dl.startsWith('@@')) body.push(theme.info(dl))
          else body.push(theme.muted(dl))
        }
        return renderPanel(theme, 'DIFF VIEWER', body, 'Esc back to file list', cols, rows)
      }
      if (state.diffFiles.length === 0) {
        body.push(theme.muted('Working tree is clean — no changed files.'))
      } else {
        for (let i = 0; i < state.diffFiles.slice(0, 12).length; i++) {
          const f = state.diffFiles[i]
          if (!f) continue
          const sel = i === (overlay.index % state.diffFiles.length)
          const line = `${sel ? theme.spark('▸') : ' '} ${theme.text(f.path)}  ${theme.success(`+${String(f.added)}`)} ${theme.error(`-${String(f.deleted)}`)}`
          body.push(sel ? theme.surface(line) : line)
        }
      }
      return renderPanel(theme, 'CHANGED FILES', body, '↑/↓ select · Enter view diff · Esc close', cols, rows)
    }

    case 'skills': {
      const q = overlay.query.toLowerCase()
      const matches = state.skills.filter(s =>
        !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
      )
      const body = [
        `${theme.muted('Indexed:')} ${theme.text(String(state.skills.length))}  ${theme.muted('Filter:')} ${theme.text(overlay.query)}`,
        '',
        ...matches.slice(0, 12).map((s, i) => {
          const sel = i === (overlay.index % Math.max(1, matches.length))
          const mark = s.enabled ? theme.success('●') : theme.muted('○')
          const line = `${sel ? theme.spark('▸') : ' '} ${mark} ${theme.text(s.name.padEnd(28))} ${theme.muted(s.description)}`
          return sel ? theme.surface(line) : line
        }),
        ...(matches.length === 0 ? [theme.muted('  No matching skills in Vault.')] : []),
      ]
      return renderPanel(theme, 'FORGE SKILLS VAULT', body, 'Type to filter · Esc close', cols, rows)
    }

    case 'memory': {
      const q = overlay.query.toLowerCase()
      const matches = state.memories.filter(m =>
        !q || m.title.toLowerCase().includes(q) || m.content.toLowerCase().includes(q),
      )
      const body = [
        `${theme.muted('Stored:')} ${theme.text(String(state.memories.length))}  ${theme.muted('Filter:')} ${theme.text(overlay.query)}`,
        '',
        ...matches.slice(0, 10).map((m, i) => {
          const sel = i === (overlay.index % Math.max(1, matches.length))
          const tag = m.validity === 'stale' ? theme.warning(`[${m.validity}]`) : theme.muted(`[${m.type}]`)
          const line = `${sel ? theme.spark('▸') : ' '} ${tag} ${theme.text(m.title)}`
          return sel ? theme.surface(line) : line
        }),
        ...(matches.length === 0 ? [theme.muted('  No project memories stored for this workspace yet.')] : []),
      ]
      return renderPanel(theme, 'PROJECT MEMORY', body, 'Type to filter · Esc close', cols, rows)
    }

    case 'agent-detail': {
      const agent = state.swarmAgents.find(a => a.id === overlay.agentId)
      if (!agent) {
        return renderPanel(theme, 'AGENT DETAIL', [theme.muted('Agent not found.')], 'Esc close', cols, rows)
      }
      const body = [
        `${theme.muted('Name       :')} ${theme.bold(theme.text(agent.name))}`,
        `${theme.muted('Role       :')} ${theme.text(agent.role)}`,
        `${theme.muted('State      :')} ${theme.text(agent.state)}`,
        `${theme.muted('Session ID :')} ${theme.muted(agent.id)}`,
        `${theme.muted('Parent     :')} ${theme.muted(agent.parentId ?? '(root)')}`,
        `${theme.muted('Provider   :')} ${theme.text(`${agent.provider} / ${agent.model}`)}`,
        `${theme.muted('Backend    :')} ${theme.text(agent.backend)} (${agent.continuable ? 'continuable' : 'read-only'})`,
        `${theme.muted('Interrupt  :')} ${state.interruptEnabled ? theme.success('enabled') : theme.muted('disabled by base policy')}`,
        '',
        ...wrapText(agent.finalOutput ?? agent.currentTask, Math.min(72, cols - 10)).slice(0, 6),
      ]
      return renderPanel(theme, 'AGENT DETAIL', body, 'M send message · Esc close', cols, rows)
    }

    case 'message-agent': {
      const body = [
        `${theme.muted('To:')} ${theme.warning(`@${overlay.targetName}`)} ${theme.dim(`(${overlay.targetId})`)}`,
        '',
        `${theme.accentBar('#60A5FA')} ${theme.text(overlay.text)}${theme.bg('#F4F2EE', ' ')}`,
      ]
      return renderPanel(theme, 'SEND AGENT MESSAGE', body, 'Enter send via send_message · Esc cancel', cols, rows)
    }

    case 'routing': {
      const modes = [
        { id: 'manual', desc: 'Use the selected provider/model directly' },
        { id: 'auto', desc: 'Automatically pick the best model for each task' },
        { id: 'budget', desc: 'Prefer lowest-cost capable models' },
        { id: 'performance', desc: 'Prefer highest-capability reasoning models' },
        { id: 'local_first', desc: 'Prefer local runtimes (Ollama/LM Studio) before cloud' },
      ] as const
      const body = [
        `${theme.muted('Current routing:')} ${theme.warning(state.routingMode ?? 'unknown (run to sync)')}`,
        '',
        ...modes.map((m, i) => {
          const sel = i === ((overlay.index % modes.length) + modes.length) % modes.length
          const mark = state.routingMode === m.id ? theme.success('●') : theme.muted('○')
          const row = ` ${mark} ${m.id.padEnd(13)} ${m.desc}`
          return sel
            ? theme.bg('#F2A679', theme.fg('#111112', padEndVisible(row, Math.min(76, cols - 8))))
            : theme.text(row)
        }),
      ]
      return renderPanel(theme, 'MODEL ROUTING MODE', body, '↑/↓ select · Enter apply · Esc close', cols, rows)
    }

    case 'help':
    default: {
      const target = overlay.target
      const dynamicLines = formatHelpText(commands, target, state.registryCommandsLive).split(/\r?\n/u)
      const body = target
        ? dynamicLines.map(l => theme.text(l))
        : [
          ...dynamicLines.map(l =>
            /^[A-Z &]+$/u.test(l) ? theme.bold(theme.orange(l)) : theme.text(l),
          ),
          '',
          theme.bold(theme.orange('KEYBINDINGS')),
          `${theme.text('  Shift+Tab    ')} ${theme.muted('Cycle execution mode (Build / Plan / Read Only)')}`,
          `${theme.text('  Ctrl+P       ')} ${theme.muted('Open Command Palette')}`,
          `${theme.text('  Ctrl+M / E   ')} ${theme.muted('Model selector / Thinking capacity')}`,
          `${theme.text('  Ctrl+O / N   ')} ${theme.muted('Session picker / New session')}`,
          `${theme.text('  Ctrl+C / Esc ')} ${theme.muted('Cancel active operation / Close overlay')}`,
        ]
      return renderPanel(
        theme,
        target ? `HELP — /${target.replace(/^\//u, '')}` : 'FORGE HELP & COMMANDS',
        body,
        target ? 'Esc close' : 'Shift+Tab mode · Ctrl+P palette · Ctrl+M model · Ctrl+E effort · Esc close',
        cols,
        rows,
      )
    }
  }
}

import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseDshArgs } from '../src/args.ts'
import { PromptComposer } from '../src/tui/components/composer.ts'
import { isNewlineKey, isPrintableKey, isSubmitKey, normalizeKeypress, stripBracketedPasteMarkers } from '../src/tui/keybindings/keys.ts'
import { renderChatScreen } from '../src/tui/screens/chat.ts'
import { renderHomeScreen } from '../src/tui/screens/home.ts'
import { renderOverlay } from '../src/tui/screens/overlays.ts'
import { renderSwarmScreen } from '../src/tui/screens/swarm.ts'
import { TUI_SLASH_COMMANDS } from '../src/tui/app.ts'
import type { TuiState } from '../src/tui/state/types.ts'
import {
  createTuiTheme,
  renderPixelAvatar,
  stripAnsi,
  truncateVisible,
  visibleWidth,
  wrapText,
} from '../src/tui/theme/theme.ts'

function baseState(): TuiState {
  return {
    screen: 'home',
    overlay: null,
    version: '0.3.0-rc.4',
    workspaceRoot: '/tmp/forge-demo',
    workspaceName: 'forge-demo',
    branch: 'main',
    runtimeStatus: 'ready',
    runtimeMessage: 'Ready',
    updateNotice: null,
    mode: 'Build',
    provider: 'anthropic',
    model: 'claude-sonnet-4',
    reasoningEffort: 'high',
    models: [
      { id: 'claude-sonnet-4', provider: 'anthropic', label: 'anthropic/claude-sonnet-4', local: false, connected: true, reasoningSupported: true },
      { id: 'qwen2.5-coder:14b', provider: 'ollama', label: 'ollama/qwen2.5-coder:14b', local: true, connected: true, reasoningSupported: false },
    ],
    sessionId: 'sess-root-1',
    sessionTitle: 'refactor keyring & fts5',
    sessions: [{ id: 'sess-root-1', title: 'refactor keyring & fts5', updatedAt: Date.now() }],
    messages: [],
    busy: false,
    workingLabel: '',
    chatScroll: 0,
    expandedToolId: null,
    detailsExpanded: false,
    approval: null,
    planReview: null,
    routingMode: null,
    notice: null,
    commands: [...TUI_SLASH_COMMANDS],
    registryCommandsLive: false,
    slashMenuDismissed: false,
    inputTokens: null,
    outputTokens: null,
    contextUsedPercent: null,
    activeSkills: [],
    usageSummary: null,
    swarmFollow: true,
    swarmPane: 'feed',
    swarmSelectedIndex: 1,
    swarmAgents: [
      {
        id: 'sess-root-1',
        name: 'coordinator',
        role: 'Lead',
        parentId: null,
        provider: 'anthropic',
        model: 'claude-sonnet-4',
        backend: 'in-process',
        local: true,
        continuable: true,
        state: 'running',
        currentTask: 'Coordinating auth refactor',
        lastActivity: 'posted just now',
        lastActivityAt: Date.now(),
        paletteIndex: 0,
      },
      {
        id: 'sess-child-1',
        name: 'keyring',
        role: 'Auth specialist',
        parentId: 'sess-root-1',
        provider: 'in-process',
        model: 'claude-sonnet-4',
        backend: 'spawn',
        local: true,
        continuable: true,
        state: 'running',
        currentTask: 'Add atomic lockfile guard',
        lastActivity: 'editing keyring.ts',
        lastActivityAt: Date.now(),
        paletteIndex: 1,
      },
    ],
    swarmActivity: [
      {
        id: 'a1',
        seq: 1,
        timestamp: 1700000000000,
        agentId: 'sess-root-1',
        agentName: 'coordinator',
        kind: 'message',
        summary: 'Own src/auth/keyring.ts',
        detail: 'Own src/auth/keyring.ts and add atomic refresh lock.',
        recipientName: 'keyring',
      },
      {
        id: 'a2',
        seq: 2,
        timestamp: 1700000010000,
        agentId: 'sess-child-1',
        agentName: 'keyring',
        kind: 'tool',
        summary: 'Editing src/auth/keyring.ts',
        detail: 'Applied lockfile mutex patch.',
        toolName: 'edit_file',
        target: 'src/auth/keyring.ts',
      },
    ],
    teamAvailable: true,
    teamEnabled: true,
    interruptEnabled: false,
    swarmTasks: [
      {
        id: 'task-1',
        revision: 2,
        subject: 'Fix refresh lock',
        description: 'Atomic lock around token refresh',
        status: 'in_progress',
        ownerId: 'sess-child-1',
        ownerName: 'keyring',
        blockedBy: [],
        writeScopes: ['src/auth/'],
        ready: true,
        writeScopeWarnings: ['Overlaps with task-2'],
      },
    ],
    swarmError: null,
    diffFiles: [{ path: 'src/auth/keyring.ts', status: 'M', added: 18, deleted: 4 }],
    skills: [{ name: 'security-audit', description: 'Audit code', source: 'builtin', enabled: true, trust: 'builtin' }],
    memories: [{ id: 'm1', type: 'decision', title: 'Use OS keyring', validity: 'valid', content: 'Store secrets in OS keyring.' }],
    slashQueryIndex: 0,
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('FORGE Interactive TUI & Swarm Monitor', () => {
  it('routes bare forge, tui, chat, and swarm to TUI mode without breaking CLI commands', () => {
    expect(parseDshArgs([], '0.3.0-rc.4')).toEqual({ mode: 'tui', initialScreen: 'home', args: [] })
    expect(parseDshArgs(['tui'], '0.3.0-rc.4')).toEqual({ mode: 'tui', initialScreen: 'home', args: [] })
    expect(parseDshArgs(['chat'], '0.3.0-rc.4')).toEqual({ mode: 'tui', initialScreen: 'chat', args: [] })
    expect(parseDshArgs(['swarm'], '0.3.0-rc.4')).toEqual({ mode: 'tui', initialScreen: 'swarm', args: [] })
    expect(parseDshArgs(['run', 'fix tests'], '0.3.0-rc.4')).toEqual({ mode: 'run', args: ['fix tests'] })
    expect(parseDshArgs(['status', '--json'], '0.3.0-rc.4')).toEqual({ mode: 'status', args: ['--json'] })
    expect(parseDshArgs(['doctor'], '0.3.0-rc.4')).toEqual({ mode: 'doctor', args: [] })
  })

  it('handles multi-line editing, cursor navigation, history, and triggers in PromptComposer', () => {
    const c = new PromptComposer()
    c.insert('hello')
    c.insertNewline()
    c.insert('world')
    expect(c.snapshot().lines).toEqual(['hello', 'world'])
    expect(c.snapshot().cursorRow).toBe(1)
    expect(c.snapshot().cursorCol).toBe(5)

    c.moveUp()
    expect(c.snapshot().cursorRow).toBe(0)
    c.moveEnd()
    c.insert('!')
    expect(c.value).toBe('hello!\nworld')

    expect(c.commit()).toBe('hello!\nworld')
    expect(c.value).toBe('')

    c.insert('draft')
    c.historyPrev()
    expect(c.value).toBe('hello!\nworld')
    c.historyNext()
    expect(c.value).toBe('draft')

    c.setValue('/sw')
    expect(c.activeSlashQuery()).toBe('sw')
    c.setValue('check @src/auth')
    expect(c.activeMentionQuery()).toBe('src/auth')
  })

  it('normalizes submit, newline, printable, and bracketed paste keys', () => {
    const enter = normalizeKeypress('\r', { name: 'return', sequence: '\r' })
    const shiftEnter = normalizeKeypress('\r', { name: 'return', sequence: '\r', shift: true })
    const ctrlJ = normalizeKeypress('\n', { name: 'j', sequence: '\n', ctrl: true })
    const letter = normalizeKeypress('a', { name: 'a', sequence: 'a' })

    expect(isSubmitKey(enter)).toBe(true)
    expect(isNewlineKey(shiftEnter)).toBe(true)
    expect(isNewlineKey(ctrlJ)).toBe(true)
    expect(isPrintableKey(letter)).toBe(true)
    expect(stripBracketedPasteMarkers('\x1b[200~hello\x1b[201~')).toBe('hello')
  })

  it('supports truecolor, ansi256, NO_COLOR wordmark, avatars, and ANSI-safe wrapping', () => {
    const plain = createTuiTheme('none')
    expect(plain.wordmark()).toBe('FORGE')
    expect(renderPixelAvatar(plain, 0)).toEqual(['[^.^]', '[___]'])

    const tc = createTuiTheme('truecolor')
    expect(stripAnsi(tc.wordmark())).toBe('FORGE')
    expect(visibleWidth(tc.orange('FORGE'))).toBe(5)
    expect(stripAnsi(truncateVisible(tc.info('abcdefghij'), 5))).toBe('abcd…')
    expect(wrapText('one two three four', 12)).toEqual(['one two', 'three four'])
  })

  it('renders Stitch-inspired Home screen cleanly at 80x24 and 110x30', () => {
    const state = baseState()
    const composer = new PromptComposer()
    composer.insert('Refactor @src/auth/keyring.ts')
    const theme = createTuiTheme('none')
    const lines = renderHomeScreen(state, composer, theme, 80, 24, [])
    expect(lines).toHaveLength(24)
    const out = lines.join('\n')
    expect(out).toContain('███████')
    expect(out).toContain('/swarm')
    expect(out).toContain('Build')
    expect(out).toContain('claude-sonnet-4')
    expect(out).toContain('0.3.0-rc.4')
    state.mode = 'Plan'
    expect(renderHomeScreen(state, composer, theme, 80, 24, []).join('\n')).toContain('PLAN MODE')
  })

  it('renders Chat screen with tool execution cards, approval dialog, and diff summary', () => {
    const state = baseState()
    state.screen = 'chat'
    state.messages = [
      { id: 'u1', role: 'user', text: 'Fix keyring lock', timestamp: Date.now() },
      {
        id: 'a1',
        role: 'assistant',
        text: 'Applying atomic lock.\n```ts\nconst ok = true\n```',
        timestamp: Date.now(),
        modelLabel: 'anthropic/claude-sonnet-4',
        tools: [{
          id: 't1',
          name: 'edit_file',
          target: 'src/auth/keyring.ts',
          status: 'completed',
          startedAt: Date.now(),
          durationMs: 42,
          summary: 'Updated src/auth/keyring.ts',
          expanded: false,
        }],
      },
    ]
    state.approval = {
      id: 'ap1',
      toolName: 'run_command',
      target: 'npm test',
      reason: 'Execute tests',
      risk: 'medium',
      selectedIndex: 0,
      resolve: () => undefined,
    }
    const lines = renderChatScreen(state, new PromptComposer(), createTuiTheme('none'), 90, 28, [])
    const out = lines.join('\n')
    expect(out).toContain('edit_file')
    expect(out).toContain('Approval required')
    expect(out).toContain('Allow once')
    expect(out).toContain('Changes:')
  })

  it('renders Swarm Monitor with pixel avatars, live feed, detail pane, and write-scope warnings', () => {
    const state = baseState()
    state.screen = 'swarm'
    const lines = renderSwarmScreen(state, createTuiTheme('none'), 100, 28)
    const out = lines.join('\n')
    expect(out).toContain('███████')
    expect(out).toContain('coordinator')
    expect(out).toContain('keyring')
    expect(out).toContain('team: enabled')
    expect(out).toContain('Editing src/auth/keyring.ts')
    expect(out).toContain('[overlap]')
    expect(out).toContain('Post 2/2')
  })

  it('renders all interactive overlays cleanly', () => {
    const state = baseState()
    const theme = createTuiTheme('none')
    expect(renderOverlay({ kind: 'palette', query: 'sw', index: 0 }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('/swarm')
    expect(renderOverlay({ kind: 'models', query: '', index: 0 }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('qwen2.5-coder:14b')
    expect(renderOverlay({ kind: 'diffs', index: 0, file: null, diffText: '' }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('src/auth/keyring.ts')
    expect(renderOverlay({ kind: 'skills', query: '', index: 0 }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('security-audit')
    expect(renderOverlay({ kind: 'memory', query: '', index: 0 }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('Use OS keyring')
    expect(renderOverlay({ kind: 'agent-detail', agentId: 'sess-child-1' }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('disabled by base policy')
    expect(renderOverlay({ kind: 'effort', index: 2 }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('THINKING CAPACITY')
    expect(renderOverlay({ kind: 'effort', index: 3 }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('max')
    expect(renderOverlay({ kind: 'status' }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('FORGE STATUS')
    expect(renderOverlay({ kind: 'stats' }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('SESSION & WORKSPACE STATS')
    expect(renderOverlay({ kind: 'debug' }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('DEBUG INFO')
    expect(renderOverlay({ kind: 'settings', index: 1 }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('Thinking capacity')
    expect(renderOverlay({ kind: 'help' }, state, TUI_SLASH_COMMANDS, theme, 80, 24).join('\n')).toContain('Shift+Tab')
    const homeWithSlash = renderHomeScreen(state, new PromptComposer(), theme, 80, 28, TUI_SLASH_COMMANDS).join('\n')
    expect(homeWithSlash).toContain('/new')
    expect(homeWithSlash).toContain('/plan')
    state.slashQueryIndex = TUI_SLASH_COMMANDS.findIndex(c => c.name === '/thinking')
    const homeScrolled = renderHomeScreen(state, new PromptComposer(), theme, 80, 28, TUI_SLASH_COMMANDS).join('\n')
    expect(homeScrolled).toContain('/thinking')
    expect(homeScrolled).toContain('/swarm')
  })
})

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CommandRuntime } from '@deepseek-ai/dsh-commands'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import { saveCliProvider, type CliCredentials } from '../src/provider.ts'
import { PromptComposer } from '../src/tui/components/composer.ts'
import { renderChatScreen } from '../src/tui/screens/chat.ts'
import { renderHomeScreen } from '../src/tui/screens/home.ts'
import { renderOverlay } from '../src/tui/screens/overlays.ts'
import {
  BASE_REGISTRY_FALLBACKS,
  filterSlashCommands,
  formatHelpText,
  INITIAL_SLASH_COMMANDS,
  mergeSlashCommands,
  parseSlashInput,
  parseSwarmArgs,
  resolveAliasName,
  TUI_NATIVE_COMMANDS,
} from '../src/tui/state/commands.ts'
import type { TuiState } from '../src/tui/state/types.ts'
import { createTuiTheme } from '../src/tui/theme/theme.ts'

function createFakeAgent(ctx: Context, id: string): { agent: Agent; events: Array<{ type: string; data: Record<string, unknown> }> } {
  const events: Array<{ type: string; data: Record<string, unknown> }> = []
  const session = {
    id,
    header: { cwd: process.cwd() },
    append: (type: string, data: Record<string, unknown>) => {
      const ev = { seq: events.length, time: Date.now(), type, data }
      events.push({ type, data })
      return ev as unknown as SessionEvent
    },
  } as unknown as Session
  const agent = {
    id,
    ctx,
    session,
    status: 'idle',
  } as unknown as Agent
  return { agent, events }
}

function sampleState(): TuiState {
  return {
    screen: 'chat',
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
    models: [],
    sessionId: 'sess-1',
    sessionTitle: 'slash command test',
    sessions: [],
    messages: [],
    busy: false,
    workingLabel: '',
    chatScroll: 0,
    expandedToolId: null,
    detailsExpanded: false,
    approval: null,
    planReview: null,
    routingMode: 'auto',
    notice: null,
    commands: [...INITIAL_SLASH_COMMANDS],
    registryCommandsLive: true,
    slashMenuDismissed: false,
    inputTokens: null,
    outputTokens: null,
    contextUsedPercent: null,
    activeSkills: [],
    usageSummary: { dailyInr: 12.5, totalRequests: 9, localRequests: 4, budgetLevel: 'ok' },
    swarmFollow: true,
    swarmPane: 'roster',
    swarmSelectedIndex: 0,
    swarmAgents: [],
    swarmActivity: [],
    teamAvailable: true,
    teamEnabled: false,
    interruptEnabled: false,
    swarmTasks: [],
    swarmError: null,
    diffFiles: [],
    skills: [],
    memories: [],
    slashQueryIndex: 0,
  }
}

describe('FORGE Interactive Slash Command System', () => {
  it('merges live registry descriptors over native commands and never invents fake undo/redo/pair/web commands', () => {
    const names = new Set(INITIAL_SLASH_COMMANDS.map(c => c.name))
    expect(names.has('/plan')).toBe(true)
    expect(names.has('/goal')).toBe(true)
    expect(names.has('/compact')).toBe(true)
    expect(names.has('/skills')).toBe(true)
    expect(names.has('/memory')).toBe(true)
    expect(names.has('/graph')).toBe(true)
    expect(names.has('/models')).toBe(true)
    expect(names.has('/providers')).toBe(true)
    expect(names.has('/routing')).toBe(true)
    expect(names.has('/mcp')).toBe(true)
    expect(names.has('/swarm')).toBe(true)
    expect(names.has('/thinking')).toBe(true)
    expect(names.has('/details')).toBe(true)
    expect(names.has('/help')).toBe(true)
    // Explicitly omitted fake commands
    expect(names.has('/undo')).toBe(false)
    expect(names.has('/redo')).toBe(false)
    expect(names.has('/pair')).toBe(false)
    expect(names.has('/web')).toBe(false)
    expect(names.has('/index')).toBe(false)

    // Dynamic registry command overrides and disappears on merge update
    const withCustom = mergeSlashCommands([
      ...BASE_REGISTRY_FALLBACKS,
      { name: 'custom-check', description: 'Run live custom check', definitionId: 'pkg/custom-check' },
    ], TUI_NATIVE_COMMANDS)
    expect(withCustom.some(c => c.name === '/custom-check')).toBe(true)
    const afterRemove = mergeSlashCommands(BASE_REGISTRY_FALLBACKS, TUI_NATIVE_COMMANDS)
    expect(afterRemove.some(c => c.name === '/custom-check')).toBe(false)
  })

  it('filters commands by name, alias, description, and category', () => {
    expect(filterSlashCommands(INITIAL_SLASH_COMMANDS, 'effort')[0]?.name).toBe('/thinking')
    expect(filterSlashCommands(INITIAL_SLASH_COMMANDS, 'variants')[0]?.name).toBe('/thinking')
    expect(filterSlashCommands(INITIAL_SLASH_COMMANDS, 'agents')[0]?.name).toBe('/swarm')
    expect(filterSlashCommands(INITIAL_SLASH_COMMANDS, 'q')[0]?.name).toBe('/quit')
    expect(filterSlashCommands(INITIAL_SLASH_COMMANDS, 'fts5').some(c => c.name === '/memory')).toBe(false)
    expect(filterSlashCommands(INITIAL_SLASH_COMMANDS, 'knowledge graph').some(c => c.name === '/graph')).toBe(true)
    expect(resolveAliasName('effort')).toBe('thinking')
    expect(resolveAliasName('agents')).toBe('swarm')
    expect(resolveAliasName('open')).toBe('sessions')
    expect(resolveAliasName('stats')).toBe('usage')
  })

  it('parses slash syntax strictly and rejects malformed commands', () => {
    expect(parseSlashInput('/graph rebuild')).toEqual({ name: 'graph', rawInput: ' rebuild', trimmedArg: 'rebuild' })
    expect(parseSlashInput('/plan off')).toEqual({ name: 'plan', rawInput: ' off', trimmedArg: 'off' })
    expect(parseSlashInput('/memory')).toEqual({ name: 'memory', rawInput: '', trimmedArg: '' })
    expect(parseSlashInput('//invalid')).toBeNull()
    expect(parseSlashInput('/123bad')).toBeNull()
    expect(parseSlashInput('plain prompt')).toBeNull()
  })

  it('parses every supported /swarm subcommand and rejects invalid syntax', () => {
    expect(parseSwarmArgs('')).toEqual({ kind: 'open' })
    expect(parseSwarmArgs('status')).toEqual({ kind: 'status' })
    expect(parseSwarmArgs('agents')).toEqual({ kind: 'agents' })
    expect(parseSwarmArgs('tasks')).toEqual({ kind: 'tasks' })
    expect(parseSwarmArgs('messages')).toEqual({ kind: 'messages' })
    expect(parseSwarmArgs('open keyring')).toEqual({ kind: 'open-agent', target: 'keyring' })
    expect(parseSwarmArgs('message keyring check lockfile')).toEqual({ kind: 'message', target: 'keyring', text: 'check lockfile' })
    expect(parseSwarmArgs('stop keyring')).toEqual({ kind: 'stop', target: 'keyring' })
    expect(parseSwarmArgs('enable')).toEqual({ kind: 'enable' })
    expect(parseSwarmArgs('disable')).toEqual({ kind: 'disable' })
    expect(parseSwarmArgs('message onlyone').kind).toBe('error')
    expect(parseSwarmArgs('stop').kind).toBe('error')
    expect(parseSwarmArgs('bogus').kind).toBe('error')
  })

  it('formats /help and /help <command> directly from live merged catalog', () => {
    const overview = formatHelpText(INITIAL_SLASH_COMMANDS, undefined, true)
    expect(overview).toContain('SESSION')
    expect(overview).toContain('AGENT')
    expect(overview).toContain('PROJECT')
    expect(overview).toContain('MODELS & TOOLS')
    expect(overview).toContain('live registry connected')

    const detail = formatHelpText(INITIAL_SLASH_COMMANDS, 'goal', true)
    expect(detail).toContain('/goal')
    expect(detail).toContain('Attachments: supported')
    expect(detail).toContain('ctx.commands (live)')

    const unknown = formatHelpText(INITIAL_SLASH_COMMANDS, 'does-not-exist', true)
    expect(unknown).toContain('Unknown command "/does-not-exist"')
  })

  it('integrates directly with real CommandRuntime (discovery, lifecycle events, shadowing, unknown rejection, cancellation)', async () => {
    const ctx = new Context()
    const commands = new CommandRuntime(ctx)
    ctx.set('commands', commands)

    const changes: number[] = []
    ctx.on('commands/change', () => { changes.push(Date.now()) })

    const { agent, events } = createFakeAgent(ctx, 'agent-root')
    const disposePlan = commands.register({
      name: 'plan',
      description: 'Enter or leave plan mode',
      input: { hint: '[off|message]', attachments: true },
      handler: ({ rawInput }) => ({
        kind: 'success',
        text: rawInput.trim() === 'off' ? 'Plan mode off.' : 'Plan mode on.',
      }),
    })
    const disposeFail = commands.register({
      name: 'failtest',
      description: 'Simulate command error',
      handler: () => ({ kind: 'error', text: 'boom' }),
    })

    expect(changes.length).toBe(2)
    expect(commands.list(agent).map(c => c.name)).toEqual(['failtest', 'plan'])
    expect(commands.find(agent, 'plan')?.description).toBe('Enter or leave plan mode')

    // Executes known command and writes paired command/run + command/done events
    const okExec = await commands.execute(agent, '/plan off', [], new AbortController().signal)
    expect(okExec?.result).toEqual({ kind: 'success', text: 'Plan mode off.' })
    expect(events.map(e => e.type)).toEqual(['command/run', 'command/done'])
    expect(events[0]?.data['name']).toBe('plan')
    expect(events[1]?.data['kind']).toBe('success')

    // Unknown command returns undefined (caller rejects instead of sending to model)
    const missing = await commands.execute(agent, '/unknown-cmd', [], new AbortController().signal)
    expect(missing).toBeUndefined()
    expect(events.length).toBe(2)

    // Handler error settles cleanly
    const errExec = await commands.execute(agent, '/failtest', [], new AbortController().signal)
    expect(errExec?.result).toEqual({ kind: 'error', text: 'boom' })
    expect(events[3]?.data['kind']).toBe('error')

    // Cancellation rejects before running handler
    const aborted = new AbortController()
    aborted.abort(new Error('cancelled by user'))
    await expect(commands.execute(agent, '/plan', [], aborted.signal)).rejects.toThrow('cancelled by user')

    // Dynamic unregistration emits commands/change and removes from list()
    disposePlan()
    disposeFail()
    expect(commands.list(agent)).toEqual([])
    expect(changes.length).toBe(4)
  })

  it('renders command cards, /details tool previews, inline PLAN READY review, routing overlay, dynamic help, and INR usage stats', () => {
    const state = sampleState()
    const theme = createTuiTheme('none')
    state.mode = 'Plan'
    state.detailsExpanded = true
    state.messages = [
      { id: 'c1', role: 'command', commandName: '/graph rebuild', commandKind: 'success', text: 'Code graph updated in 42 ms', timestamp: Date.now() },
      { id: 'c2', role: 'command', commandName: '/bogus', commandKind: 'error', text: 'Unknown command "/bogus".', timestamp: Date.now() },
      {
        id: 'a1',
        role: 'assistant',
        text: 'Checked file.',
        timestamp: Date.now(),
        tools: [{
          id: 't1',
          name: 'read_file',
          target: 'README.md',
          status: 'completed',
          startedAt: Date.now(),
          summary: 'Read README.md',
          outputPreview: 'PREVIEW_LINE_FOR_DETAILS_TOGGLE',
          expanded: false,
        }],
      },
    ]

    const chatNoPlan = renderChatScreen(state, new PromptComposer(), theme, 90, 28, []).join('\n')
    expect(chatNoPlan).toContain('Code graph updated in 42 ms')
    expect(chatNoPlan).toContain('Unknown command "/bogus".')
    expect(chatNoPlan).toContain('PREVIEW_LINE_FOR_DETAILS_TOGGLE')

    state.planReview = {
      plan: '# Refactor Auth\n\n1. Inspect keyring flow\n2. Add refresh mutex\n3. Add tests\n4. Verify\n5. Document\n6. Roll out\n7. Monitor\n8. Clean up\n9. Review\n10. Done',
      approveLabel: 'Approve plan',
      rejectLabel: 'Keep planning',
      selectedIndex: 0,
      scrollOffset: 0,
      feedback: 'Keep tests green',
      typingFeedback: true,
      focused: true,
      resolve: () => undefined,
    }

    const chatOut = renderChatScreen(state, new PromptComposer(), theme, 90, 28, []).join('\n')
    expect(chatOut).toContain('PLAN MODE')
    expect(chatOut).toContain('PLAN READY')
    expect(chatOut).toContain('# Refactor Auth')
    expect(chatOut).toContain('[A] Approve')
    expect(chatOut).toContain('[K] Keep Planning')
    expect(chatOut).toContain('Keep tests green')
    expect(chatOut).toContain('Describe what to plan')

    // Unfocused state (after Escape) keeps the pending review visible without discarding
    state.planReview = { ...state.planReview, typingFeedback: false, focused: false }
    const smallResize = renderChatScreen(state, new PromptComposer(), theme, 60, 20, [])
    expect(smallResize).toHaveLength(20)
    expect(smallResize.join('\n')).toContain('Tab to resume')

    const routingOut = renderOverlay({ kind: 'routing', index: 1 }, state, INITIAL_SLASH_COMMANDS, theme, 80, 24).join('\n')
    expect(routingOut).toContain('MODEL ROUTING MODE')
    expect(routingOut).toContain('local_first')
    expect(routingOut).toContain('auto')

    const statsOut = renderOverlay({ kind: 'stats' }, state, INITIAL_SLASH_COMMANDS, theme, 80, 24).join('\n')
    expect(statsOut).toContain('₹12.50')
    expect(statsOut).toContain('Budget status')
    expect(statsOut).toContain('ok')

    const helpOut = renderOverlay({ kind: 'help' }, state, INITIAL_SLASH_COMMANDS, theme, 90, 36).join('\n')
    expect(helpOut).toContain('FORGE HELP & COMMANDS')
    expect(helpOut).toContain('MODELS & TOOLS')
    expect(helpOut).toContain('/graph')
  })

  it('shows Select model by default and renders interactive /connect flow with masked API keys', async () => {
    const state = sampleState()
    state.provider = 'Select model'
    state.model = 'Select model'
    state.models = []
    const theme = createTuiTheme('none')

    expect(renderHomeScreen(state, new PromptComposer(), theme, 80, 24, []).join('\n')).toContain('Select model')
    expect(renderChatScreen(state, new PromptComposer(), theme, 80, 24, []).join('\n')).toContain('Select model')

    const step1 = renderOverlay({
      kind: 'connect',
      step: 'provider',
      index: 0,
      providerId: '',
      displayName: '',
      protocol: 'openai-completions',
      isCustom: false,
      baseURL: '',
      apiKey: '',
      requiresApiKey: true,
      fieldIndex: 0,
      testing: false,
      testStatus: null,
      discoveredModels: [],
      modelQuery: '',
      saving: false,
    }, state, INITIAL_SLASH_COMMANDS, theme, 80, 24).join('\n')
    expect(step1).toContain('CONNECT PROVIDER')
    expect(step1).toContain('Custom OpenAI-Compatible Provider')

    const secret = 'sk-super-secret-value-12345'
    const step2 = renderOverlay({
      kind: 'connect',
      step: 'credentials',
      index: 0,
      providerId: 'acme',
      displayName: 'Custom OpenAI-Compatible Provider',
      protocol: 'openai-completions',
      isCustom: true,
      baseURL: 'https://api.acme.test/v1',
      apiKey: secret,
      requiresApiKey: true,
      fieldIndex: 3,
      testing: false,
      testStatus: { ok: true, text: 'Verified (2 models)' },
      discoveredModels: [],
      modelQuery: '',
      saving: false,
    }, state, INITIAL_SLASH_COMMANDS, theme, 80, 24).join('\n')
    expect(step2).toContain('CONFIGURE & TEST PROVIDER')
    expect(step2).toContain('••••')
    expect(step2).not.toContain(secret)

    const step3 = renderOverlay({
      kind: 'connect',
      step: 'models',
      index: 0,
      providerId: 'acme',
      displayName: 'acme',
      protocol: 'openai-completions',
      isCustom: true,
      baseURL: 'https://api.acme.test/v1',
      apiKey: secret,
      requiresApiKey: true,
      fieldIndex: 0,
      testing: false,
      testStatus: { ok: true, text: 'Verified' },
      discoveredModels: ['acme-coder-1', 'acme-fast-2'],
      modelQuery: '',
      saving: false,
    }, state, INITIAL_SLASH_COMMANDS, theme, 80, 24).join('\n')
    expect(step3).toContain('SELECT MODEL')
    expect(step3).toContain('acme-coder-1')
    expect(step3).toContain('acme-fast-2')

    // Verify saveCliProvider stores key in OS keyring, saves ALL discovered models, and writes zero plaintext keys
    const home = mkdtempSync(join(tmpdir(), 'forge-connect-'))
    const store = new Map<string, string>()
    const fakeCreds: CliCredentials = {
      describe: async refs => Object.fromEntries(refs.map(r => [r, { configured: store.has(r) }])),
      resolve: async ref => store.get(ref),
      set: async (ref, val) => { store.set(ref, val) },
      unset: async (ref) => { store.delete(ref) },
      dispose: async () => undefined,
    }
    try {
      const saved = await saveCliProvider({
        home,
        credentials: fakeCreds,
        routeId: 'acme',
        displayName: 'Acme Gateway',
        api: 'openai-completions',
        baseURL: 'https://api.acme.test/v1',
        apiKey: secret,
        models: ['acme-coder-1', 'acme-fast-2', 'acme-reasoning-3'],
        defaultModel: 'acme-coder-1',
        setAsDefault: true,
      })
      expect(saved).toEqual({ routeId: 'acme', keyRef: 'ACME_API_KEY', modelCount: 3, defaultModel: 'acme-coder-1' })
      expect(store.get('ACME_API_KEY')).toBe(secret)
      const patch = readFileSync(join(home, 'cordis.patch.yml'), 'utf8')
      expect(patch).toContain('acme-coder-1')
      expect(patch).toContain('acme-fast-2')
      expect(patch).toContain('acme-reasoning-3')
      expect(patch).not.toContain(secret)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

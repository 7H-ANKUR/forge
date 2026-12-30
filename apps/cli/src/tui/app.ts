/**
 * Full-screen FORGE Terminal User Interface controller.
 * Owns alternate screen lifecycle, synchronized frame rendering, keyboard dispatch,
 * slash command execution, and guaranteed terminal restoration on every exit path.
 */

import { basename, resolve } from 'node:path'
import readline from 'node:readline'
import type { RunProfileOptions } from '../profile-boot.ts'
import { PromptComposer } from './components/composer.ts'
import { isNewlineKey, isPrintableKey, isSubmitKey, normalizeKeypress, type NodeKeypress, type TuiKeyEvent } from './keybindings/keys.ts'
import { renderChatScreen } from './screens/chat.ts'
import { renderHomeScreen } from './screens/home.ts'
import { renderOverlay } from './screens/overlays.ts'
import { renderSwarmScreen } from './screens/swarm.ts'
import { FORGE_CLI_PROVIDERS, type ProviderProtocol } from '../provider.ts'
import {
  filterSlashCommands,
  formatHelpText,
  INITIAL_SLASH_COMMANDS,
  mergeSlashCommands,
  parseSlashInput,
  parseSwarmArgs,
  resolveAliasName,
  TUI_NATIVE_COMMANDS,
} from './state/commands.ts'
import { ForgeTuiRuntimeBridge } from './state/runtime-bridge.ts'
import type { EffortLevel, ExecutionMode, TuiScreen, TuiState } from './state/types.ts'
import { createTuiTheme, detectColorDepth } from './theme/theme.ts'

export { INITIAL_SLASH_COMMANDS as TUI_SLASH_COMMANDS }

const EFFORT_LEVELS: readonly EffortLevel[] = ['low', 'medium', 'high', 'max']
const ROUTING_MODES = ['manual', 'auto', 'budget', 'performance', 'local_first'] as const
const CONNECT_PROTOCOLS: readonly ProviderProtocol[] = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
]

export interface ForgeTuiOptions {
  readonly version: string
  readonly initialScreen?: TuiScreen
  readonly cwd?: string
  readonly profileOptions?: Pick<RunProfileOptions, 'packageManager'>
}

const MODE_ORDER: readonly ExecutionMode[] = ['Build', 'Plan', 'Read Only']

export class ForgeTuiApp {
  private readonly state: TuiState
  private readonly composer = new PromptComposer()
  private readonly theme = createTuiTheme(detectColorDepth(process.stdout))
  private readonly bridge: ForgeTuiRuntimeBridge
  private readonly stdin = process.stdin
  private readonly stdout = process.stdout

  private renderQueued = false
  private cleanedUp = false
  private exitResolve: ((code: number) => void) | null = null
  private lastCtrlC = 0
  private onKeypressRef: ((str: string | undefined, key: NodeKeypress | undefined) => void) | null = null
  private onResizeRef: (() => void) | null = null

  constructor(options: ForgeTuiOptions) {
    const workspaceRoot = resolve(options.cwd ?? process.cwd())
    const workspaceName = basename(workspaceRoot) || workspaceRoot
    this.state = {
      screen: options.initialScreen ?? 'home',
      overlay: null,
      version: options.version,
      workspaceRoot,
      workspaceName,
      branch: null,
      runtimeStatus: 'connecting',
      runtimeMessage: 'Loading workspace…',
      updateNotice: null,
      mode: 'Build',
      provider: 'Select model',
      model: 'Select model',
      reasoningEffort: 'high',
      models: [],
      sessionId: null,
      sessionTitle: workspaceName,
      sessions: [],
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
      commands: [...INITIAL_SLASH_COMMANDS],
      registryCommandsLive: false,
      slashMenuDismissed: false,
      inputTokens: null,
      outputTokens: null,
      contextUsedPercent: null,
      activeSkills: [],
      usageSummary: null,
      swarmFollow: true,
      swarmPane: 'roster',
      swarmSelectedIndex: 0,
      swarmAgents: [
        {
          id: 'lead',
          name: 'coordinator',
          role: 'Lead session agent',
          parentId: null,
          provider: 'local',
          model: 'pending',
          backend: 'in-process',
          local: true,
          continuable: true,
          state: 'inactive',
          currentTask: 'Ready — submit a prompt to start the runtime',
          lastActivity: 'ready',
          lastActivityAt: Date.now(),
          paletteIndex: 0,
        },
      ],
      swarmActivity: [],
      teamAvailable: false,
      teamEnabled: false,
      interruptEnabled: false,
      swarmTasks: [],
      swarmError: null,
      diffFiles: [],
      skills: [],
      memories: [],
      slashQueryIndex: 0,
    }

    this.bridge = new ForgeTuiRuntimeBridge(
      workspaceRoot,
      {
        onChange: () => { this.scheduleRender() },
        onStreamDelta: (msgId, delta) => {
          const target = this.state.messages.find(m => m.id === msgId)
          if (target) {
            this.state.messages = this.state.messages.map(m =>
              m.id === msgId ? { ...m, text: m.text + delta, streaming: true } : m,
            )
          }
          this.scheduleRender()
        },
        onAssistantMessage: (msgId, fullText, modelLabel) => {
          this.state.messages.push({
            id: msgId,
            role: 'assistant',
            text: fullText,
            timestamp: Date.now(),
            ...(modelLabel ? { modelLabel } : {}),
          })
          this.state.busy = false
          this.state.chatScroll = 0
          this.scheduleRender()
        },
        onTurnState: (busy, label) => {
          this.state.busy = busy
          this.state.workingLabel = label ?? (busy ? 'Working…' : '')
          this.scheduleRender()
        },
        onToolEvent: (tool) => {
          const last = this.state.messages[this.state.messages.length - 1]
          if (last && last.role === 'assistant') {
            const tools = [...(last.tools ?? [])]
            const existingIdx = tools.findIndex(t => t.id === tool.id)
            if (existingIdx >= 0) tools[existingIdx] = tool
            else tools.push(tool)
            this.state.messages[this.state.messages.length - 1] = { ...last, tools }
          }
          this.scheduleRender()
        },
        onSwarmActivity: (entry) => {
          this.state.swarmActivity.push(entry)
          if (this.state.swarmActivity.length > 200) this.state.swarmActivity.shift()
          if (this.state.swarmFollow && this.state.swarmPane === 'feed') {
            this.state.swarmSelectedIndex = Math.max(0, this.state.swarmActivity.length - 1)
          }
          this.scheduleRender()
        },
        onSwarmRefresh: () => { void this.refreshSwarm() },
        onApprovalRequest: (req) => {
          this.state.approval = { ...req, selectedIndex: 0 }
          this.scheduleRender()
        },
        onPlanReview: (req) => {
          this.state.screen = 'chat'
          this.state.overlay = null
          this.state.planReview = {
            plan: req.plan,
            approveLabel: req.approveLabel,
            rejectLabel: req.rejectLabel,
            selectedIndex: 0,
            scrollOffset: 0,
            feedback: '',
            typingFeedback: false,
            focused: true,
            resolve: req.resolve,
          }
          this.state.busy = false
          this.scheduleRender()
        },
        onCommandsChanged: (descriptors) => {
          this.state.commands = mergeSlashCommands(descriptors, TUI_NATIVE_COMMANDS)
          this.state.registryCommandsLive = true
          this.scheduleRender()
        },
        onNotice: (msg) => {
          this.state.notice = msg
          this.scheduleRender()
        },
      },
      options.profileOptions,
    )
  }

  private async refreshSwarm(): Promise<void> {
    const snap = await this.bridge.readSwarmSnapshot(this.state.provider, this.state.model)
    this.state.swarmAgents = snap.agents
    this.state.swarmTasks = snap.tasks
    this.state.teamAvailable = snap.teamAvailable
    this.state.teamEnabled = snap.teamEnabled
    this.state.interruptEnabled = snap.interruptEnabled
    this.state.swarmError = snap.error
    this.scheduleRender()
  }

  private matchingSlashCommands() {
    if (this.state.slashMenuDismissed) return []
    const query = this.composer.activeSlashQuery()
    if (query === null) return []
    return filterSlashCommands(this.state.commands, query)
  }

  private appendCommandMessage(commandName: string, kind: 'success' | 'error', text: string): void {
    this.state.screen = 'chat'
    this.state.messages.push({
      id: `cmd-${String(Date.now())}-${String(this.state.messages.length)}`,
      role: 'command',
      commandName,
      commandKind: kind,
      text,
      timestamp: Date.now(),
    })
    this.state.chatScroll = 0
    this.state.notice = null
    this.scheduleRender()
  }

  private renderFrame(): string[] {
    const cols = Math.max(40, this.stdout.columns || 100)
    const rows = Math.max(16, this.stdout.rows || 28)
    if (this.state.overlay) {
      return renderOverlay(this.state.overlay, this.state, this.state.commands, this.theme, cols, rows)
    }
    if (this.state.screen === 'swarm') {
      return renderSwarmScreen(this.state, this.theme, cols, rows)
    }
    if (this.state.screen === 'chat') {
      return renderChatScreen(this.state, this.composer, this.theme, cols, rows, this.matchingSlashCommands())
    }
    return renderHomeScreen(this.state, this.composer, this.theme, cols, rows, this.matchingSlashCommands())
  }

  private draw(): void {
    if (this.cleanedUp) return
    const lines = this.renderFrame()
    const payload = `\x1b[?2026h\x1b[H${lines.map(l => `${l}\x1b[K`).join('\r\n')}\x1b[J\x1b[?2026l`
    this.stdout.write(payload)
  }

  private scheduleRender(): void {
    if (this.renderQueued || this.cleanedUp) return
    this.renderQueued = true
    setImmediate(() => {
      this.renderQueued = false
      this.draw()
    })
  }

  private async executeSwarmCommand(arg: string): Promise<void> {
    const action = parseSwarmArgs(arg)
    if (action.kind === 'error') {
      this.appendCommandMessage('/swarm', 'error', action.message)
      return
    }
    if (action.kind === 'open') {
      this.state.screen = 'swarm'
      this.state.overlay = null
      await this.refreshSwarm()
      return
    }
    await this.refreshSwarm()
    switch (action.kind) {
      case 'status': {
        const running = this.state.swarmAgents.filter(a => a.state === 'running' || a.state === 'starting').length
        this.appendCommandMessage('/swarm status', 'success', [
          `Agents: ${String(this.state.swarmAgents.length)} total (${String(running)} running)`,
          `Team mode: ${this.state.teamAvailable ? (this.state.teamEnabled ? 'enabled' : 'disabled') : 'not mounted'}`,
          `Shared tasks: ${String(this.state.swarmTasks.length)}`,
          `Activity entries: ${String(this.state.swarmActivity.length)}`,
          `Subagent interrupt: ${this.state.interruptEnabled ? 'enabled' : 'disabled by base policy'}`,
        ].join('\n'))
        return
      }
      case 'agents': {
        const lines = this.state.swarmAgents.map(a =>
          `- ${a.name} (${a.id.slice(0, 12)}) [${a.state}] · ${a.role} · ${a.continuable ? 'continuable' : 'one-shot'}`,
        )
        this.appendCommandMessage('/swarm agents', 'success', lines.length > 0 ? lines.join('\n') : 'No agents registered.')
        return
      }
      case 'tasks': {
        if (!this.state.teamEnabled) {
          this.appendCommandMessage('/swarm tasks', 'success', 'Team mode is off. Run /swarm enable or /team on to activate the shared task board.')
          return
        }
        const lines = this.state.swarmTasks.map((t) => {
          const warn = t.writeScopeWarnings.length > 0 ? ` [overlap: ${t.writeScopeWarnings.join('; ')}]` : ''
          return `- [${t.status}] ${t.subject} (${t.ownerName ?? 'unassigned'})${warn}`
        })
        this.appendCommandMessage('/swarm tasks', 'success', lines.length > 0 ? lines.join('\n') : 'No shared tasks recorded.')
        return
      }
      case 'messages': {
        const recent = this.state.swarmActivity.slice(-12)
        const lines = recent.map(e => `- [${e.kind}] ${e.agentName}: ${e.summary}`)
        this.appendCommandMessage('/swarm messages', 'success', lines.length > 0 ? lines.join('\n') : 'No agent activity recorded yet.')
        return
      }
      case 'open-agent': {
        const q = action.target.toLowerCase()
        const match = this.state.swarmAgents.find(a =>
          a.id.toLowerCase() === q || a.id.toLowerCase().startsWith(q) || a.name.toLowerCase() === q,
        )
        if (!match) {
          this.appendCommandMessage('/swarm open', 'error', `No agent matched "${action.target}". Run /swarm agents to list live agents.`)
          return
        }
        this.state.overlay = { kind: 'agent-detail', agentId: match.id }
        this.scheduleRender()
        return
      }
      case 'message': {
        const q = action.target.toLowerCase()
        const match = this.state.swarmAgents.find(a =>
          a.id.toLowerCase() === q || a.id.toLowerCase().startsWith(q) || a.name.toLowerCase() === q,
        )
        const targetId = match ? match.id : action.target
        const res = await this.bridge.sendAgentMessage(targetId, action.text)
        this.appendCommandMessage(
          `/swarm message ${action.target}`,
          res.ok ? 'success' : 'error',
          res.ok ? `Sent message to ${match?.name ?? targetId}.` : `Send failed: ${res.error ?? 'unknown error'}`,
        )
        return
      }
      case 'stop': {
        const res = this.bridge.stopSubagent(action.target, this.state.interruptEnabled)
        this.appendCommandMessage(`/swarm stop ${action.target}`, res.ok ? 'success' : 'error', res.message)
        return
      }
      case 'enable':
      case 'disable': {
        const enable = action.kind === 'enable'
        const res = await this.bridge.setTeamEnabled(enable)
        this.appendCommandMessage(
          `/swarm ${action.kind}`,
          res.ok ? 'success' : 'error',
          res.ok ? `Team mode ${enable ? 'enabled' : 'disabled'} for this session.` : `Team mode failed: ${res.error ?? 'unknown error'}`,
        )
        await this.refreshSwarm()
      }
    }
  }

  private async executeSlash(raw: string): Promise<void> {
    const trimmed = raw.trim()
    this.state.slashMenuDismissed = false
    const parsed = parseSlashInput(trimmed)
    if (!parsed) {
      this.appendCommandMessage(trimmed, 'error', `Invalid command syntax "${trimmed}". Commands start with / followed by letters (type /help).`)
      return
    }

    const canon = resolveAliasName(parsed.name)
    const arg = parsed.trimmedArg

    // 1. TUI-native commands
    switch (canon) {
      case 'quit':
        this.quit(0)
        return
      case 'home':
        this.state.screen = 'home'
        this.state.overlay = null
        this.scheduleRender()
        return
      case 'new':
        this.state.messages = []
        this.state.sessionTitle = this.state.workspaceName
        this.state.screen = 'home'
        this.state.overlay = null
        this.composer.clear()
        this.state.notice = 'Started new session.'
        this.scheduleRender()
        return
      case 'sessions': {
        const live = this.bridge.readSessions()
        if (live.length > 0) this.state.sessions = live
        this.state.overlay = { kind: 'sessions', query: '', index: 0 }
        this.scheduleRender()
        return
      }
      case 'details':
        this.state.detailsExpanded = !this.state.detailsExpanded
        this.state.messages = this.state.messages.map(m =>
          m.tools ? { ...m, tools: m.tools.map(t => ({ ...t, expanded: this.state.detailsExpanded })) } : m,
        )
        this.state.notice = `Tool output details ${this.state.detailsExpanded ? 'expanded' : 'collapsed'}.`
        this.scheduleRender()
        return
      case 'swarm':
        await this.executeSwarmCommand(arg)
        return
      case 'connect':
        this.openConnectOverlay()
        return
      case 'thinking': {
        const lower = arg.toLowerCase()
        if (lower === 'low' || lower === 'medium' || lower === 'high' || lower === 'max') {
          this.state.reasoningEffort = lower
          this.state.notice = `Thinking capacity set to ${lower}.`
        } else {
          const curIdx = Math.max(0, EFFORT_LEVELS.indexOf(this.state.reasoningEffort ?? 'high'))
          this.state.overlay = { kind: 'effort', index: curIdx }
        }
        this.scheduleRender()
        return
      }
      case 'status':
        this.state.diffFiles = await this.bridge.readDiffFiles()
        this.state.usageSummary = await this.bridge.readModelHubUsage()
        this.state.overlay = { kind: 'status' }
        this.scheduleRender()
        return
      case 'usage':
        this.state.diffFiles = await this.bridge.readDiffFiles()
        this.state.usageSummary = await this.bridge.readModelHubUsage()
        this.state.overlay = { kind: 'stats' }
        this.scheduleRender()
        return
      case 'debug':
        this.state.overlay = { kind: 'debug' }
        this.scheduleRender()
        return
      case 'settings':
        this.state.overlay = { kind: 'settings', index: 0 }
        this.scheduleRender()
        return
      case 'cd': {
        if (!arg) {
          this.state.notice = `Current directory: ${this.state.workspaceRoot} (usage: /cd <path>)`
          this.scheduleRender()
          return
        }
        try {
          const next = this.bridge.setWorkspaceRoot(arg)
          this.state.workspaceRoot = next
          this.state.workspaceName = basename(next) || next
          const snap = await this.bridge.loadInitialSnapshot()
          this.state.branch = snap.branch
          this.state.diffFiles = snap.diffFiles
          this.state.memories = snap.memories
          this.state.notice = `Workspace changed to ${next}`
        } catch (error) {
          this.appendCommandMessage('/cd', 'error', error instanceof Error ? error.message : String(error))
          return
        }
        this.scheduleRender()
        return
      }
      case 'update':
        this.state.notice = 'Run "forge update --check" or "forge update --yes" to verify & install updates.'
        this.scheduleRender()
        return
      case 'diff':
        this.state.diffFiles = await this.bridge.readDiffFiles()
        this.state.overlay = { kind: 'diffs', index: 0, file: null, diffText: '' }
        this.scheduleRender()
        return
      case 'team': {
        const next = arg === 'off' ? false : arg === 'on' ? true : !this.state.teamEnabled
        const res = await this.bridge.setTeamEnabled(next)
        this.appendCommandMessage(
          '/team',
          res.ok ? 'success' : 'error',
          res.ok ? `Team mode ${next ? 'enabled' : 'disabled'} for this session.` : `Team mode failed: ${res.error ?? 'unknown error'}`,
        )
        await this.refreshSwarm()
        return
      }
      case 'clear':
        this.state.messages = []
        this.state.chatScroll = 0
        this.state.notice = 'Cleared visible messages.'
        this.scheduleRender()
        return
      case 'help':
        if (arg) {
          this.appendCommandMessage(`/help ${arg}`, 'success', formatHelpText(this.state.commands, arg, this.state.registryCommandsLive))
        } else {
          this.state.overlay = { kind: 'help' }
          this.scheduleRender()
        }
        return
      default:
        break
    }

    // 2. Bare interactive openers for rich Vault / Model / Memory pickers
    if (!arg && canon === 'models') {
      if (this.state.models.length === 0) {
        this.openConnectOverlay()
      } else {
        this.state.overlay = { kind: 'models', query: '', index: 0 }
        this.scheduleRender()
      }
      return
    }
    if (!arg && canon === 'skills') {
      this.state.skills = await this.bridge.readSkills()
      this.state.overlay = { kind: 'skills', query: '', index: 0 }
      this.scheduleRender()
      return
    }
    if (!arg && canon === 'memory') {
      this.state.memories = await this.bridge.readMemories()
      this.state.overlay = { kind: 'memory', query: '', index: 0 }
      this.scheduleRender()
      return
    }
    if (!arg && canon === 'routing') {
      const liveMode = await this.bridge.readRoutingMode()
      if (liveMode) this.state.routingMode = liveMode
      const idx = liveMode ? Math.max(0, ROUTING_MODES.indexOf(liveMode)) : 0
      this.state.overlay = { kind: 'routing', index: idx }
      this.scheduleRender()
      return
    }

    // 3. Execute through real `ctx.commands.execute` plane
    const staysInlineOnHome = this.state.screen === 'home' && parsed.name === 'plan' && (!arg || arg.toLowerCase() === 'off')
    this.state.busy = true
    this.state.workingLabel = `Running /${parsed.name}…`
    this.scheduleRender()
    try {
      const outcome = await this.bridge.executeRegistryCommand(trimmed)
      this.state.busy = false
      if (!outcome.executed) {
        this.appendCommandMessage(
          `/${parsed.name}`,
          'error',
          `Unknown command "/${parsed.name}". Type /help to see available commands.`,
        )
        return
      }
      if (parsed.name === 'plan' && outcome.kind === 'success') {
        const leaving = arg.toLowerCase() === 'off'
        this.state.mode = leaving ? 'Build' : 'Plan'
        if (staysInlineOnHome) {
          this.state.notice = leaving
            ? 'Plan mode off.'
            : 'Plan mode active — describe what to plan. Use /plan off to leave.'
          this.scheduleRender()
          return
        }
        if (arg && !leaving) {
          this.state.screen = 'chat'
          this.state.sessionTitle = arg.slice(0, 40)
          this.state.messages.push({
            id: `user-${String(Date.now())}`,
            role: 'user',
            text: arg,
            timestamp: Date.now(),
          })
          this.state.busy = true
          this.state.workingLabel = 'Planning…'
          this.state.chatScroll = 0
          this.scheduleRender()
          return
        }
        this.appendCommandMessage(
          trimmed,
          'success',
          leaving
            ? 'Plan mode off — back in Build mode in the same session.'
            : 'You are in planning mode. Describe what to plan; the agent will explore before implementing. Use /plan off to leave.',
        )
        return
      }
      if (parsed.name === 'routing' && outcome.kind === 'success') {
        const nextMode = await this.bridge.readRoutingMode()
        if (nextMode) this.state.routingMode = nextMode
      }
      if (parsed.name === 'skills' && outcome.kind === 'success') {
        this.state.skills = await this.bridge.readSkills()
      }
      if (parsed.name === 'memory' && outcome.kind === 'success') {
        this.state.memories = await this.bridge.readMemories()
      }
      this.appendCommandMessage(
        trimmed,
        outcome.kind ?? 'success',
        outcome.text ?? (outcome.kind === 'error' ? 'Command failed.' : 'Done.'),
      )
    } catch (error) {
      this.state.busy = false
      this.appendCommandMessage(
        trimmed,
        'error',
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  private async submitUserPrompt(raw: string): Promise<void> {
    const trimmed = raw.trim()
    if (!trimmed) return
    // Known AND unknown slash commands never enter the model prompt plane.
    if (trimmed.startsWith('/')) {
      await this.executeSlash(trimmed)
      return
    }
    this.state.notice = null
    this.state.screen = 'chat'
    this.state.sessionTitle = trimmed.slice(0, 40)
    this.state.messages.push({
      id: `user-${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: Date.now(),
    })
    this.state.busy = true
    this.state.workingLabel = 'Starting runtime…'
    this.state.chatScroll = 0
    this.scheduleRender()

    try {
      await this.bridge.submitPrompt(
        trimmed,
        this.state.mode,
        `${this.state.provider}/${this.state.model}`,
        this.state.reasoningEffort,
      )
    } catch (error) {
      this.state.busy = false
      this.state.messages.push({
        id: `err-${Date.now()}`,
        role: 'system',
        text: `Error: ${error instanceof Error ? error.message : String(error)}`,
        timestamp: Date.now(),
      })
      this.scheduleRender()
    }
  }

  private cycleMode(): void {
    const idx = MODE_ORDER.indexOf(this.state.mode)
    this.state.mode = MODE_ORDER[(idx + 1) % MODE_ORDER.length] ?? 'Build'
    this.state.notice = `Mode: ${this.state.mode}`
    this.scheduleRender()
  }

  private openConnectOverlay(): void {
    this.state.overlay = {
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
    }
    this.scheduleRender()
  }

  private handleConnectKey(event: TuiKeyEvent): void {
    const ov = this.state.overlay
    if (!ov || ov.kind !== 'connect') return
    if (ov.testing || ov.saving) {
      if (event.name === 'escape') {
        this.state.overlay = null
        this.scheduleRender()
      }
      return
    }

    const providerChoices = [
      ...FORGE_CLI_PROVIDERS.map(p => ({
        id: p.id,
        name: p.displayName,
        api: p.api,
        baseURL: p.defaultBaseURL,
        requiresApiKey: p.requiresApiKey,
        defaultModel: p.defaultModel,
        isCustom: false,
      })),
      {
        id: '',
        name: 'Custom OpenAI-Compatible Provider',
        api: 'openai-completions' as ProviderProtocol,
        baseURL: 'https://api.example.com/v1',
        requiresApiKey: true,
        defaultModel: '',
        isCustom: true,
      },
    ]

    if (ov.step === 'provider') {
      if (event.name === 'escape') {
        this.state.overlay = null
      } else if (event.name === 'up') {
        this.state.overlay = { ...ov, index: (ov.index - 1 + providerChoices.length) % providerChoices.length }
      } else if (event.name === 'down') {
        this.state.overlay = { ...ov, index: (ov.index + 1) % providerChoices.length }
      } else if (isSubmitKey(event)) {
        const pick = providerChoices[((ov.index % providerChoices.length) + providerChoices.length) % providerChoices.length]
        if (pick) {
          this.state.overlay = {
            ...ov,
            step: 'credentials',
            index: 0,
            providerId: pick.id,
            displayName: pick.name,
            protocol: pick.api,
            isCustom: pick.isCustom,
            baseURL: pick.baseURL,
            apiKey: '',
            requiresApiKey: pick.requiresApiKey,
            fieldIndex: pick.isCustom ? 0 : 1,
            testStatus: null,
            discoveredModels: [],
            modelQuery: '',
          }
        }
      }
      this.scheduleRender()
      return
    }

    if (ov.step === 'credentials') {
      const fieldCount = ov.isCustom ? 4 : 2
      const active = ((ov.fieldIndex % fieldCount) + fieldCount) % fieldCount
      const fieldKey: 'route' | 'protocol' | 'baseURL' | 'apiKey' = ov.isCustom
        ? (active === 0 ? 'route' : active === 1 ? 'protocol' : active === 2 ? 'baseURL' : 'apiKey')
        : (active === 0 ? 'baseURL' : 'apiKey')

      if (event.name === 'escape') {
        this.state.overlay = { ...ov, step: 'provider', testStatus: null, apiKey: '' }
        this.scheduleRender()
        return
      }
      if (event.name === 'up') {
        this.state.overlay = { ...ov, fieldIndex: (active - 1 + fieldCount) % fieldCount }
        this.scheduleRender()
        return
      }
      if (event.name === 'down' || event.name === 'tab') {
        this.state.overlay = { ...ov, fieldIndex: (active + 1) % fieldCount }
        this.scheduleRender()
        return
      }
      if (fieldKey === 'protocol' && (event.name === 'left' || event.name === 'right')) {
        const curIdx = Math.max(0, CONNECT_PROTOCOLS.indexOf(ov.protocol))
        const dir = event.name === 'right' ? 1 : -1
        const nextProto = CONNECT_PROTOCOLS[(curIdx + dir + CONNECT_PROTOCOLS.length) % CONNECT_PROTOCOLS.length] ?? 'openai-completions'
        this.state.overlay = { ...ov, protocol: nextProto, testStatus: null }
        this.scheduleRender()
        return
      }
      if (isSubmitKey(event)) {
        const routeId = ov.providerId.trim().toLowerCase()
        if (!routeId) {
          this.state.overlay = { ...ov, testStatus: { ok: false, text: 'Route ID is required (lowercase letters, digits, hyphens).' } }
          this.scheduleRender()
          return
        }
        if (!ov.baseURL.trim()) {
          this.state.overlay = { ...ov, testStatus: { ok: false, text: 'Base URL is required.' } }
          this.scheduleRender()
          return
        }
        this.state.overlay = { ...ov, testing: true, testStatus: null }
        this.scheduleRender()
        void this.bridge.testAndDiscoverProvider({
          providerId: routeId,
          baseURL: ov.baseURL.trim(),
          api: ov.protocol,
          apiKey: ov.apiKey,
        }).then((res) => {
          const cur = this.state.overlay
          if (!cur || cur.kind !== 'connect') return
          if (!res.ok) {
            this.state.overlay = {
              ...cur,
              testing: false,
              testStatus: { ok: false, text: `Connection failed: ${res.error ?? 'unknown error'}` },
            }
            this.scheduleRender()
            return
          }
          const preset = FORGE_CLI_PROVIDERS.find(p => p.id === routeId)
          const models = res.models.length > 0 ? res.models : (preset ? [preset.defaultModel] : [])
          if (models.length === 0) {
            this.state.overlay = {
              ...cur,
              testing: false,
              testStatus: { ok: true, text: 'Connected, but endpoint returned 0 models. Use "forge provider add --model <id>".' },
            }
            this.scheduleRender()
            return
          }
          this.state.overlay = {
            ...cur,
            step: 'models',
            testing: false,
            testStatus: { ok: true, text: `Verified (${String(res.models.length)} models)` },
            discoveredModels: models,
            modelQuery: '',
            index: 0,
          }
          this.scheduleRender()
        })
        return
      }
      if (event.name === 'backspace') {
        if (fieldKey === 'route') this.state.overlay = { ...ov, providerId: ov.providerId.slice(0, -1), testStatus: null }
        else if (fieldKey === 'baseURL') this.state.overlay = { ...ov, baseURL: ov.baseURL.slice(0, -1), testStatus: null }
        else if (fieldKey === 'apiKey') this.state.overlay = { ...ov, apiKey: ov.apiKey.slice(0, -1), testStatus: null }
        this.scheduleRender()
        return
      }
      if (isPrintableKey(event)) {
        if (fieldKey === 'route') this.state.overlay = { ...ov, providerId: ov.providerId + event.sequence.toLowerCase(), testStatus: null }
        else if (fieldKey === 'baseURL') this.state.overlay = { ...ov, baseURL: ov.baseURL + event.sequence, testStatus: null }
        else if (fieldKey === 'apiKey') this.state.overlay = { ...ov, apiKey: ov.apiKey + event.sequence, testStatus: null }
        this.scheduleRender()
      }
      return
    }

    // Step 3: Search & pick from all models accessible via that API
    const q = ov.modelQuery.toLowerCase()
    const matches = ov.discoveredModels.filter(m => !q || m.toLowerCase().includes(q))
    if (event.name === 'escape') {
      this.state.overlay = { ...ov, step: 'credentials' }
      this.scheduleRender()
      return
    }
    if (event.name === 'up' && matches.length > 0) {
      this.state.overlay = { ...ov, index: (ov.index - 1 + matches.length) % matches.length }
      this.scheduleRender()
      return
    }
    if (event.name === 'down' && matches.length > 0) {
      this.state.overlay = { ...ov, index: (ov.index + 1) % matches.length }
      this.scheduleRender()
      return
    }
    if (isSubmitKey(event) && matches.length > 0) {
      const selected = matches[((ov.index % matches.length) + matches.length) % matches.length]
      if (!selected) return
      const routeId = ov.providerId.trim().toLowerCase()
      this.state.overlay = { ...ov, saving: true }
      this.scheduleRender()
      void this.bridge.saveConnectedProvider({
        routeId,
        displayName: ov.isCustom ? routeId : ov.displayName,
        api: ov.protocol,
        baseURL: ov.baseURL.trim(),
        apiKey: ov.apiKey,
        models: ov.discoveredModels,
        defaultModel: selected,
      }).then((saved) => {
        if (!saved.ok) {
          this.state.overlay = {
            ...ov,
            step: 'credentials',
            saving: false,
            testStatus: { ok: false, text: `Save failed: ${saved.error ?? 'unknown error'}` },
          }
          this.scheduleRender()
          return
        }
        this.state.provider = saved.provider ?? routeId
        this.state.model = saved.model ?? selected
        if (saved.models) this.state.models = saved.models
        this.state.overlay = null
        this.state.notice = `Connected ${routeId} · active model: ${selected} (${String(ov.discoveredModels.length)} models saved).`
        this.scheduleRender()
      })
      return
    }
    if (event.name === 'backspace') {
      this.state.overlay = { ...ov, modelQuery: ov.modelQuery.slice(0, -1), index: 0 }
      this.scheduleRender()
    } else if (isPrintableKey(event)) {
      this.state.overlay = { ...ov, modelQuery: ov.modelQuery + event.sequence, index: 0 }
      this.scheduleRender()
    }
  }

  private handleOverlayKey(event: TuiKeyEvent): void {
    const overlay = this.state.overlay
    if (!overlay) return

    if (overlay.kind === 'connect') {
      this.handleConnectKey(event)
      return
    }

    if (overlay.kind === 'models' && event.ctrl && event.name === 't') {
      this.openConnectOverlay()
      return
    }

    if (event.name === 'escape') {
      if (overlay.kind === 'diffs' && overlay.file !== null) {
        this.state.overlay = { kind: 'diffs', index: overlay.index, file: null, diffText: '' }
      } else {
        this.state.overlay = null
      }
      this.scheduleRender()
      return
    }

    if (overlay.kind === 'message-agent') {
      if (isSubmitKey(event)) {
        const { targetId, text } = overlay
        this.state.overlay = null
        void this.bridge.sendAgentMessage(targetId, text).then((res) => {
          this.state.notice = res.ok ? 'Message sent.' : `Send failed: ${res.error ?? 'error'}`
          this.scheduleRender()
        })
        return
      }
      if (event.name === 'backspace') {
        this.state.overlay = { ...overlay, text: overlay.text.slice(0, -1) }
      } else if (isPrintableKey(event)) {
        this.state.overlay = { ...overlay, text: overlay.text + event.sequence }
      }
      this.scheduleRender()
      return
    }

    if (overlay.kind === 'agent-detail') {
      if (event.name === 'm') {
        const agent = this.state.swarmAgents.find(a => a.id === overlay.agentId)
        if (agent && agent.continuable) {
          this.state.overlay = { kind: 'message-agent', targetId: agent.id, targetName: agent.name, text: '' }
        } else {
          this.state.notice = 'This agent does not support follow-up messages.'
        }
        this.scheduleRender()
      }
      return
    }

    if (event.name === 'up') {
      if ('index' in overlay) {
        this.state.overlay = { ...overlay, index: Math.max(0, overlay.index - 1) }
        this.scheduleRender()
      }
      return
    }
    if (event.name === 'down') {
      if ('index' in overlay) {
        this.state.overlay = { ...overlay, index: overlay.index + 1 }
        this.scheduleRender()
      }
      return
    }

    if (isSubmitKey(event)) {
      if (overlay.kind === 'palette') {
        const matches = filterSlashCommands(this.state.commands, overlay.query)
        const pick = matches[overlay.index % Math.max(1, matches.length)]
        this.state.overlay = null
        if (pick) void this.executeSlash(pick.name)
      } else if (overlay.kind === 'models') {
        const q = overlay.query.toLowerCase()
        const matches = this.state.models.filter(m => !q || m.label.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q))
        if (matches.length === 0) {
          this.openConnectOverlay()
          return
        }
        const pick = matches[overlay.index % Math.max(1, matches.length)]
        if (pick) {
          this.state.provider = pick.provider
          this.state.model = pick.id
          this.state.notice = `Switched model to ${pick.provider}/${pick.id}`
        }
        this.state.overlay = null
      } else if (overlay.kind === 'effort') {
        const idx = ((overlay.index % EFFORT_LEVELS.length) + EFFORT_LEVELS.length) % EFFORT_LEVELS.length
        const pick = EFFORT_LEVELS[idx] ?? 'high'
        this.state.reasoningEffort = pick
        this.state.notice = `Thinking capacity set to ${pick}.`
        this.state.overlay = null
      } else if (overlay.kind === 'routing') {
        const idx = ((overlay.index % ROUTING_MODES.length) + ROUTING_MODES.length) % ROUTING_MODES.length
        const pick = ROUTING_MODES[idx] ?? 'manual'
        this.state.overlay = null
        void this.executeSlash(`/routing ${pick}`)
        return
      } else if (overlay.kind === 'settings') {
        const idx = ((overlay.index % 4) + 4) % 4
        if (idx === 0) this.cycleMode()
        else if (idx === 1) {
          const curIdx = Math.max(0, EFFORT_LEVELS.indexOf(this.state.reasoningEffort ?? 'high'))
          this.state.overlay = { kind: 'effort', index: curIdx }
        } else if (idx === 2) {
          this.state.overlay = { kind: 'models', query: '', index: 0 }
        } else {
          this.state.overlay = null
          void this.executeSlash('/team')
        }
      } else if (overlay.kind === 'diffs' && overlay.file === null) {
        const pick = this.state.diffFiles[overlay.index % Math.max(1, this.state.diffFiles.length)]
        if (pick) {
          void this.bridge.readFileDiff(pick.path).then((diffText) => {
            this.state.overlay = { kind: 'diffs', index: overlay.index, file: pick.path, diffText }
            this.scheduleRender()
          })
          return
        }
      }
      this.scheduleRender()
      return
    }

    if ('query' in overlay) {
      if (event.name === 'backspace') {
        this.state.overlay = { ...overlay, query: overlay.query.slice(0, -1), index: 0 }
        this.scheduleRender()
      } else if (isPrintableKey(event)) {
        this.state.overlay = { ...overlay, query: overlay.query + event.sequence, index: 0 }
        this.scheduleRender()
      }
    }
  }

  private handleSwarmKey(event: TuiKeyEvent): void {
    if (event.name === 'escape') {
      this.state.screen = this.state.messages.length > 0 ? 'chat' : 'home'
      this.scheduleRender()
      return
    }
    if (event.name === 'tab') {
      const order: readonly ('roster' | 'feed' | 'tasks')[] = ['roster', 'feed', 'tasks']
      const idx = order.indexOf(this.state.swarmPane)
      this.state.swarmPane = order[(idx + 1) % order.length] ?? 'roster'
      this.state.swarmSelectedIndex = 0
      this.scheduleRender()
      return
    }
    if (event.name === 'f') {
      this.state.swarmFollow = !this.state.swarmFollow
      this.scheduleRender()
      return
    }
    if (event.name === 't') {
      void this.executeSlash('/team')
      return
    }
    if (event.name === 'up' || event.name === 'left') {
      this.state.swarmSelectedIndex = Math.max(0, this.state.swarmSelectedIndex - 1)
      this.scheduleRender()
      return
    }
    if (event.name === 'down' || event.name === 'right') {
      this.state.swarmSelectedIndex += 1
      this.scheduleRender()
      return
    }
    if (isSubmitKey(event)) {
      const agent = this.state.swarmAgents[this.state.swarmSelectedIndex % Math.max(1, this.state.swarmAgents.length)]
      if (agent) {
        this.state.overlay = { kind: 'agent-detail', agentId: agent.id }
        this.scheduleRender()
      }
      return
    }
    if (event.name === 'm') {
      const agent = this.state.swarmAgents[this.state.swarmSelectedIndex % Math.max(1, this.state.swarmAgents.length)]
      if (agent && agent.continuable) {
        this.state.overlay = { kind: 'message-agent', targetId: agent.id, targetName: agent.name, text: '' }
      } else {
        this.state.notice = 'Selected agent does not support follow-up messages.'
      }
      this.scheduleRender()
    }
  }

  private handlePlanReviewKey(event: TuiKeyEvent): void {
    const review = this.state.planReview
    if (!review) return

    if (review.typingFeedback) {
      if (event.name === 'escape') {
        // Never discard pending review on Escape; return focus to [A]/[K] actions.
        this.state.planReview = { ...review, typingFeedback: false }
      } else if (isSubmitKey(event)) {
        const trimmedFeedback = review.feedback.trim()
        const { resolve } = review
        this.state.planReview = null
        this.state.busy = true
        this.state.workingLabel = 'Revising plan…'
        this.appendCommandMessage('plan review', 'success', trimmedFeedback
          ? `Keeping planning mode with feedback: ${trimmedFeedback}`
          : 'Keeping planning mode — revising plan.')
        resolve({ approved: false, ...(trimmedFeedback ? { feedback: trimmedFeedback } : {}) })
      } else if (event.name === 'backspace') {
        this.state.planReview = { ...review, feedback: review.feedback.slice(0, -1) }
      } else if (isPrintableKey(event)) {
        this.state.planReview = { ...review, feedback: review.feedback + event.sequence }
      }
      this.scheduleRender()
      return
    }

    if (event.name === 'escape') {
      // Escape returns focus safely to the composer WITHOUT approving or discarding the review.
      this.state.planReview = { ...review, focused: false }
      this.scheduleRender()
      return
    }
    if (event.name === 'up') {
      this.state.planReview = { ...review, scrollOffset: Math.max(0, review.scrollOffset - 1) }
      this.scheduleRender()
      return
    }
    if (event.name === 'down') {
      this.state.planReview = { ...review, scrollOffset: review.scrollOffset + 1 }
      this.scheduleRender()
      return
    }
    if (event.name === 'pageup') {
      this.state.planReview = { ...review, scrollOffset: Math.max(0, review.scrollOffset - 6) }
      this.scheduleRender()
      return
    }
    if (event.name === 'pagedown') {
      this.state.planReview = { ...review, scrollOffset: review.scrollOffset + 6 }
      this.scheduleRender()
      return
    }
    if (event.name === 'left') {
      this.state.planReview = { ...review, selectedIndex: 0 }
      this.scheduleRender()
      return
    }
    if (event.name === 'right') {
      this.state.planReview = { ...review, selectedIndex: 1 }
      this.scheduleRender()
      return
    }
    if (event.sequence.toLowerCase() === 'a') {
      const { resolve } = review
      this.state.planReview = null
      this.state.mode = 'Build'
      this.state.busy = true
      this.state.workingLabel = 'Implementing approved plan…'
      this.appendCommandMessage('plan review', 'success', 'Plan approved — continuing implementation in this session.')
      resolve({ approved: true })
      return
    }
    if (event.sequence.toLowerCase() === 'k') {
      this.state.planReview = { ...review, selectedIndex: 1, typingFeedback: true }
      this.scheduleRender()
      return
    }
    if (isSubmitKey(event)) {
      if (review.selectedIndex === 0) {
        const { resolve } = review
        this.state.planReview = null
        this.state.mode = 'Build'
        this.state.busy = true
        this.state.workingLabel = 'Implementing approved plan…'
        this.appendCommandMessage('plan review', 'success', 'Plan approved — continuing implementation in this session.')
        resolve({ approved: true })
      } else {
        this.state.planReview = { ...review, typingFeedback: true }
        this.scheduleRender()
      }
    }
  }

  private handleKey(event: TuiKeyEvent): void {
    // Global Ctrl+C: cancel running work first; double-tap exits cleanly
    if (event.ctrl && event.name === 'c') {
      if (this.state.busy) {
        this.bridge.cancelActive()
        this.state.busy = false
        this.state.notice = 'Cancelled.'
        this.scheduleRender()
        return
      }
      const now = Date.now()
      if (now - this.lastCtrlC < 1500) {
        this.quit(0)
        return
      }
      this.lastCtrlC = now
      this.state.notice = 'Press Ctrl+C again (or /exit) to quit.'
      this.scheduleRender()
      return
    }
    if (event.ctrl && event.name === 'd' && this.composer.value.length === 0 && !this.state.overlay) {
      this.quit(0)
      return
    }
    if (event.ctrl && event.name === 'l') {
      this.draw()
      return
    }
    if (event.ctrl && event.name === 'p') {
      this.state.overlay = { kind: 'palette', query: '', index: 0 }
      this.scheduleRender()
      return
    }
    if (event.ctrl && event.name === 'm') {
      if (this.state.models.length === 0) {
        this.openConnectOverlay()
      } else {
        this.state.overlay = { kind: 'models', query: '', index: 0 }
        this.scheduleRender()
      }
      return
    }
    if (event.ctrl && event.name === 'e') {
      const curIdx = Math.max(0, EFFORT_LEVELS.indexOf(this.state.reasoningEffort ?? 'high'))
      this.state.overlay = { kind: 'effort', index: curIdx }
      this.scheduleRender()
      return
    }
    if (event.ctrl && event.name === 'o') {
      this.state.overlay = { kind: 'sessions', query: '', index: 0 }
      this.scheduleRender()
      return
    }
    if (event.ctrl && event.name === 'n') {
      this.state.messages = []
      this.state.sessionTitle = this.state.workspaceName
      this.state.screen = 'home'
      this.state.overlay = null
      this.composer.clear()
      this.scheduleRender()
      return
    }

    // Inline permission approval intercepts keys while pending
    if (this.state.approval) {
      const app = this.state.approval
      if (event.name === 'left') {
        this.state.approval = { ...app, selectedIndex: Math.max(0, app.selectedIndex - 1) }
      } else if (event.name === 'right') {
        this.state.approval = { ...app, selectedIndex: Math.min(2, app.selectedIndex + 1) }
      } else if (isSubmitKey(event)) {
        const decision = app.selectedIndex === 0 ? 'allow-once' : app.selectedIndex === 1 ? 'allow-session' : 'deny'
        this.state.approval = null
        app.resolve(decision)
      } else if (event.name === 'escape') {
        this.state.approval = null
        app.resolve('deny')
      }
      this.scheduleRender()
      return
    }

    if (this.state.overlay) {
      this.handleOverlayKey(event)
      return
    }

    if (this.state.screen === 'swarm') {
      this.handleSwarmKey(event)
      return
    }

    if (this.state.planReview?.focused) {
      this.handlePlanReviewKey(event)
      return
    }

    // Tab brings focus back to a pending inline plan review when unfocused.
    if (event.name === 'tab' && !event.shift && this.state.planReview && !this.state.planReview.focused && this.composer.value.length === 0) {
      this.state.planReview = { ...this.state.planReview, focused: true }
      this.scheduleRender()
      return
    }

    // Home & Chat composer interactions
    if (event.shift && event.name === 'tab') {
      this.cycleMode()
      return
    }
    const slashMatches = this.matchingSlashCommands()
    if (event.name === 'escape' && slashMatches.length > 0) {
      // Close the slash menu without losing the composer draft.
      this.state.slashMenuDismissed = true
      this.scheduleRender()
      return
    }
    if (event.name === 'escape') {
      if (this.state.screen === 'chat') {
        this.state.screen = 'home'
        this.scheduleRender()
      }
      return
    }

    if (slashMatches.length > 0) {
      if (event.name === 'up') {
        this.state.slashQueryIndex = (this.state.slashQueryIndex - 1 + slashMatches.length) % slashMatches.length
        this.scheduleRender()
        return
      }
      if (event.name === 'down') {
        this.state.slashQueryIndex = (this.state.slashQueryIndex + 1) % slashMatches.length
        this.scheduleRender()
        return
      }
      if (event.name === 'tab') {
        const pick = slashMatches[this.state.slashQueryIndex % slashMatches.length]
        if (pick) {
          this.composer.setValue(`${pick.name} `)
          this.state.slashMenuDismissed = false
        }
        this.scheduleRender()
        return
      }
      if (isSubmitKey(event)) {
        const pick = slashMatches[this.state.slashQueryIndex % slashMatches.length]
        if (pick && pick.hint?.startsWith('<')) {
          this.composer.setValue(`${pick.name} `)
          this.state.slashMenuDismissed = true
          this.state.slashQueryIndex = 0
          this.scheduleRender()
          return
        }
        this.composer.clear()
        this.state.slashMenuDismissed = false
        this.state.slashQueryIndex = 0
        if (pick) void this.executeSlash(pick.name)
        return
      }
    }

    if (isNewlineKey(event)) {
      this.composer.insertNewline()
      this.scheduleRender()
      return
    }
    if (isSubmitKey(event)) {
      const prompt = this.composer.commit()
      if (prompt) void this.submitUserPrompt(prompt)
      return
    }
    if (event.name === 'backspace') {
      this.composer.backspace()
      this.state.slashQueryIndex = 0
      this.state.slashMenuDismissed = false
      this.scheduleRender()
      return
    }
    if (event.name === 'delete') {
      this.composer.deleteForward()
      this.scheduleRender()
      return
    }
    if (event.name === 'left') {
      this.composer.moveLeft()
      this.scheduleRender()
      return
    }
    if (event.name === 'right') {
      this.composer.moveRight()
      this.scheduleRender()
      return
    }
    if (event.name === 'home') {
      this.composer.moveHome()
      this.scheduleRender()
      return
    }
    if (event.name === 'end') {
      this.composer.moveEnd()
      this.scheduleRender()
      return
    }
    if (event.name === 'up') {
      this.composer.moveUp()
      this.scheduleRender()
      return
    }
    if (event.name === 'down') {
      this.composer.moveDown()
      this.scheduleRender()
      return
    }
    if (event.name === 'pageup' && this.state.screen === 'chat') {
      this.state.chatScroll += 8
      this.scheduleRender()
      return
    }
    if (event.name === 'pagedown' && this.state.screen === 'chat') {
      this.state.chatScroll = Math.max(0, this.state.chatScroll - 8)
      this.scheduleRender()
      return
    }
    if (isPrintableKey(event)) {
      this.composer.insert(event.sequence)
      this.state.slashQueryIndex = 0
      this.state.slashMenuDismissed = false
      this.scheduleRender()
    }
  }

  private quit(code: number): void {
    this.cleanupTerminal()
    if (this.exitResolve) {
      const done = this.exitResolve
      this.exitResolve = null
      done(code)
    }
  }

  private cleanupTerminal(): void {
    if (this.cleanedUp) return
    this.cleanedUp = true
    if (this.onKeypressRef) this.stdin.off('keypress', this.onKeypressRef)
    if (this.onResizeRef) this.stdout.off('resize', this.onResizeRef)
    try {
      if (this.stdin.isTTY) this.stdin.setRawMode(false)
    } catch {}
    this.stdin.pause()
    // Disable bracketed paste, show cursor, leave alternate screen buffer.
    this.stdout.write('\x1b[?2004l\x1b[?25h\x1b[?1049l')
  }

  async run(): Promise<number> {
    if (!this.stdin.isTTY || !this.stdout.isTTY) {
      return 0
    }

    readline.emitKeypressEvents(this.stdin)
    this.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?2004h')
    this.stdin.setRawMode(true)
    this.stdin.resume()

    const onKeypress = (str: string | undefined, key: NodeKeypress | undefined): void => {
      this.handleKey(normalizeKeypress(str, key))
    }
    const onResize = (): void => { this.scheduleRender() }
    this.onKeypressRef = onKeypress
    this.onResizeRef = onResize
    this.stdin.on('keypress', onKeypress)
    this.stdout.on('resize', onResize)

    const onSignal = (): void => { this.quit(0) }
    process.once('SIGTERM', onSignal)
    process.once('SIGINT', onSignal)

    this.draw()

    // Non-blocking fast snapshot of real local state (providers, git branch, skills, memory, diffs)
    void this.bridge.loadInitialSnapshot().then((snap) => {
      if (this.cleanedUp) return
      this.state.branch = snap.branch
      this.state.provider = snap.provider
      this.state.model = snap.model
      this.state.models = snap.models
      this.state.skills = snap.skills
      this.state.memories = snap.memories
      this.state.diffFiles = snap.diffFiles
      this.state.runtimeStatus = 'ready'
      this.state.runtimeMessage = 'Ready'
      this.scheduleRender()
    }).catch(() => {
      this.state.runtimeStatus = 'error'
      this.scheduleRender()
    })

    try {
      return await new Promise<number>((resolveExit) => {
        this.exitResolve = resolveExit
      })
    } finally {
      process.off('SIGTERM', onSignal)
      process.off('SIGINT', onSignal)
      this.cleanupTerminal()
      await this.bridge.dispose()
    }
  }
}

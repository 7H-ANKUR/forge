/**
 * Strict state types for the FORGE full-screen Terminal UI and Live Swarm Monitor.
 * All runtime status fields represent real backend data; nothing is fabricated.
 */

export type TuiScreen = 'home' | 'chat' | 'swarm'

export type EffortLevel = 'low' | 'medium' | 'high' | 'max'

export type TuiCommandSource = 'registry' | 'native'

export type TuiCommandCategory =
  | 'SESSION'
  | 'AGENT'
  | 'PROJECT'
  | 'MODELS & TOOLS'
  | 'SKILLS'
  | 'SYSTEM'

export type TuiOverlay =
  | null
  | { readonly kind: 'palette'; readonly query: string; readonly index: number }
  | { readonly kind: 'models'; readonly query: string; readonly index: number }
  | { readonly kind: 'effort'; readonly index: number }
  | { readonly kind: 'sessions'; readonly query: string; readonly index: number }
  | { readonly kind: 'diffs'; readonly index: number; readonly file: string | null; readonly diffText: string }
  | { readonly kind: 'skills'; readonly query: string; readonly index: number }
  | { readonly kind: 'memory'; readonly query: string; readonly index: number }
  | { readonly kind: 'status' }
  | { readonly kind: 'stats' }
  | { readonly kind: 'debug' }
  | { readonly kind: 'settings'; readonly index: number }
  | { readonly kind: 'routing'; readonly index: number }
  | {
    readonly kind: 'connect'
    readonly step: 'provider' | 'credentials' | 'models'
    readonly index: number
    readonly providerId: string
    readonly displayName: string
    readonly protocol: 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai'
    readonly isCustom: boolean
    readonly baseURL: string
    readonly apiKey: string
    readonly requiresApiKey: boolean
    readonly fieldIndex: number
    readonly testing: boolean
    readonly testStatus: { readonly ok: boolean; readonly text: string } | null
    readonly discoveredModels: readonly string[]
    readonly modelQuery: string
    readonly saving: boolean
  }
  | { readonly kind: 'help'; readonly target?: string }
  | { readonly kind: 'agent-detail'; readonly agentId: string }
  | { readonly kind: 'message-agent'; readonly targetId: string; readonly targetName: string; readonly text: string }

export interface TuiPlanReview {
  readonly plan: string
  readonly approveLabel: string
  readonly rejectLabel: string
  readonly selectedIndex: number
  readonly scrollOffset: number
  readonly feedback: string
  readonly typingFeedback: boolean
  readonly focused: boolean
  readonly resolve: (decision: { approved: boolean; feedback?: string }) => void
}

export type ExecutionMode = 'Build' | 'Plan' | 'Read Only'

export interface TuiModelEntry {
  readonly id: string
  readonly provider: string
  readonly label: string
  readonly local: boolean
  readonly connected: boolean
  readonly reasoningSupported: boolean
  readonly contextWindow?: number
}

export interface TuiToolCall {
  readonly id: string
  readonly name: string
  readonly target: string
  readonly status: 'running' | 'completed' | 'failed' | 'waiting_approval' | 'cancelled'
  readonly startedAt: number
  readonly durationMs?: number
  readonly summary: string
  readonly inputPreview?: string
  readonly outputPreview?: string
  readonly error?: string
  readonly expanded: boolean
}

export interface TuiChatMessage {
  readonly id: string
  readonly role: 'user' | 'assistant' | 'system' | 'command'
  readonly text: string
  readonly timestamp: number
  readonly streaming?: boolean
  readonly modelLabel?: string
  readonly commandName?: string
  readonly commandKind?: 'success' | 'error'
  readonly tools?: readonly TuiToolCall[]
}

export interface TuiApprovalRequest {
  readonly id: string
  readonly toolName: string
  readonly target: string
  readonly reason: string
  readonly risk: 'low' | 'medium' | 'high'
  readonly selectedIndex: number
  readonly resolve: (decision: 'allow-once' | 'allow-session' | 'deny') => void
}

export interface TuiSessionItem {
  readonly id: string
  readonly title: string
  readonly updatedAt: number
  readonly cwd?: string
  readonly messageCount?: number
}

export type SwarmAgentState =
  | 'starting'
  | 'running'
  | 'waiting'
  | 'needs_approval'
  | 'completed'
  | 'failed'
  | 'inactive'
  | 'stopping'
  | 'unavailable'

export interface SwarmAgentEntry {
  readonly id: string
  readonly name: string
  readonly role: string
  readonly parentId: string | null
  readonly provider: string
  readonly model: string
  readonly backend: string
  readonly local: boolean
  readonly continuable: boolean
  readonly state: SwarmAgentState
  readonly currentTask: string
  readonly lastActivity: string
  readonly lastActivityAt: number
  readonly durationMs?: number
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly stopReason?: string
  readonly finalOutput?: string
  readonly paletteIndex: number
}

export interface SwarmActivityEntry {
  readonly id: string
  readonly seq: number
  readonly timestamp: number
  readonly agentId: string
  readonly agentName: string
  readonly kind: 'lifecycle' | 'tool' | 'message' | 'task' | 'error'
  readonly summary: string
  readonly detail: string
  readonly toolName?: string
  readonly target?: string
  readonly recipientName?: string
  readonly durationMs?: number
}

export interface SwarmTaskEntry {
  readonly id: string
  readonly revision: number
  readonly subject: string
  readonly description: string
  readonly status: 'pending' | 'in_progress' | 'completed' | 'deleted'
  readonly ownerId?: string
  readonly ownerName?: string
  readonly blockedBy: readonly string[]
  readonly writeScopes: readonly string[]
  readonly ready: boolean
  readonly writeScopeWarnings: readonly string[]
}

export interface TuiSlashCommand {
  readonly name: string
  readonly usage: string
  readonly description: string
  readonly rawName?: string
  readonly category?: TuiCommandCategory
  readonly source?: TuiCommandSource
  readonly aliases?: readonly string[]
  readonly hint?: string
  readonly definitionId?: string
  readonly acceptsAttachments?: boolean
  readonly available?: boolean
  readonly unavailableReason?: string
}

export interface TuiUsageSummary {
  readonly dailyInr: number
  readonly totalRequests: number
  readonly localRequests: number
  readonly budgetLevel: string
}

export interface TuiDiffFileSummary {
  readonly path: string
  readonly status: string
  readonly added: number
  readonly deleted: number
}

export interface TuiSkillEntry {
  readonly name: string
  readonly description: string
  readonly source: string
  readonly enabled: boolean
  readonly trust: string
}

export interface TuiMemoryEntry {
  readonly id: string
  readonly type: string
  readonly title: string
  readonly validity: string
  readonly content: string
}

export interface TuiState {
  screen: TuiScreen
  overlay: TuiOverlay
  version: string
  workspaceRoot: string
  workspaceName: string
  branch: string | null
  runtimeStatus: 'connecting' | 'ready' | 'offline' | 'error'
  runtimeMessage: string
  updateNotice: string | null

  // Model & execution settings
  mode: ExecutionMode
  provider: string
  model: string
  reasoningEffort: EffortLevel | null
  models: TuiModelEntry[]

  // Session & conversation
  sessionId: string | null
  sessionTitle: string
  sessions: TuiSessionItem[]
  messages: TuiChatMessage[]
  busy: boolean
  workingLabel: string
  chatScroll: number
  expandedToolId: string | null
  detailsExpanded: boolean
  approval: TuiApprovalRequest | null
  planReview: TuiPlanReview | null
  routingMode: 'manual' | 'auto' | 'budget' | 'performance' | 'local_first' | null
  notice: string | null

  // Command catalog (populated live from ctx.commands + verified TUI-native actions)
  commands: TuiSlashCommand[]
  registryCommandsLive: boolean
  slashMenuDismissed: boolean

  // Context indicators (only populated from real runtime data)
  inputTokens: number | null
  outputTokens: number | null
  contextUsedPercent: number | null
  activeSkills: string[]
  usageSummary: TuiUsageSummary | null

  // Subagents & Swarm Monitor (populated strictly from real runtime events & projections)
  swarmFollow: boolean
  swarmPane: 'roster' | 'feed' | 'tasks'
  swarmSelectedIndex: number
  swarmAgents: SwarmAgentEntry[]
  swarmActivity: SwarmActivityEntry[]
  teamAvailable: boolean
  teamEnabled: boolean
  interruptEnabled: boolean
  swarmTasks: SwarmTaskEntry[]
  swarmError: string | null

  // Inspector caches
  diffFiles: TuiDiffFileSummary[]
  skills: TuiSkillEntry[]
  memories: TuiMemoryEntry[]
  slashQueryIndex: number
}

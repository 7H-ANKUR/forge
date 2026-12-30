/**
 * Shared command catalog, parser, live merger, `/swarm` subcommand grammar, and help formatter
 * for the FORGE interactive Terminal UI.
 *
 * Strictly zero fake commands: every entry maps to either a real `ctx.commands` registration
 * in the running FORGE runtime or an implemented TUI-native interaction.
 */

import type { TuiCommandCategory, TuiSlashCommand } from './types.ts'

/** Minimal handler-free view returned by `ctx.commands.list(agent)`. */
export interface LiveCommandDescriptor {
  readonly definitionId?: string
  readonly name: string
  readonly description: string
  readonly input?: {
    readonly hint: string
    readonly attachments?: boolean
  }
}

export interface ParsedSlashInput {
  readonly name: string
  readonly rawInput: string
  readonly trimmedArg: string
}

export type SwarmCommandAction =
  | { readonly kind: 'open' }
  | { readonly kind: 'status' }
  | { readonly kind: 'agents' }
  | { readonly kind: 'tasks' }
  | { readonly kind: 'messages' }
  | { readonly kind: 'open-agent'; readonly target: string }
  | { readonly kind: 'message'; readonly target: string; readonly text: string }
  | { readonly kind: 'stop'; readonly target: string }
  | { readonly kind: 'enable' }
  | { readonly kind: 'disable' }
  | { readonly kind: 'error'; readonly message: string }

/** Exact command grammar matching `@deepseek-ai/dsh-commands`'s `parseCommand`. */
const SLASH_COMMAND_RE = /^\/([a-z][a-z0-9_-]*)(?=$|[\t\n\r ])/u

export const COMMAND_CATEGORY_ORDER: readonly TuiCommandCategory[] = [
  'SESSION',
  'AGENT',
  'PROJECT',
  'MODELS & TOOLS',
  'SYSTEM',
  'SKILLS',
]

/** Verified TUI-native commands (no fake undo/redo/pair/web stubs). */
export const TUI_NATIVE_COMMANDS: readonly TuiSlashCommand[] = [
  {
    name: '/new',
    rawName: 'new',
    usage: '/new',
    description: 'Start a new session',
    category: 'SESSION',
    source: 'native',
    aliases: [],
  },
  {
    name: '/sessions',
    rawName: 'sessions',
    usage: '/sessions',
    description: 'Open session picker',
    category: 'SESSION',
    source: 'native',
    aliases: ['/open'],
  },
  {
    name: '/details',
    rawName: 'details',
    usage: '/details',
    description: 'Toggle expanded tool output previews in Chat',
    category: 'SESSION',
    source: 'native',
    aliases: [],
  },
  {
    name: '/clear',
    rawName: 'clear',
    usage: '/clear',
    description: 'Clear visible session messages',
    category: 'SESSION',
    source: 'native',
    aliases: [],
  },
  {
    name: '/swarm',
    rawName: 'swarm',
    usage: '/swarm [status|agents|tasks|messages|open <agent>|message <agent> <text>|stop <agent>|enable|disable]',
    description: 'Open live Subagents & Swarm Monitor or run subcommand',
    category: 'AGENT',
    source: 'native',
    aliases: ['/agents'],
    hint: '[status|agents|tasks|messages|open|message|stop|enable|disable]',
  },
  {
    name: '/team',
    rawName: 'team',
    usage: '/team [on|off]',
    description: 'Toggle Agent Teams shared task board',
    category: 'AGENT',
    source: 'native',
    aliases: [],
    hint: '[on|off]',
  },
  {
    name: '/thinking',
    rawName: 'thinking',
    usage: '/thinking [low|medium|high|max]',
    description: 'Switch thinking capacity (low/medium/high/max)',
    category: 'AGENT',
    source: 'native',
    aliases: ['/effort', '/variants'],
    hint: '[low|medium|high|max]',
  },
  {
    name: '/diff',
    rawName: 'diff',
    usage: '/diff',
    description: 'Open git diff viewer for changed files',
    category: 'PROJECT',
    source: 'native',
    aliases: [],
  },
  {
    name: '/cd',
    rawName: 'cd',
    usage: '/cd <path>',
    description: 'Change working directory',
    category: 'PROJECT',
    source: 'native',
    aliases: [],
    hint: '<path>',
  },
  {
    name: '/connect',
    rawName: 'connect',
    usage: '/connect',
    description: 'View or switch connected AI providers',
    category: 'MODELS & TOOLS',
    source: 'native',
    aliases: [],
  },
  {
    name: '/usage',
    rawName: 'usage',
    usage: '/usage',
    description: 'View Model Hub usage & workspace statistics',
    category: 'MODELS & TOOLS',
    source: 'native',
    aliases: ['/stats'],
  },
  {
    name: '/status',
    rawName: 'status',
    usage: '/status',
    description: 'View live FORGE runtime & workspace status',
    category: 'SYSTEM',
    source: 'native',
    aliases: [],
  },
  {
    name: '/debug',
    rawName: 'debug',
    usage: '/debug',
    description: 'View debug & runtime info',
    category: 'SYSTEM',
    source: 'native',
    aliases: [],
  },
  {
    name: '/settings',
    rawName: 'settings',
    usage: '/settings',
    description: 'Open settings (mode, thinking, model, team)',
    category: 'SYSTEM',
    source: 'native',
    aliases: [],
  },
  {
    name: '/update',
    rawName: 'update',
    usage: '/update',
    description: 'Check GitHub Releases for FORGE updates',
    category: 'SYSTEM',
    source: 'native',
    aliases: [],
  },
  {
    name: '/home',
    rawName: 'home',
    usage: '/home',
    description: 'Return to FORGE home screen',
    category: 'SYSTEM',
    source: 'native',
    aliases: [],
  },
  {
    name: '/help',
    rawName: 'help',
    usage: '/help [command]',
    description: 'Show available commands and keyboard shortcuts',
    category: 'SYSTEM',
    source: 'native',
    aliases: [],
    hint: '[command]',
  },
  {
    name: '/quit',
    rawName: 'quit',
    usage: '/quit',
    description: 'Exit FORGE CLI',
    category: 'SYSTEM',
    source: 'native',
    aliases: ['/exit', '/q'],
  },
]

/**
 * Fallback descriptors for real registry commands mounted by the FORGE base runtime.
 * Replaced automatically by live `ctx.commands.list(agent)` descriptors as soon as the runtime boots.
 */
export const BASE_REGISTRY_FALLBACKS: readonly LiveCommandDescriptor[] = [
  {
    definitionId: '@deepseek-ai/dsh-command-compact',
    name: 'compact',
    description: 'Compact older conversation history',
  },
  {
    definitionId: '@deepseek-ai/dsh-session-log-export',
    name: 'export',
    description: 'Download this Session log as a ZIP archive',
  },
  {
    definitionId: '@deepseek-ai/dsh-command-feedback',
    name: 'feedback',
    description: 'Record feedback about this session',
    input: { hint: '<text>' },
  },
  {
    definitionId: '@deepseek-ai/dsh-command-goal',
    name: 'goal',
    description: 'Set or view the goal for a long-running task',
    input: { hint: '[<objective>|clear|edit <objective>|pause|resume]', attachments: true },
  },
  {
    definitionId: '@deepseek-ai/dsh-forge-memory/graph',
    name: 'graph',
    description: 'Build or update the codebase knowledge graph for AI context.',
    input: { hint: '[build|rebuild]', attachments: false },
  },
  {
    definitionId: '@deepseek-ai/dsh-forge-mcp-hub/mcp',
    name: 'mcp',
    description: 'Manage FORGE MCP Hub integrations (/mcp list|status|tools|connect|disconnect).',
    input: { hint: '[list|status|tools|connect <name>|disconnect <name>]', attachments: false },
  },
  {
    definitionId: '@deepseek-ai/dsh-forge-memory/memory',
    name: 'memory',
    description: 'Save, search, inspect, or verify persistent project memory.',
    input: { hint: '[list|search|save|forget|check]', attachments: false },
  },
  {
    definitionId: 'forge-model-hub/models',
    name: 'models',
    description: 'Show FORGE Model Hub overview, routing mode, and INR usage summary.',
    input: { hint: '[status]', attachments: false },
  },
  {
    definitionId: '@deepseek-ai/dsh-permission-presets',
    name: 'permission',
    description: 'Switch the permission preset (sandbox mode + approval policy)',
    input: { hint: '<preset>' },
  },
  {
    definitionId: '@deepseek-ai/dsh-plan-mode',
    name: 'plan',
    description: 'Enter or leave plan mode',
    input: { hint: '[off|message]', attachments: true },
  },
  {
    definitionId: 'forge-model-hub/providers',
    name: 'providers',
    description: 'List supported cloud providers and local model runtimes.',
    input: { hint: 'list', attachments: false },
  },
  {
    definitionId: 'forge-model-hub/routing',
    name: 'routing',
    description: 'Inspect or switch Model Hub routing mode (manual|auto|budget|performance|local_first).',
    input: { hint: '[manual|auto|budget|performance|local_first]', attachments: false },
  },
  {
    definitionId: '@deepseek-ai/dsh-command-skill-use',
    name: 'skill',
    description: 'Select a FORGE skill by canonical ID for the current conversation',
    input: { hint: '<skill-id>', attachments: false },
  },
  {
    definitionId: '@deepseek-ai/dsh-command-skills',
    name: 'skills',
    description: 'Inspect, search, activate, and manage FORGE Agent Skills',
    input: { hint: '[list|search|add|remove|approve|why|info|mode|reload|install|sync|trust]', attachments: false },
  },
]

const NATIVE_ALIASES_BY_NAME = new Map<string, readonly string[]>()
for (const cmd of TUI_NATIVE_COMMANDS) {
  const key = cmd.name.slice(1).toLowerCase()
  if (cmd.aliases && cmd.aliases.length > 0) {
    NATIVE_ALIASES_BY_NAME.set(key, cmd.aliases)
  }
}

/** Map any alias (e.g. `/agents`, `/effort`, `/q`) to its canonical command name without slash. */
export function resolveAliasName(rawName: string): string {
  const lower = rawName.toLowerCase()
  for (const cmd of TUI_NATIVE_COMMANDS) {
    const canon = cmd.rawName ?? cmd.name.slice(1)
    if (canon === lower) return canon
    if (cmd.aliases?.some(a => a.slice(1).toLowerCase() === lower)) return canon
  }
  if (lower === 'model') return 'models'
  return lower
}

export function categorizeCommand(rawName: string, definitionId?: string): TuiCommandCategory {
  if (definitionId?.startsWith('@deepseek-ai/dsh-command-skills/')) return 'SKILLS'
  switch (rawName.toLowerCase()) {
    case 'new':
    case 'sessions':
    case 'open':
    case 'compact':
    case 'export':
    case 'clear':
    case 'details':
    case 'timeline':
    case 'feedback':
      return 'SESSION'
    case 'plan':
    case 'goal':
    case 'swarm':
    case 'agents':
    case 'team':
    case 'thinking':
    case 'effort':
    case 'variants':
      return 'AGENT'
    case 'skills':
    case 'skill':
    case 'memory':
    case 'graph':
    case 'diff':
    case 'cd':
      return 'PROJECT'
    case 'models':
    case 'model':
    case 'providers':
    case 'routing':
    case 'mcp':
    case 'connect':
    case 'usage':
    case 'stats':
    case 'permission':
      return 'MODELS & TOOLS'
    default:
      return 'SYSTEM'
  }
}

/** Convert a live `ctx.commands` descriptor to a unified TUI slash command. */
export function toTuiCommand(desc: LiveCommandDescriptor): TuiSlashCommand {
  const rawName = desc.name.toLowerCase()
  const hint = desc.input?.hint
  const aliases = NATIVE_ALIASES_BY_NAME.get(rawName) ?? []
  return {
    name: `/${rawName}`,
    rawName,
    usage: hint ? `/${rawName} ${hint}` : `/${rawName}`,
    description: desc.description,
    category: categorizeCommand(rawName, desc.definitionId),
    source: 'registry',
    aliases,
    ...(hint ? { hint } : {}),
    ...(desc.definitionId ? { definitionId: desc.definitionId } : {}),
    ...(desc.input?.attachments === true ? { acceptsAttachments: true } : {}),
    available: true,
  }
}

/**
 * Merge live `ctx.commands.list(agent)` descriptors with TUI-native commands.
 * Live registry entries take precedence on name collisions; result is sorted by category then name.
 */
export function mergeSlashCommands(
  registryDescriptors: readonly LiveCommandDescriptor[],
  nativeCommands: readonly TuiSlashCommand[] = TUI_NATIVE_COMMANDS,
): TuiSlashCommand[] {
  const byName = new Map<string, TuiSlashCommand>()

  for (const cmd of nativeCommands) {
    const raw = (cmd.rawName ?? cmd.name.slice(1)).toLowerCase()
    byName.set(raw, { ...cmd, rawName: raw, available: cmd.available ?? true })
  }

  for (const desc of registryDescriptors) {
    const raw = desc.name.toLowerCase()
    byName.set(raw, toTuiCommand(desc))
  }

  const orderIdx = (cat: TuiCommandCategory | undefined): number => {
    const i = cat ? COMMAND_CATEGORY_ORDER.indexOf(cat) : -1
    return i >= 0 ? i : COMMAND_CATEGORY_ORDER.length
  }

  return [...byName.values()].sort((a, b) => {
    const catDiff = orderIdx(a.category) - orderIdx(b.category)
    if (catDiff !== 0) return catDiff
    return a.name.localeCompare(b.name)
  })
}

/** Parse a slash command line using the exact registry syntax. */
export function parseSlashInput(line: string): ParsedSlashInput | null {
  const match = SLASH_COMMAND_RE.exec(line)
  if (!match) return null
  const name = match[1]
  if (!name) return null
  const rawInput = line.slice(match[0].length)
  return { name, rawInput, trimmedArg: rawInput.trim() }
}

/** Filter commands by name, aliases, description, or category. */
export function filterSlashCommands(
  commands: readonly TuiSlashCommand[],
  rawQuery: string,
): TuiSlashCommand[] {
  const q = rawQuery.trim().toLowerCase().replace(/^\//u, '')
  if (!q) {
    // When unfiltered, keep dynamic per-skill commands tucked below core commands (still searchable!).
    const core = commands.filter(c => c.category !== 'SKILLS')
    const skills = commands.filter(c => c.category === 'SKILLS')
    return [...core, ...skills]
  }
  const scored: Array<{ cmd: TuiSlashCommand; score: number }> = []
  for (const cmd of commands) {
    const bare = (cmd.rawName ?? cmd.name.slice(1)).toLowerCase()
    const aliasMatch = (cmd.aliases ?? []).some(a => a.slice(1).toLowerCase() === q)
    const aliasPrefix = (cmd.aliases ?? []).some(a => a.slice(1).toLowerCase().startsWith(q))
    const aliasIncl = (cmd.aliases ?? []).some(a => a.slice(1).toLowerCase().includes(q))
    const descMatch = cmd.description.toLowerCase().includes(q)
    const catMatch = (cmd.category ?? '').toLowerCase().includes(q)
    let score = 0
    if (bare === q || aliasMatch) score = 100
    else if (bare.startsWith(q) || aliasPrefix) score = 80
    else if (bare.includes(q) || aliasIncl) score = 60
    else if (descMatch) score = 40
    else if (catMatch) score = 20
    if (score > 0) scored.push({ cmd, score })
  }
  scored.sort((a, b) => (b.score - a.score) || a.cmd.name.localeCompare(b.cmd.name))
  return scored.map(s => s.cmd)
}

/** Parse `/swarm` subcommand arguments cleanly. */
export function parseSwarmArgs(arg: string): SwarmCommandAction {
  const trimmed = arg.trim()
  if (!trimmed || trimmed.toLowerCase() === 'open') return { kind: 'open' }
  const firstSpace = trimmed.indexOf(' ')
  const sub = (firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace)).toLowerCase()
  const rest = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim()

  switch (sub) {
    case 'status':
      return { kind: 'status' }
    case 'agents':
    case 'list':
      return { kind: 'agents' }
    case 'tasks':
      return { kind: 'tasks' }
    case 'messages':
    case 'feed':
      return { kind: 'messages' }
    case 'enable':
      return { kind: 'enable' }
    case 'disable':
      return { kind: 'disable' }
    case 'open':
      return rest ? { kind: 'open-agent', target: rest } : { kind: 'open' }
    case 'stop':
      return rest ? { kind: 'stop', target: rest } : { kind: 'error', message: 'Usage: /swarm stop <agent>' }
    case 'message':
    case 'msg': {
      const sp = rest.indexOf(' ')
      if (sp === -1) return { kind: 'error', message: 'Usage: /swarm message <agent> <text>' }
      const target = rest.slice(0, sp).trim()
      const text = rest.slice(sp + 1).trim()
      if (!target || !text) return { kind: 'error', message: 'Usage: /swarm message <agent> <text>' }
      return { kind: 'message', target, text }
    }
    default:
      return {
        kind: 'error',
        message: `Unknown /swarm subcommand "${sub}". Use: status, agents, tasks, messages, open <agent>, message <agent> <text>, stop <agent>, enable, disable.`,
      }
  }
}

/**
 * Format `/help` or `/help <command>` directly from the live merged command catalog.
 * Zero conflicting hardcoded descriptions.
 */
export function formatHelpText(
  commands: readonly TuiSlashCommand[],
  targetArg?: string,
  registryLive = false,
): string {
  const target = targetArg?.trim().toLowerCase().replace(/^\//u, '')
  if (target) {
    const canon = resolveAliasName(target)
    const found = commands.find(c =>
      (c.rawName ?? c.name.slice(1)).toLowerCase() === target
      || (c.rawName ?? c.name.slice(1)).toLowerCase() === canon
      || (c.aliases ?? []).some(a => a.slice(1).toLowerCase() === target),
    )
    if (!found) {
      return `Unknown command "/${target}". Run /help to see all available commands.`
    }
    const lines = [
      `${found.name}${found.aliases && found.aliases.length > 0 ? ` (aliases: ${found.aliases.join(', ')})` : ''}`,
      `Description: ${found.description}`,
      `Usage:       ${found.usage}`,
      `Category:    ${found.category ?? 'SYSTEM'}`,
      `Source:      ${found.source === 'registry' ? (registryLive ? 'ctx.commands (live)' : 'ctx.commands (base fallback)') : 'TUI-native'}`,
    ]
    if (found.acceptsAttachments) {
      lines.push('Attachments: supported')
    }
    if (found.definitionId) {
      lines.push(`Provider ID: ${found.definitionId}`)
    }
    return lines.join('\n')
  }

  const lines: string[] = []
  for (const cat of COMMAND_CATEGORY_ORDER) {
    const group = commands.filter(c => (c.category ?? 'SYSTEM') === cat)
    if (group.length === 0) continue
    if (cat === 'SKILLS') {
      lines.push(`${cat} (${String(group.length)} dynamic skill command${group.length === 1 ? '' : 's'} — type /<skill-id> or /skills)`)
      continue
    }
    lines.push(cat)
    for (const c of group) {
      const aliasSuffix = c.aliases && c.aliases.length > 0 ? ` (${c.aliases.join(', ')})` : ''
      lines.push(`  ${c.name.padEnd(13)} ${c.description}${aliasSuffix}`)
    }
    lines.push('')
  }
  lines.push(`Tip: run /help <command> for exact usage & source (${registryLive ? 'live registry connected' : 'base catalog; live registry attaches on first command/prompt'}).`)
  return lines.join('\n').trimEnd()
}

/** Default initial catalog before the lazy Cordis runtime boots. */
export const INITIAL_SLASH_COMMANDS: readonly TuiSlashCommand[] = mergeSlashCommands(
  BASE_REGISTRY_FALLBACKS,
  TUI_NATIVE_COMMANDS,
)

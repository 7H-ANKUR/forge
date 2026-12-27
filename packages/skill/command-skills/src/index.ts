/**
 * Human-facing `/skills` slash command over `@deepseek-ai/dsh-forge-skills`.
 * @module @deepseek-ai/dsh-command-skills
 */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { formatSkillDisplayName } from '@deepseek-ai/dsh-forge-skills'
import type { SkillRoutingMode, SkillTrustLevel } from '@deepseek-ai/dsh-forge-skills/types'
import '@deepseek-ai/dsh-forge-skills'

export const name = 'command-skills'
export const inject = ['commands', 'forgeSkills']

const COMMAND_NAME_RE = /^[a-z][a-z0-9_-]*$/u
const RESERVED_COMMAND_NAMES = new Set([
  'skills',
  'skill',
  'goal',
  'plan',
  'compact',
  'feedback',
  'permission',
  'export',
  'model',
  'file',
  'theme',
  'help',
])

const USAGE = [
  'Usage:',
  '  /skills                           Show routing mode, active/manual/suggested skills',
  '  /skills list [filter] [--all]     List Vault skills',
  '  /skills search <query>            Search skills via FTS5',
  '  /skills add <name>                Activate a skill for this session',
  '  /skills remove <name>             Deactivate a skill for this session',
  '  /skills approve <name>            Approve a suggested skill for this session',
  '  /skills why                       Explain why current skills were selected',
  '  /skills info <name>               Inspect skill provenance, trust, and permissions',
  '  /skills mode <off|suggest|auto> [--project]  Switch routing mode',
  '  /skills reload                    Re-index local and project skill directories',
  '  /skills install <source>          Import from folder, SKILL.md path, or Git URL',
  '  /skills sync                      Sync the curated Antigravity skills catalog',
  '  /skills trust <name> <builtin|user_trusted|imported_reviewed|imported_unreviewed|rejected>',
  '  /skills pin <name> | /skills unpin <name> | /skills block <name> | /skills unblock <name>',
].join('\n')

const SHELL_METACHAR_RE = /[;&|`$<>]/u
const TRUST_LEVELS: ReadonlySet<SkillTrustLevel> = new Set([
  'builtin',
  'user_trusted',
  'imported_reviewed',
  'imported_unreviewed',
  'rejected',
])

function tokenizeArgs(raw: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | '\'' | null = null
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i)
    if (quote !== null) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"' || ch === '\'') {
      quote = ch
      continue
    }
    if (/\s/u.test(ch)) {
      if (current.length > 0) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current.length > 0) tokens.push(current)
  return tokens
}

function rejectShellInjection(arg: string, label: string): string | null {
  if (SHELL_METACHAR_RE.test(arg) || /[\r\n\0]/u.test(arg)) {
    return `Rejected ${label}: shell metacharacters or control characters are not allowed.`
  }
  return null
}

function parseMode(token: string | undefined): SkillRoutingMode | null {
  const lower = token?.toLowerCase()
  if (lower === 'off' || lower === 'suggest' || lower === 'auto') return lower
  return null
}

const FILLER_PREFIX_RE = new RegExp(
  '^(?:'
  + '(?:expert|senior|specialist)\\b[^.,;:]{0,42}\\b(?:specializing in|focused on|for)'
  + '|master(?:ing)?(?:\\s+of)?'
  + '|comprehensive\\s+guide\\s+to'
  + '|you are (?:an?|the)\\s+[^.,;:]{0,42}\\b(?:specializing in|focused on|helping with)'
  + ')\\s+',
  'iu',
)
const TRAILING_USE_WHEN_RE = /\.\s+(?:use|invoke|activate|apply|trigger)\s+when\b[\s\S]*$/iu

/**
 * Produce a concise, plain-English one-line description for the `/` menu without
 * repeating the skill title or chopping words mid-character.
 */
export function summarizeSkillDescription(raw: string, maxLen = 84): string {
  const normalized = raw.replace(/\s+/gu, ' ').trim()
  if (!normalized) return 'Activate this FORGE skill for the current conversation.'

  // Keep the main purpose sentence, dropping verbose "Use when ..." trailers.
  let text = normalized.replace(TRAILING_USE_WHEN_RE, '.')
  const firstSentenceEnd = text.search(/\.\s+/u)
  if (firstSentenceEnd >= 24) {
    text = text.slice(0, firstSentenceEnd + 1)
  }

  // Strip noisy marketing openers while preserving the core meaning.
  text = text.replace(FILLER_PREFIX_RE, '').trim()
  if (!text) text = normalized

  text = text.charAt(0).toUpperCase() + text.slice(1)
  if (!/[.!?]$/u.test(text) && text.length <= maxLen - 1) {
    text = `${text}.`
  }

  if (text.length <= maxLen) return text

  // Word-boundary truncation so words never break mid-syllable ("microservi", "validati").
  const slice = text.slice(0, maxLen - 1)
  const lastSpace = slice.lastIndexOf(' ')
  const clean = (lastSpace >= Math.floor(maxLen * 0.5) ? slice.slice(0, lastSpace) : slice)
    .replace(/[,;:\-—\s]+$/u, '')
  return `${clean}…`
}

async function selectSkillForSession(
  ctx: Context,
  invocation: CommandInvocation,
  skillNameOrId: string,
): Promise<CommandResult> {
  if (invocation.attachments.length > 0) {
    return { kind: 'error', text: `/${skillNameOrId} does not accept attachments.` }
  }
  const check = rejectShellInjection(skillNameOrId, 'skill name')
  if (check !== null) return { kind: 'error', text: check }

  const detail = await ctx.forgeSkills.getDetail(skillNameOrId)
  if (detail === null) {
    return {
      kind: 'error',
      text: `Skill "${skillNameOrId}" was not found in the FORGE Skills library. Run \`/skills search ${skillNameOrId}\` to find available skills.`,
    }
  }
  if (!detail.summary.enabled) {
    return {
      kind: 'error',
      text: `Skill "${detail.summary.name}" is disabled for automatic routing/activation. Enable it in Settings → Skills before selecting it.`,
    }
  }
  if (detail.summary.trust_level === 'rejected') {
    return {
      kind: 'error',
      text: `Skill "${detail.summary.name}" is marked as rejected and cannot be activated.`,
    }
  }

  const added = await ctx.forgeSkills.addSessionSkill(invocation.agent.id, detail.summary.name, false)
  const displayName = formatSkillDisplayName(added.summary.name)
  return {
    kind: 'success',
    text: `Added skill "${added.summary.name}" (${displayName}).\nSkill added: ${displayName}\nThis skill will be applied to your current conversation.`,
  }
}

export async function executeSkillsCommand(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  if (invocation.attachments.length > 0) {
    return {
      kind: 'error',
      text: 'The /skills command does not accept attachments.',
    }
  }

  const tokens = tokenizeArgs(invocation.rawInput.trim())
  const sessionId = invocation.agent.id
  const projectRoot = invocation.agent.session.header.cwd
  const sub = (tokens[0] ?? '').toLowerCase()

  try {
    if (tokens.length === 0 || sub === 'status') {
      const state = await ctx.forgeSkills.getSessionState(sessionId, projectRoot)
      const lines = [
        `FORGE Skills Engine — mode: ${state.mode}${projectRoot ? ` (project: ${projectRoot})` : ''}`,
        `Active in session (${state.activeSkills.length}): ${state.activeSkills.length > 0 ? state.activeSkills.join(', ') : 'none'}`,
        `Manual overrides: ${state.manualSkills.length > 0 ? state.manualSkills.join(', ') : 'none'}`,
        `Suggested (awaiting approval): ${state.pendingSuggestions.length > 0 ? state.pendingSuggestions.map(s => s.name).join(', ') : 'none'}`,
        `Session exclusions: ${state.excludedSkills.length > 0 ? state.excludedSkills.join(', ') : 'none'}`,
        '',
        USAGE,
      ]
      return { kind: 'success', text: lines.join('\n') }
    }

    if (sub === 'help' || sub === '--help' || sub === '-h') {
      return { kind: 'success', text: USAGE }
    }

    if (sub === 'list') {
      const includeDisabled = tokens.includes('--all')
      const filter = tokens.slice(1).filter(t => t !== '--all').join(' ').trim() || undefined
      const items = await ctx.forgeSkills.list(filter, includeDisabled)
      if (items.length === 0) {
        return { kind: 'success', text: 'No skills found in the FORGE Skill Vault.' }
      }
      const preview = items.slice(0, 40)
      const lines = preview.map(s =>
        `- ${s.name} [${s.source_type}/${s.trust_level}${s.enabled ? '' : ', disabled'}] — ${s.description.slice(0, 96)}${s.description.length > 96 ? '...' : ''}`,
      )
      if (items.length > preview.length) {
        lines.push(`... (${items.length - preview.length} more; refine with \`/skills list <filter>\` or \`/skills search <query>\`)`)
      }
      return { kind: 'success', text: lines.join('\n') }
    }

    if (sub === 'search') {
      const query = tokens.slice(1).join(' ').trim()
      if (!query) {
        return { kind: 'error', text: 'Usage: /skills search <query>' }
      }
      const err = rejectShellInjection(query, 'search query')
      if (err) return { kind: 'error', text: err }
      const hits = await ctx.forgeSkills.search(query, 15)
      if (hits.length === 0) {
        return { kind: 'success', text: `No skills matched "${query}".` }
      }
      return {
        kind: 'success',
        text: hits
          .map(h => `- ${h.summary.name} (score: ${h.score.toFixed(2)}, ${h.summary.trust_level}) — ${h.summary.description.slice(0, 96)}`)
          .join('\n'),
      }
    }

    if (sub === 'add') {
      const nameArg = tokens[1]
      if (!nameArg) return { kind: 'error', text: 'Usage: /skills add <skill-name>' }
      return await selectSkillForSession(ctx, invocation, nameArg)
    }

    if (sub === 'approve') {
      const nameArg = tokens[1]
      if (!nameArg) return { kind: 'error', text: 'Usage: /skills approve <skill-name>' }
      const err = rejectShellInjection(nameArg, 'skill name')
      if (err) return { kind: 'error', text: err }
      await ctx.forgeSkills.approveSuggested(sessionId, nameArg)
      return {
        kind: 'success',
        text: `Skill added: ${formatSkillDisplayName(nameArg)}\nThis skill will be applied to your current conversation.`,
      }
    }

    if (sub === 'remove' || sub === 'rm') {
      const nameArg = tokens[1]
      if (!nameArg) return { kind: 'error', text: 'Usage: /skills remove <skill-name>' }
      const err = rejectShellInjection(nameArg, 'skill name')
      if (err) return { kind: 'error', text: err }
      await ctx.forgeSkills.removeSessionSkill(sessionId, nameArg, false)
      return {
        kind: 'success',
        text: `Removed skill "${nameArg}" from this session (still available in FORGE Skills library) and excluded it from automatic re-selection.`,
      }
    }

    if (sub === 'mode') {
      const mode = parseMode(tokens[1])
      if (!mode) {
        return { kind: 'error', text: 'Usage: /skills mode <off|suggest|auto> [--project]' }
      }
      const perProject = tokens.includes('--project')
      if (perProject && !projectRoot) {
        return { kind: 'error', text: 'Cannot set per-project mode: current session has no project working directory.' }
      }
      await ctx.forgeSkills.setMode(mode, perProject ? projectRoot : undefined)
      return {
        kind: 'success',
        text: `Skill routing mode set to "${mode}"${perProject ? ` for project ${projectRoot}` : ' (global)'}.`,
      }
    }

    if (sub === 'info') {
      const nameArg = tokens[1]
      if (!nameArg) return { kind: 'error', text: 'Usage: /skills info <skill-name>' }
      const err = rejectShellInjection(nameArg, 'skill name')
      if (err) return { kind: 'error', text: err }
      const detail = await ctx.forgeSkills.getDetail(nameArg)
      if (!detail) {
        return { kind: 'error', text: `Skill "${nameArg}" not found in Vault.` }
      }
      const s = detail.summary
      const lines = [
        `Name: ${s.name}`,
        `Description: ${s.description}`,
        `Source: ${s.source_type}${s.source_repository ? ` (${s.source_repository})` : ''} @ ${s.source_path}`,
        `Version: ${s.version ?? 'unversioned'} | License: ${s.license ?? 'unspecified'}`,
        `Trust Level: ${s.trust_level} | Validation: ${s.validation_status} | Enabled: ${s.enabled ? 'yes' : 'no'}`,
        `Scripts Present: ${s.has_scripts ? 'yes (requires explicit execution approval if unreviewed)' : 'no'}`,
        `Usage: activations=${s.activation_count}, last_used=${s.last_used_at ? new Date(s.last_used_at).toISOString() : 'never'}`,
        `Files (${detail.files.length}): ${detail.files.map(f => f.relative_path).join(', ') || 'none'}`,
      ]
      return { kind: 'success', text: lines.join('\n') }
    }

    if (sub === 'why') {
      const state = await ctx.forgeSkills.getSessionState(sessionId, projectRoot)
      const trace = state.lastTrace
      if (!trace) {
        return { kind: 'success', text: 'No automatic routing trace recorded yet in this session.' }
      }
      const lines = [
        `Last routing decision (mode=${trace.effective_mode}, ${trace.latency_ms.toFixed(2)} ms, ~${trace.total_tokens} tokens):`,
        `Detected stacks: ${trace.detected_stack.join(', ') || 'none'} | Intents: ${trace.detected_intents.join(', ') || 'none'}`,
        ...(trace.selected.length > 0
          ? trace.selected.map(s => `- [SELECTED] ${s.name} (score=${s.final_score.toFixed(2)}, matched=[${s.matched_terms.join(', ')}], stacks=[${s.stack_signals.join(', ')}])`)
          : ['- [SELECTED] none']),
        ...(trace.suggested.length > 0
          ? trace.suggested.map(s => `- [SUGGESTED] ${s.name} (score=${s.final_score.toFixed(2)}, matched=[${s.matched_terms.join(', ')}])`)
          : []),
      ]
      return { kind: 'success', text: lines.join('\n') }
    }

    if (sub === 'reload') {
      const reports = await ctx.forgeSkills.reload(projectRoot ? [projectRoot] : undefined)
      const totals = reports.reduce(
        (acc, r) => ({
          imported: acc.imported + r.imported,
          updated: acc.updated + r.updated,
          unchanged: acc.unchanged + r.unchanged,
          rejected: acc.rejected + r.rejected,
        }),
        { imported: 0, updated: 0, unchanged: 0, rejected: 0 },
      )
      return {
        kind: 'success',
        text: `Reloaded skills index (${reports.length} source(s)): ${totals.imported} imported, ${totals.updated} updated, ${totals.unchanged} unchanged, ${totals.rejected} rejected.`,
      }
    }

    if (sub === 'install') {
      const source = tokens[1]
      if (!source) return { kind: 'error', text: 'Usage: /skills install <path-to-folder | path/to/SKILL.md | git-url>' }
      const err = rejectShellInjection(source, 'install source')
      if (err) return { kind: 'error', text: err }
      const report = await ctx.forgeSkills.installSource(source)
      if (report.discovered === 0) {
        return {
          kind: 'error',
          text: `No SKILL.md found at "${source}". Pass a skill folder containing SKILL.md, a parent folder of skills, a direct SKILL.md file path, or a Git URL.`,
        }
      }
      const firstReason = report.rejections[0]?.reasons.join('; ')
      return {
        kind: 'success',
        text: `Installed from ${source}: ${report.imported} imported, ${report.updated} updated, ${report.unchanged} unchanged, ${report.rejected} rejected${firstReason !== undefined ? ` (${firstReason})` : ''} (scripts stay approval-gated by default).`,
      }
    }

    if (sub === 'sync') {
      const report = await ctx.forgeSkills.syncAntigravityCatalog()
      return {
        kind: 'success',
        text: `Synced Antigravity Skills catalog: ${report.imported} imported, ${report.updated} updated, ${report.unchanged} unchanged, ${report.rejected} rejected.`,
      }
    }

    if (sub === 'trust') {
      const nameArg = tokens[1]
      const trust = tokens[2] as SkillTrustLevel | undefined
      if (!nameArg || !trust || !TRUST_LEVELS.has(trust)) {
        return { kind: 'error', text: 'Usage: /skills trust <name> <builtin|user_trusted|imported_reviewed|imported_unreviewed|rejected>' }
      }
      const err = rejectShellInjection(nameArg, 'skill name')
      if (err) return { kind: 'error', text: err }
      await ctx.forgeSkills.setTrust(nameArg, trust)
      return { kind: 'success', text: `Set trust level for "${nameArg}" to "${trust}".` }
    }

    if (sub === 'pin' || sub === 'unpin') {
      const nameArg = tokens[1]
      if (!nameArg) return { kind: 'error', text: `Usage: /skills ${sub} <skill-name> [--project]` }
      const err = rejectShellInjection(nameArg, 'skill name')
      if (err) return { kind: 'error', text: err }
      const perProject = tokens.includes('--project')
      await ctx.forgeSkills.pinSkill(nameArg, sub === 'pin', perProject ? projectRoot : undefined)
      return { kind: 'success', text: `${sub === 'pin' ? 'Pinned' : 'Unpinned'} "${nameArg}"${perProject ? ' for this project' : ''}.` }
    }

    if (sub === 'block' || sub === 'unblock') {
      const nameArg = tokens[1]
      if (!nameArg) return { kind: 'error', text: `Usage: /skills ${sub} <skill-name> [--project]` }
      const err = rejectShellInjection(nameArg, 'skill name')
      if (err) return { kind: 'error', text: err }
      const perProject = tokens.includes('--project')
      await ctx.forgeSkills.blockSkill(nameArg, sub === 'block', perProject ? projectRoot : undefined)
      return { kind: 'success', text: `${sub === 'block' ? 'Blocked' : 'Unblocked'} "${nameArg}"${perProject ? ' for this project' : ''}.` }
    }

    return {
      kind: 'error',
      text: `Unknown subcommand "${sub}".\n${USAGE}`,
    }
  } catch (err) {
    return {
      kind: 'error',
      text: `Skills command failed: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
}

/** Register the `/skills`, `/skill`, and direct `/<canonical-skill-id>` slash commands in the shared command registry. */
export function apply(ctx: Context): void {
  ctx.commands.register({
    definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-command-skills'),
    name: 'skills',
    description: 'Inspect, search, activate, and manage FORGE Agent Skills',
    input: { hint: '[list|search|add|remove|approve|why|info|mode|reload|install|sync|trust]', attachments: false },
    handler: invocation => executeSkillsCommand(ctx, invocation),
  })

  ctx.commands.register({
    definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-command-skill-use'),
    name: 'skill',
    description: 'Select a FORGE skill by canonical ID for the current conversation',
    input: { hint: '<skill-id>', attachments: false },
    handler: async (invocation) => {
      const target = tokenizeArgs(invocation.rawInput.trim())[0]
      if (!target) {
        return { kind: 'error', text: 'Usage: /skill <skill-id> (for example: /skill ai-engineer)' }
      }
      return selectSkillForSession(ctx, invocation, target)
    },
  })

  const registeredSkillCommands = new Map<string, () => void>()
  let syncing = false
  let resyncQueued = false

  const syncSkillCommands = async (): Promise<void> => {
    if (syncing) {
      resyncQueued = true
      return
    }
    syncing = true
    try {
      const skills = await ctx.forgeSkills.list(undefined, true)
      const desired = new Map<string, string>()
      for (const s of skills) {
        const lower = s.name.toLowerCase()
        if (RESERVED_COMMAND_NAMES.has(lower)) continue
        if (!COMMAND_NAME_RE.test(lower)) continue
        if (!desired.has(lower)) {
          desired.set(lower, summarizeSkillDescription(s.description))
        }
      }

      for (const [cmdName, dispose] of registeredSkillCommands.entries()) {
        if (!desired.has(cmdName)) {
          try { dispose() } catch {}
          registeredSkillCommands.delete(cmdName)
        }
      }

      for (const [cmdName, summary] of desired.entries()) {
        if (registeredSkillCommands.has(cmdName)) continue
        try {
          const dispose = ctx.commands.register({
            definitionId: brandString<CommandDefinitionId>(`@deepseek-ai/dsh-command-skills/${cmdName}`),
            name: cmdName,
            description: summary,
            handler: invocation => selectSkillForSession(ctx, invocation, cmdName),
          })
          registeredSkillCommands.set(cmdName, dispose)
        } catch {
          // Skip if another plugin already registered the same command name
        }
      }
    } catch {
      // Ignore sync failures during startup/shutdown
    } finally {
      syncing = false
      if (resyncQueued) {
        resyncQueued = false
        void syncSkillCommands()
      }
    }
  }

  ctx.effect(() => {
    const unsub = ctx.on('forge-skills/changed', () => {
      void syncSkillCommands()
    })
    void syncSkillCommands()
    return () => {
      unsub()
      for (const dispose of registeredSkillCommands.values()) {
        try { dispose() } catch {}
      }
      registeredSkillCommands.clear()
    }
  }, 'command-skills: direct skill command registration')
}

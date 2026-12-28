/**
 * Human-facing `/memory` and `/graph` slash commands backed by the shared FORGE memory & code-graph services.
 * @module @deepseek-ai/dsh-forge-memory
 */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandInvocation } from '@deepseek-ai/dsh-commands'
import type { CommandDefinitionId, CommandResult } from '@deepseek-ai/dsh-commands/types'
import type {
  MemoryListFilterDto,
  MemoryOverviewDto,
  MemoryRecordDto,
  MemorySearchResultDto,
  RememberMemoryInputDto,
  RememberMemoryResultDto,
  StaleRecheckResultDto,
} from './types.ts'

export interface MemoryCommandsBackend {
  overview(projectRoot: string): Promise<MemoryOverviewDto>
  list(projectRoot: string, filter?: MemoryListFilterDto): Promise<readonly MemoryRecordDto[]>
  search(projectRoot: string, query: string, limit?: number): Promise<MemorySearchResultDto>
  remember(projectRoot: string, input: RememberMemoryInputDto): Promise<RememberMemoryResultDto>
  forget(projectRoot: string, memoryId: string): Promise<boolean>
  recheckStale(projectRoot: string, memoryId?: string): Promise<StaleRecheckResultDto>
  indexProject(projectRoot: string, force?: boolean): Promise<{
    filesScanned: number
    filesAdded: number
    filesModified: number
    filesRenamed: number
    filesDeleted: number
    durationMs: number
  }>
}

const MEMORY_USAGE = [
  'Usage:',
  '  /memory                                  Show project memory summary & validity counts',
  '  /memory list [semantic|decision|episode|stale]  List saved memories',
  '  /memory search <query>                   Search memories via FTS5 + code graph',
  '  /memory save <type> <title> | <content>  Save a project memory note (alias: remember)',
  '  /memory forget <id>                      Permanently forget one memory',
  '  /memory check                            Re-check memory evidence against live files/git',
].join('\n')

function resolveInvocationRoot(ctx: Context, invocation: CommandInvocation): string | null {
  const fromSession = invocation.agent.session.header.cwd
  if (fromSession) return fromSession
  const wd = ctx.get('workingDirectory')
  if (wd) {
    const cwd = wd.host(invocation.agent.session)?.cwd
    if (cwd) return cwd
  }
  return null
}

function ok(text: string): CommandResult {
  return { kind: 'success', text }
}

function fail(text: string): CommandResult {
  return { kind: 'error', text }
}

/** Register `/memory` and `/graph` slash commands on `ctx.commands`. */
export function registerForgeMemoryCommands(ctx: Context, backend: MemoryCommandsBackend): () => void {
  const memoryDispose = ctx.commands.register({
    definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-forge-memory/memory'),
    name: 'memory',
    description: 'Save, search, inspect, or verify persistent project memory.',
    input: { hint: '[list|search|save|forget|check]', attachments: false },
    handler: async (invocation): Promise<CommandResult> => {
      if (invocation.attachments.length > 0) {
        return fail('/memory does not accept attachments.')
      }
      const rootDir = resolveInvocationRoot(ctx, invocation)
      if (!rootDir) return fail('No active project workspace directory found for /memory.')

      const raw = invocation.rawInput.trim()
      if (!raw || raw === 'status' || raw === 'overview') {
        const ov = await backend.overview(rootDir)
        return ok([
          `Project Memory — ${ov.displayName}`,
          `Total: ${ov.totalCount} (semantic: ${ov.semanticCount}, decisions: ${ov.decisionCount}, episodes: ${ov.episodeCount})`,
          `Validity: valid ${ov.validCount} | stale ${ov.staleCount} | needs verification ${ov.needsVerificationCount} | invalidated ${ov.invalidatedCount}`,
          `Settings: retrieval=${ov.settings.enableRetrieval ? 'on' : 'off'}, autoCapture=${ov.settings.autoCapture ? 'on' : 'off'}, budget=${ov.settings.tokenBudget} tokens`,
        ].join('\n'))
      }

      if (raw === 'help') return ok(MEMORY_USAGE)

      const firstSpace = raw.indexOf(' ')
      const sub = firstSpace === -1 ? raw : raw.slice(0, firstSpace)
      const rest = firstSpace === -1 ? '' : raw.slice(firstSpace + 1).trim()

      if (sub === 'list') {
        const filter: MemoryListFilterDto =
          rest === 'stale'
            ? { validityStatus: 'stale' }
            : rest === 'semantic' || rest === 'decision' || rest === 'episode'
              ? { memoryType: rest }
              : {}
        const items = await backend.list(rootDir, { ...filter, limit: 20 })
        if (items.length === 0) return ok('No matching project memories found.')
        return ok(items.map(m => `- [${m.memoryType} | ${m.validityStatus}] ${m.title} (${m.id})`).join('\n'))
      }

      if (sub === 'search') {
        if (!rest) return fail('Usage: /memory search <query>')
        const res = await backend.search(rootDir, rest, 10)
        if (res.hits.length === 0) return ok(`No memories matched "${rest}".`)
        return ok(
          res.hits.map(h => `- [${h.memory.memoryType} | ${h.memory.validityStatus} | ${h.score.toFixed(2)}] ${h.memory.title} (${h.memory.id})`).join('\n'),
        )
      }

      if (sub === 'forget') {
        if (!rest) return fail('Usage: /memory forget <memory-id>')
        const deleted = await backend.forget(rootDir, rest)
        return deleted ? ok(`Forgot memory ${rest}.`) : fail(`Memory not found: ${rest}`)
      }

      if (sub === 'check') {
        const check = await backend.recheckStale(rootDir)
        return ok(
          `Checked ${check.checkedCount} memories — valid: ${check.validCount}, stale: ${check.staleCount}, needs verification: ${check.needsVerificationCount}.`,
        )
      }

      if (sub === 'remember' || sub === 'save') {
        const parts = rest.split(/\s+/, 2)
        const memType = parts[0] ?? ''
        if (memType !== 'semantic' && memType !== 'decision' && memType !== 'episode') {
          return fail('Usage: /memory save <semantic|decision|episode> <title> | <content>')
        }
        const afterType = rest.slice(memType.length).trim()
        const pipeIdx = afterType.indexOf('|')
        const title = (pipeIdx === -1 ? afterType : afterType.slice(0, pipeIdx)).trim()
        const content = (pipeIdx === -1 ? afterType : afterType.slice(pipeIdx + 1)).trim()
        if (!title || !content) return fail('Usage: /memory save <semantic|decision|episode> <title> | <content>')
        const saved = await backend.remember(rootDir, {
          memoryType: memType,
          title,
          content,
          evidence: [{ sourceType: 'user', reference: 'slash-command:/memory' }],
        })
        return ok(`${saved.deduplicated ? 'Updated' : 'Saved'} ${saved.memory.memoryType} memory "${saved.memory.title}" (${saved.memory.id}) [${saved.memory.validityStatus}].`)
      }

      return fail(MEMORY_USAGE)
    },
  })

  const graphDispose = ctx.commands.register({
    definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-forge-memory/graph'),
    name: 'graph',
    description: 'Build or update the codebase knowledge graph for AI context.',
    input: { hint: '[build|rebuild]', attachments: false },
    handler: async (invocation): Promise<CommandResult> => {
      if (invocation.attachments.length > 0) {
        return fail('/graph does not accept attachments.')
      }
      const rootDir = resolveInvocationRoot(ctx, invocation)
      if (!rootDir) return fail('No active project workspace directory found for /graph.')
      const arg = invocation.rawInput.trim().toLowerCase()
      const force = arg === '--force' || arg === 'rebuild' || arg === 'full'
      const summary = await backend.indexProject(rootDir, force)
      return ok(
        `Code graph updated in ${summary.durationMs} ms — scanned: ${summary.filesScanned}, added: ${summary.filesAdded}, modified: ${summary.filesModified}, renamed: ${summary.filesRenamed}, deleted: ${summary.filesDeleted}.`,
      )
    },
  })

  return () => {
    memoryDispose()
    graphDispose()
  }
}

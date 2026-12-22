/**
 * Human-facing `/memory` and `/index` slash commands registered on `ctx.commands`.
 * @module @deepseek-ai/dsh-forge-memory
 */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import {
  ProjectMemoryRepository,
  type MemoryCategory,
} from '@deepseek-ai/dsh-forge-memory-store'
import type { CleanupReport, ReconciliationReport } from './staleness.ts'

export interface ForgeCommandsBackend {
  search(
    rootDir: string,
    input: { query: string; category?: MemoryCategory; limit?: number; includeStale?: boolean },
  ): Promise<{
    items: ReadonlyArray<{
      id: string
      category: string
      title: string
      confidence: number
      updatedAt: number
      validityStatus: string
      stalenessState: string
      verifiedAsCurrent: boolean
      staleReason: string | null
      evidence: ReadonlyArray<{ sourceType: string; sourceRef: string; lineStart: number | null; lineEnd: number | null }>
    }>
    trace: { excludedStale: number; excludedInactive: number; estimatedMemoryTokens: number }
  }>
  forget(
    rootDir: string,
    input: { memoryId: string; reason: string; mode: 'invalidate' | 'delete' },
  ): Promise<{ memoryId: string; mode: 'invalidate' | 'delete'; changed: boolean }>
  reconcile(rootDir: string): Promise<ReconciliationReport>
  cleanup(rootDir: string, maxInactiveAgeDays?: number): Promise<CleanupReport>
}

interface CodeGraphServiceLike {
  indexProject(rootDir: string, options?: { forceFullReindex?: boolean }): Promise<{
    filesScanned: number
    filesAdded: number
    filesModified: number
    filesRenamed: number
    filesDeleted: number
    symbolsWritten: number
    relationshipsWritten: number
    durationMs: number
  }>
  getStats?(rootDir: string): Promise<{
    fileCount: number
    symbolCount: number
    relationshipCount: number
    lastIndexedAt: number | null
  }>
}

const SHELL_METACHAR_RE = /[;&|`$<>]/u
const VALID_CATEGORIES = new Set<MemoryCategory>(['semantic', 'decision', 'episodic'])

const MEMORY_USAGE = [
  'Usage:',
  '  /memory [status]                        Show project memory statistics',
  '  /memory list [semantic|decision|episodic]  List active project memories',
  '  /memory search <query> [--stale]        Hybrid FTS5 + depth-2 graph search',
  '  /memory show <id>                       Inspect full entry, provenance, and evidence',
  '  /memory stale                           List stale memories needing re-verification',
  '  /memory forget <id> [reason] [--delete] Invalidate (default) or delete memory',
  '  /memory reconcile                       Run Git diff, content-hash, and rename validation',
  '  /memory cleanup [--prune-days <n>]      Deduplicate active memories and prune aged inactive rows',
].join('\n')

const INDEX_USAGE = [
  'Usage:',
  '  /index [status]   Show code graph index status for the current workspace',
  '  /index run        Run incremental code graph indexing',
  '  /index full       Force full code graph re-index (cleans stale rows)',
].join('\n')

function tokenize(raw: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | '\'' | null = null
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i)
    if (quote !== null) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === '\'') {
      quote = ch
      continue
    }
    if (/\s/u.test(ch)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current) tokens.push(current)
  return tokens
}

function rejectShellInput(arg: string, label: string): string | null {
  if (SHELL_METACHAR_RE.test(arg) || /[\r\n\0]/u.test(arg)) {
    return `Rejected ${label}: shell metacharacters or control characters are not allowed.`
  }
  return null
}

function formatEvidence(
  items: ReadonlyArray<{ sourceType: string; sourceRef: string; lineStart: number | null; lineEnd: number | null }>,
): string {
  return items
    .map((ev) => {
      if (ev.sourceType === 'file' && ev.lineStart !== null) {
        const range = ev.lineEnd !== null && ev.lineEnd > ev.lineStart
          ? `${ev.lineStart}-${ev.lineEnd}`
          : String(ev.lineStart)
        return `${ev.sourceType}:${ev.sourceRef}:${range}`
      }
      return `${ev.sourceType}:${ev.sourceRef}`
    })
    .join(', ')
}

function resolveInvocationCwd(ctx: Context, invocation: CommandInvocation): string | null {
  return invocation.agent.session.header.cwd
    ?? ctx.get('workingDirectory')?.host(invocation.agent.session)?.cwd
    ?? null
}

async function handleMemoryCommand(
  ctx: Context,
  backend: ForgeCommandsBackend,
  invocation: CommandInvocation,
): Promise<CommandResult> {
  if (invocation.attachments.length > 0) {
    return { kind: 'error', text: '/memory does not accept attachments.' }
  }
  const cwd = resolveInvocationCwd(ctx, invocation)
  if (!cwd) {
    return { kind: 'error', text: 'No workspace directory is bound to this session.' }
  }

  const tokens = tokenize(invocation.rawInput)
  for (const tok of tokens) {
    const err = rejectShellInput(tok, 'argument')
    if (err) return { kind: 'error', text: err }
  }

  const sub = (tokens[0] ?? 'status').toLowerCase()
  const store = await ctx.forgeMemoryStore.openProject(cwd)
  const repo = new ProjectMemoryRepository(store)

  if (sub === 'help' || sub === '--help') {
    return { kind: 'success', text: MEMORY_USAGE }
  }

  if (sub === 'status') {
    const stats = repo.getMemoryStats()
    return {
      kind: 'success',
      text: [
        `FORGE Project Memory (${store.identity.displayName})`,
        `Total: ${stats.totalEntries} (active: ${stats.activeEntries}, stale: ${stats.staleEntries}, `
        + `superseded: ${stats.supersededEntries}, invalidated: ${stats.invalidatedEntries})`,
        `Categories: semantic=${stats.byCategory.semantic}, decision=${stats.byCategory.decision}, `
        + `episodic=${stats.byCategory.episodic}`,
        `Evidence records: ${stats.evidenceCount}`,
      ].join('\n'),
    }
  }

  if (sub === 'list') {
    const catArg = tokens[1]?.toLowerCase()
    if (catArg && !VALID_CATEGORIES.has(catArg as MemoryCategory)) {
      return { kind: 'error', text: `Invalid category "${catArg}". Expected: semantic, decision, episodic.` }
    }
    const items = repo.listMemories({
      validityStatus: 'active',
      ...(catArg ? { category: catArg as MemoryCategory } : {}),
      limit: 25,
    })
    if (items.length === 0) return { kind: 'success', text: 'No active project memories found.' }
    const lines = items.map(e =>
      `- [${e.category}] ${e.title} (id=${e.id}, ${e.validityStatus}/${e.stalenessState}, `
      + `conf=${e.confidence.toFixed(2)})\n  evidence: ${formatEvidence(e.evidence)}`,
    )
    return { kind: 'success', text: `Active project memories (${items.length}):\n${lines.join('\n')}` }
  }

  if (sub === 'stale') {
    const items = repo.listMemories({ validityStatus: 'active', stalenessState: 'stale', limit: 25 })
    if (items.length === 0) return { kind: 'success', text: 'No stale project memories found.' }
    const lines = items.map(e =>
      `- [${e.category}] ${e.title} (id=${e.id}) — reason: ${e.staleReason ?? 'unspecified'}\n`
      + `  evidence: ${formatEvidence(e.evidence)}`,
    )
    return { kind: 'success', text: `Stale project memories (${items.length}):\n${lines.join('\n')}` }
  }

  if (sub === 'show') {
    const id = tokens[1]
    if (!id) return { kind: 'error', text: 'Usage: /memory show <id>' }
    const entry = repo.getMemoryById(id)
    if (!entry) return { kind: 'error', text: `Memory entry "${id}" was not found in this project.` }
    return {
      kind: 'success',
      text: [
        `[${entry.category}] ${entry.title}`,
        `ID: ${entry.id}`,
        `Status: ${entry.validityStatus} / ${entry.stalenessState}`,
        ...(entry.staleReason ? [`Stale reason: ${entry.staleReason}`] : []),
        ...(entry.invalidatedReason ? [`Invalidated reason: ${entry.invalidatedReason}`] : []),
        `Confidence: ${entry.confidence.toFixed(2)}`,
        `Updated: ${new Date(entry.updatedAt).toISOString()}`,
        `Scope: ${entry.scopeKey}`,
        `Actor: ${entry.provenance.actor}`,
        `Content: ${entry.content}`,
        `Evidence: ${formatEvidence(entry.evidence)}`,
      ].join('\n'),
    }
  }

  if (sub === 'search') {
    const includeStale = tokens.includes('--stale')
    const query = tokens.slice(1).filter(t => t !== '--stale').join(' ').trim()
    if (!query) return { kind: 'error', text: 'Usage: /memory search <query> [--stale]' }
    const res = await backend.search(cwd, { query, includeStale, limit: 10 })
    if (res.items.length === 0) {
      return {
        kind: 'success',
        text: `No matching memories (excludedStale=${res.trace.excludedStale}, excludedInactive=${res.trace.excludedInactive}).`,
      }
    }
    const lines = res.items.map((item) => {
      const warn = item.verifiedAsCurrent ? '' : ' [UNVERIFIED/STALE]'
      return `- [${item.category}] ${item.title}${warn} (id=${item.id}, conf=${item.confidence.toFixed(2)})\n`
        + `  evidence: ${formatEvidence(item.evidence)}`
    })
    return {
      kind: 'success',
      text: `Found ${res.items.length} memory result(s) (tokens~${res.trace.estimatedMemoryTokens}):\n${lines.join('\n')}`,
    }
  }

  if (sub === 'forget') {
    const id = tokens[1]
    if (!id) return { kind: 'error', text: 'Usage: /memory forget <id> [reason] [--delete]' }
    const isDelete = tokens.includes('--delete')
    const reason = tokens.slice(2).filter(t => t !== '--delete').join(' ').trim() || 'Forgotten via /memory command'
    try {
      const res = await backend.forget(cwd, {
        memoryId: id,
        reason,
        mode: isDelete ? 'delete' : 'invalidate',
      })
      return {
        kind: 'success',
        text: res.mode === 'delete'
          ? `Permanently deleted memory "${res.memoryId}".`
          : `Invalidated memory "${res.memoryId}" (${reason}).`,
      }
    } catch (error: unknown) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
    }
  }

  if (sub === 'reconcile') {
    const report = await backend.reconcile(cwd)
    return {
      kind: 'success',
      text: [
        `Reconciled ${report.checkedEntries} active memory entries (gitDiff=${report.gitDiffAvailable}).`,
        `Marked stale: ${report.markedStale}, re-verified fresh: ${report.markedFresh}, `
        + `invalidated deleted: ${report.invalidatedDeleted}, renames migrated: ${report.renamesMigrated}.`,
      ].join('\n'),
    }
  }

  if (sub === 'cleanup') {
    const pruneIdx = tokens.indexOf('--prune-days')
    const pruneDays = pruneIdx >= 0 ? Number(tokens[pruneIdx + 1]) : 30
    if (!Number.isFinite(pruneDays) || pruneDays < 0) {
      return { kind: 'error', text: '--prune-days must be a non-negative integer.' }
    }
    const report = await backend.cleanup(cwd, Math.trunc(pruneDays))
    return {
      kind: 'success',
      text: `Cleanup complete: duplicatesMerged=${report.duplicatesMerged}, entriesSuperseded=${report.entriesSuperseded}, `
        + `evidencePreserved=${report.evidencePreserved}, inactivePruned=${report.inactivePruned}.`,
    }
  }

  return { kind: 'error', text: `Unknown /memory subcommand "${sub}".\n${MEMORY_USAGE}` }
}

async function handleIndexCommand(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  if (invocation.attachments.length > 0) {
    return { kind: 'error', text: '/index does not accept attachments.' }
  }
  const cwd = resolveInvocationCwd(ctx, invocation)
  if (!cwd) {
    return { kind: 'error', text: 'No workspace directory is bound to this session.' }
  }
  const tokens = tokenize(invocation.rawInput)
  for (const tok of tokens) {
    const err = rejectShellInput(tok, 'argument')
    if (err) return { kind: 'error', text: err }
  }
  const sub = (tokens[0] ?? 'status').toLowerCase()
  if (sub === 'help' || sub === '--help') {
    return { kind: 'success', text: INDEX_USAGE }
  }

  const graph = ctx.get('forgeCodeGraph') as CodeGraphServiceLike | undefined
  if (!graph) {
    return { kind: 'error', text: 'Code Graph service (@deepseek-ai/dsh-forge-code-graph) is not active in this profile.' }
  }

  if (sub === 'status') {
    const store = await ctx.forgeMemoryStore.openProject(cwd)
    const stats = store.getStats()
    return {
      kind: 'success',
      text: [
        `FORGE Code Graph (${store.identity.displayName})`,
        `Files: ${stats.fileCount}, Symbols: ${stats.symbolCount}, Relationships: ${stats.relationshipCount}`,
        `Last indexed: ${stats.lastIndexedAt ? new Date(stats.lastIndexedAt).toISOString() : 'never'}`,
      ].join('\n'),
    }
  }

  if (sub === 'run' || sub === 'full') {
    const summary = await graph.indexProject(cwd, sub === 'full' ? { forceFullReindex: true } : undefined)
    return {
      kind: 'success',
      text: [
        `Index ${sub === 'full' ? 'full re-index' : 'update'} complete in ${summary.durationMs}ms.`,
        `Scanned: ${summary.filesScanned}, added: ${summary.filesAdded}, modified: ${summary.filesModified}, `
        + `renamed: ${summary.filesRenamed}, deleted: ${summary.filesDeleted}.`,
        `Symbols written: ${summary.symbolsWritten}, relationships written: ${summary.relationshipsWritten}.`,
      ].join('\n'),
    }
  }

  return { kind: 'error', text: `Unknown /index subcommand "${sub}".\n${INDEX_USAGE}` }
}

/**
 * Register `/memory` and `/index` slash commands when `ctx.commands` is mounted.
 */
export function registerMemoryCommands(ctx: Context, backend: ForgeCommandsBackend): void {
  ctx.inject(['commands'], (cmdCtx) => {
    const disposeMemory = cmdCtx.commands.register({
      definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-forge-memory/memory'),
      name: 'memory',
      description: 'Inspect, search, reconcile, clean up, or forget persistent project memories.',
      handler: invocation => handleMemoryCommand(cmdCtx, backend, invocation),
    })
    const disposeIndex = cmdCtx.commands.register({
      definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-forge-memory/index'),
      name: 'index',
      description: 'Inspect or run FORGE Code Graph indexing for the current workspace.',
      handler: invocation => handleIndexCommand(cmdCtx, invocation),
    })
    cmdCtx.effect(() => () => {
      disposeMemory()
      disposeIndex()
    }, 'forge-memory.commands')
  })
}

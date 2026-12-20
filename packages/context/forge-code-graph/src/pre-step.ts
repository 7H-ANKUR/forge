/**
 * Bounded `agent/pre-step` Code Graph context contributor.
 * Coexists cleanly alongside `@deepseek-ai/dsh-forge-skills` without overwriting messages
 * or altering `decision.startsRequestSeries`.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { ProjectMemoryStore } from '@deepseek-ai/dsh-forge-memory-store'
import { GraphQueryEngine } from './query/graph-queries.ts'
import { redactSourceSecrets } from './scanner/secrets.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'forge-code-graph-context': {
      readonly kind: 'forge-code-graph-context'
      readonly projectId: string
      readonly fileCount: number
      readonly symbolCount: number
    }
  }
}

export interface CodeGraphPreStepProvider {
  getPreStepStore(rootDir: string, signal?: AbortSignal): Promise<ProjectMemoryStore | null>
}

const DEFAULT_MAX_CONTEXT_CHARS = 2200

const STOP_WORDS = new Set([
  'about',
  'after',
  'before',
  'build',
  'check',
  'create',
  'debug',
  'does',
  'explain',
  'file',
  'files',
  'find',
  'from',
  'have',
  'help',
  'here',
  'into',
  'make',
  'please',
  'show',
  'that',
  'this',
  'understand',
  'what',
  'where',
  'which',
  'with',
  'would',
  'your',
])

function extractPromptText(messages: readonly UserMessage[]): string {
  const parts: string[] = []
  for (const msg of messages) {
    if ((msg.source as { kind?: unknown } | undefined)?.kind !== 'user') continue
    for (const block of msg.content) {
      if (block.type === 'text' && block.text.trim().length > 0) {
        parts.push(block.text.trim())
      }
    }
  }
  return parts.join('\n')
}

function extractCandidateQueryTerms(query: string): string[] {
  const tokens = query.match(/[A-Za-z_][A-Za-z0-9_./-]{2,}/g) ?? []
  const unique: string[] = []
  for (const raw of tokens) {
    const clean = raw.replace(/^\//, '')
    if (clean.length < 3 || STOP_WORDS.has(clean.toLowerCase())) continue
    if (!unique.includes(clean)) unique.push(clean)
    if (unique.length >= 6) break
  }
  return unique
}

/**
 * Format bounded `<forge_code_context>` text strictly capped under `maxChars` (~600 tokens).
 */
export function formatBoundedGraphContext(
  store: ProjectMemoryStore,
  query: string,
  maxChars: number = DEFAULT_MAX_CONTEXT_CHARS,
): string | null {
  const queries = new GraphQueryEngine(store)
  const summary = queries.architectureSummary()
  if (summary.fileCount === 0) return null

  const lines: string[] = [
    '<forge_code_context>',
    `Code Graph (${summary.fileCount} files, ${summary.symbolCount} symbols, ${summary.relationshipCount} edges):`,
  ]

  if (summary.topDirectories.length > 0) {
    const dirs = summary.topDirectories
      .slice(0, 5)
      .map(d => `${d.moduleDirectory}(${d.fileCount}f/${d.symbolCount}s)`)
      .join(', ')
    lines.push(`Modules: ${dirs}`)
  }

  const terms = extractCandidateQueryTerms(query)
  const matchedLines: string[] = []
  const seenKeys = new Set<string>()
  for (const term of terms) {
    const hits = queries.findSymbols({ query: term, limit: 4 })
    for (const hit of hits) {
      const key = `${hit.relativePath}:${hit.qualifiedName}`
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      matchedLines.push(`- ${hit.symbolType} ${hit.qualifiedName} @ ${hit.relativePath}:${hit.startLine}`)
      if (matchedLines.length >= 6) break
    }
    if (matchedLines.length >= 6) break
  }

  if (matchedLines.length > 0) {
    lines.push('Relevant symbols:', ...matchedLines)
  } else if (summary.hubFiles.length > 0) {
    lines.push(
      'Hub files:',
      ...summary.hubFiles.slice(0, 4).map(h => `- ${h.relativePath} (${h.symbolCount} symbols, deg=${h.inDegree + h.outDegree})`),
    )
  }

  lines.push('Tools available: graph_find, graph_deps, graph_impact.')
  lines.push('</forge_code_context>')

  const text = redactSourceSecrets(lines.join('\n'))
  if (text.length <= maxChars) return text

  const closeTag = '\n</forge_code_context>'
  return `${text.slice(0, Math.max(80, maxChars - closeTag.length - 3))}...${closeTag}`
}

function resolveAgentCwd(ctx: Context, agent: Agent): string | undefined {
  if (agent.session.header.cwd) return agent.session.header.cwd
  const wd = ctx.get('workingDirectory')
  return wd ? wd.host(agent.session)?.cwd : undefined
}

/**
 * Subscribe to `agent/pre-step` waterfall hook to inject bounded code-graph context
 * without clobbering `forge-skills` or upstream messages.
 */
export function registerCodeGraphPreStep(
  ctx: Context,
  provider: CodeGraphPreStepProvider,
  options?: { maxContextChars?: number },
): () => void {
  const maxChars = options?.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS
  const lastInjectedKeyBySession = new Map<Agent['id'], string>()

  const disposeHook = ctx.on('agent/pre-step', async ({ agent, signal }, next): Promise<PreStepDecision> => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    if (signal.aborted) return decision

    const query = extractPromptText(decision.messages)
    if (!query) return decision

    const cwd = resolveAgentCwd(ctx, agent)
    if (!cwd) return decision

    const store = await provider.getPreStepStore(cwd, signal).catch(() => null)
    if (!store) return decision
    signal.throwIfAborted()

    const stats = store.getStats()
    if (stats.fileCount === 0) return decision

    const termSig = extractCandidateQueryTerms(query).join(',')
    const cacheKey = `${store.identity.projectId}:${stats.lastIndexedAt ?? 0}:${termSig}`
    if (lastInjectedKeyBySession.get(agent.id) === cacheKey) {
      return decision
    }

    const contextText = formatBoundedGraphContext(store, query, maxChars)
    if (!contextText) return decision

    lastInjectedKeyBySession.set(agent.id, cacheKey)
    const graphMessage = createUserMessage({
      content: [{ type: 'text', text: contextText }],
      source: {
        kind: 'forge-code-graph-context',
        projectId: store.identity.projectId,
        fileCount: stats.fileCount,
        symbolCount: stats.symbolCount,
      },
    })

    return {
      ...decision,
      messages: [...decision.messages, graphMessage],
    }
  })

  const disposeSessionCleanup = ctx.on('agent/disposed', ({ agent }) => {
    lastInjectedKeyBySession.delete(agent.id)
  })

  return () => {
    disposeHook()
    disposeSessionCleanup()
    lastInjectedKeyBySession.clear()
  }
}

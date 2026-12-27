/**
 * Bounded `agent/pre-step` persistent memory injection and session retrieval tracking.
 * Coexists cleanly alongside Phase 3 Skills (`forge-skills`) and Phase 4 Code Graph (`forge-code-graph`).
 * @module @deepseek-ai/dsh-forge-memory
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { redactMemorySecrets } from './secrets.ts'
import type {
  MemorySearchResultDto,
  MemorySettingsDto,
  SessionMemoryStateDto,
} from './types.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'forge-memory-context': {
      readonly kind: 'forge-memory-context'
      readonly memoryIds: readonly string[]
      readonly tokenBudgetUsed: number
    }
  }
}

export interface MemoryPreStepBackend {
  getSettings(projectRoot: string): Promise<MemorySettingsDto>
  search(projectRoot: string, query: string): Promise<MemorySearchResultDto>
}

export interface PreStepMemoryTracker {
  getSessionState(sessionId: string): SessionMemoryStateDto
  dispose(): void
}

function extractUserQuery(messages: readonly UserMessage[]): string {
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

function resolveAgentCwd(ctx: Context, agent: Agent): string | undefined {
  if (agent.session.header.cwd) return agent.session.header.cwd
  const wd = ctx.get('workingDirectory')
  return wd ? wd.host(agent.session)?.cwd : undefined
}

function formatMemoryBlock(result: MemorySearchResultDto): string {
  const lines: string[] = [
    '<forge_project_memory>',
    `Project Memory (${result.hits.length} matched, ~${result.tokenBudgetUsed}/${result.tokenBudgetLimit} tokens):`,
  ]
  for (const hit of result.hits) {
    const primary = hit.memory.primaryEvidence
    const ev = primary?.verified
      ? ` [evidence: ${primary.sourceType}:${primary.reference}]`
      : primary?.sourceType === 'user'
        ? ' [unverified: user]'
        : ' [unverified]'
    const staleFlag = hit.memory.validityStatus === 'stale' ? ' [STALE]' : ''
    lines.push(
      `- (${hit.memory.memoryType}${staleFlag}) ${redactMemorySecrets(hit.memory.title)}: ${redactMemorySecrets(hit.memory.summary)}${ev}`,
    )
  }
  lines.push('Tools available: memory_remember, memory_search, memory_forget.')
  lines.push('</forge_project_memory>')
  return lines.join('\n')
}

/**
 * Subscribe to `agent/pre-step` without disturbing upstream or sibling FORGE plugins.
 */
export function registerForgeMemoryPreStep(
  ctx: Context,
  backend: MemoryPreStepBackend,
  onUpdated: () => void,
): PreStepMemoryTracker {
  const sessionStates = new Map<string, SessionMemoryStateDto>()
  const lastCacheKeyBySession = new Map<SessionId, string>()

  const disposeHook = ctx.on('agent/pre-step', async ({ agent, signal }, next): Promise<PreStepDecision> => {
    const decision = await next()
    if (decision.kind === 'reject') return decision
    if (signal.aborted) return decision

    const query = extractUserQuery(decision.messages)
    if (!query) return decision

    const cwd = resolveAgentCwd(ctx, agent)
    if (!cwd) return decision

    const settings = await backend.getSettings(cwd).catch(() => null)
    if (!settings || !settings.enableRetrieval) {
      sessionStates.set(agent.id, {
        sessionId: agent.id,
        projectRoot: cwd,
        retrievalEnabled: settings?.enableRetrieval ?? false,
        tokenBudgetLimit: settings?.tokenBudget ?? 1200,
        tokenBudgetUsed: 0,
        lastQuery: query,
        lastUpdatedAt: Date.now(),
        memories: [],
      })
      return decision
    }

    const result = await backend.search(cwd, query).catch(() => null)
    signal.throwIfAborted()
    if (!result) return decision

    sessionStates.set(agent.id, {
      sessionId: agent.id,
      projectRoot: cwd,
      retrievalEnabled: true,
      tokenBudgetLimit: result.tokenBudgetLimit,
      tokenBudgetUsed: result.tokenBudgetUsed,
      lastQuery: query,
      lastUpdatedAt: Date.now(),
      memories: result.hits.map(hit => ({
        id: hit.memory.id,
        title: hit.memory.title,
        memoryType: hit.memory.memoryType,
        validityStatus: hit.memory.validityStatus,
        score: hit.score,
        sourceType: hit.memory.sourceType,
      })),
    })

    if (result.hits.length === 0) return decision

    const key = `${cwd}:${result.hits.map(h => `${h.memory.id}@${h.memory.updatedAt}`).join(',')}`
    if (lastCacheKeyBySession.get(agent.id) === key) {
      return decision
    }
    lastCacheKeyBySession.set(agent.id, key)
    onUpdated()

    const memoryMessage = createUserMessage({
      content: [{ type: 'text', text: formatMemoryBlock(result) }],
      source: {
        kind: 'forge-memory-context',
        memoryIds: result.hits.map(h => h.memory.id),
        tokenBudgetUsed: result.tokenBudgetUsed,
      },
    })

    return {
      ...decision,
      messages: [...decision.messages, memoryMessage],
    }
  })

  const disposeCleanup = ctx.on('agent/disposed', ({ agent }) => {
    lastCacheKeyBySession.delete(agent.id)
    sessionStates.delete(agent.id)
  })

  return {
    getSessionState(sessionId: string): SessionMemoryStateDto {
      return sessionStates.get(sessionId) ?? {
        sessionId,
        projectRoot: null,
        retrievalEnabled: true,
        tokenBudgetLimit: 1200,
        tokenBudgetUsed: 0,
        lastQuery: null,
        lastUpdatedAt: null,
        memories: [],
      }
    },
    dispose(): void {
      disposeHook()
      disposeCleanup()
      lastCacheKeyBySession.clear()
      sessionStates.clear()
    },
  }
}

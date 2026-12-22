/**
 * Deterministic `agent/turn-stopping` episodic memory recorder.
 * Accumulates committed session events incrementally (avoiding deprecated full-session
 * snapshots and using zero LLM calls) and never throws into the turn-closing boundary.
 * @module @deepseek-ai/dsh-forge-memory
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { scanMemoryTextForSecrets } from '@deepseek-ai/dsh-forge-memory-store'

export interface TurnEpisodePayload {
  readonly rootDir: string
  readonly agentId: string
  readonly turn: number
  readonly title: string
  readonly content: string
  readonly summary: string
  readonly eventRef: string
  readonly toolNames: readonly string[]
  readonly excerpt: string
}

export interface TurnEpisodeWriter {
  recordEpisode(episode: TurnEpisodePayload): Promise<void>
}

interface TurnAccumulator {
  userText: string
  assistantText: string
  toolNames: string[]
  toolErrors: number
}

function createAccumulator(): TurnAccumulator {
  return {
    userText: '',
    assistantText: '',
    toolNames: [],
    toolErrors: 0,
  }
}

function truncateLine(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(10, maxChars - 3))}...`
}

function safeScrubForEpisode(text: string): string {
  return scanMemoryTextForSecrets(text, 'episode').length > 0 ? '[REDACTED_SENSITIVE_CONTENT]' : text
}

/**
 * Format a deterministic episodic memory payload from accumulated turn events.
 * Uses zero LLM calls.
 */
export function buildTurnEpisodeFromSummary(
  agentId: string,
  turn: number,
  rootDir: string,
  acc: TurnAccumulator,
): TurnEpisodePayload | null {
  if (!acc.userText && acc.toolNames.length === 0 && !acc.assistantText) return null

  const cleanUser = safeScrubForEpisode(truncateLine(acc.userText || 'task', 160))
  const cleanAssistant = safeScrubForEpisode(truncateLine(acc.assistantText || 'completed', 220))
  const toolPart = acc.toolNames.length > 0
    ? `Tools: ${acc.toolNames.slice(0, 8).join(', ')}${acc.toolErrors > 0 ? ` (${acc.toolErrors} error)` : ''}.`
    : 'Tools: none.'

  const title = `Turn ${turn}: ${truncateLine(cleanUser, 72)}`
  const summary = truncateLine(`${cleanUser} -> ${cleanAssistant}`, 240)
  const content = `Turn ${turn} prompt: ${cleanUser}\n${toolPart}\nOutcome: ${cleanAssistant}`
  const eventRef = `session:${agentId}/turn:${turn}`
  const excerpt = truncateLine(
    `user="${cleanUser}" tools=[${acc.toolNames.slice(0, 6).join(',')}] errors=${acc.toolErrors}`,
    280,
  )

  return {
    rootDir,
    agentId,
    turn,
    title,
    content,
    summary,
    eventRef,
    toolNames: [...acc.toolNames],
    excerpt,
  }
}

function resolveAgentCwd(ctx: Context, agent: Agent): string | undefined {
  if (agent.session.header.cwd) return agent.session.header.cwd
  const wd = ctx.get('workingDirectory')
  return wd ? wd.host(agent.session)?.cwd : undefined
}

/**
 * Subscribe to `session/event` and `agent/turn-stopping` to persist one deterministic
 * episodic memory per completed turn without blocking or failing turn closure.
 */
export function registerTurnEpisodeRecorder(ctx: Context, writer: TurnEpisodeWriter): () => void {
  const activeBySession = new Map<string, TurnAccumulator>()

  const getAcc = (sessionId: string): TurnAccumulator => {
    let acc = activeBySession.get(sessionId)
    if (!acc) {
      acc = createAccumulator()
      activeBySession.set(sessionId, acc)
    }
    return acc
  }

  const disposeEvent = ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') {
      activeBySession.set(session.id, createAccumulator())
      return
    }
    if (event.type === 'user/message') {
      const src = (event.data.source as { kind?: unknown } | undefined)?.kind
      if (src !== 'user') return
      const text = event.data.content
        .flatMap(b => (b.type === 'text' ? [b.text] : []))
        .join(' ')
        .trim()
      if (text) getAcc(session.id).userText = text
      return
    }
    if (event.type === 'assistant/message') {
      const text = event.data.message.content
        .flatMap(b => (b.type === 'text' ? [b.text] : []))
        .join(' ')
        .trim()
      if (text) getAcc(session.id).assistantText = text
      return
    }
    if (event.type === 'tool/call') {
      const acc = getAcc(session.id)
      if (event.data.name && !acc.toolNames.includes(event.data.name)) {
        acc.toolNames.push(event.data.name)
      }
      return
    }
    if (event.type === 'tool/result') {
      if (event.data.message.isError) {
        getAcc(session.id).toolErrors += 1
      }
    }
  })

  const disposeStop = ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
    const acc = activeBySession.get(agent.id)
    activeBySession.delete(agent.id)
    if (signal.aborted || !acc) return
    const cwd = resolveAgentCwd(ctx, agent)
    if (!cwd) return
    const episode = buildTurnEpisodeFromSummary(agent.id, turn, cwd, acc)
    if (!episode) return
    try {
      await writer.recordEpisode(episode)
    } catch {
      // Never throw out of agent/turn-stopping: episodic persistence is best-effort and fail-open.
    }
  })

  const disposeCleanup = ctx.on('agent/disposed', ({ agent }) => {
    activeBySession.delete(agent.id)
  })

  return () => {
    disposeEvent()
    disposeStop()
    disposeCleanup()
    activeBySession.clear()
  }
}

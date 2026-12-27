/**
 * Model-facing persistent memory tools: `memory_remember`, `memory_search`, `memory_forget`.
 * @module @deepseek-ai/dsh-forge-memory
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-working-directory'
import { ToolArgsError, defineTool } from '@deepseek-ai/dsh-tools'
import { redactMemorySecrets } from './secrets.ts'
import type {
  MemorySearchResultDto,
  MemorySourceType,
  MemoryType,
  RememberEvidenceInputDto,
  RememberMemoryInputDto,
  RememberMemoryResultDto,
} from './types.ts'

export interface MemoryToolsBackend {
  remember(projectRoot: string, input: RememberMemoryInputDto): Promise<RememberMemoryResultDto>
  search(projectRoot: string, query: string, limit?: number): Promise<MemorySearchResultDto>
  forget(projectRoot: string, memoryId: string): Promise<boolean>
}

const VALID_MEMORY_TYPES = new Set<MemoryType>(['semantic', 'decision', 'episode'])
const VALID_SOURCE_TYPES = new Set<MemorySourceType>(['file', 'commit', 'event', 'user'])

async function resolveSessionWorkspace(
  ctx: Context,
  agent: { session: unknown } | undefined,
  signal: AbortSignal,
): Promise<string> {
  if (!agent) {
    throw new ToolArgsError(['Project memory tools require an active agent session workspace'])
  }
  const cwd = await ctx.workingDirectory.ensure(agent as Parameters<Context['workingDirectory']['ensure']>[0], signal)
  if (!cwd) {
    throw new ToolArgsError(['Project memory tools require a valid session working directory'])
  }
  return cwd
}

function parseStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => item.trim())
}

function parseEvidenceList(raw: unknown): RememberEvidenceInputDto[] {
  if (!Array.isArray(raw)) return []
  const out: RememberEvidenceInputDto[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const obj = entry as {
      source_type?: unknown
      sourceType?: unknown
      reference?: unknown
      line_start?: unknown
      line_end?: unknown
      excerpt?: unknown
    }
    const rawType = typeof obj.source_type === 'string' ? obj.source_type : obj.sourceType
    const ref = typeof obj.reference === 'string' ? obj.reference.trim() : ''
    if (typeof rawType !== 'string' || !VALID_SOURCE_TYPES.has(rawType as MemorySourceType) || !ref) continue
    out.push({
      sourceType: rawType as MemorySourceType,
      reference: ref,
      ...(typeof obj.line_start === 'number' ? { lineStart: Math.trunc(obj.line_start) } : {}),
      ...(typeof obj.line_end === 'number' ? { lineEnd: Math.trunc(obj.line_end) } : {}),
      ...(typeof obj.excerpt === 'string' ? { excerpt: obj.excerpt } : {}),
    })
  }
  return out
}

/** Register `memory_remember`, `memory_search`, and `memory_forget` on `ctx.tools`. */
export function registerForgeMemoryTools(ctx: Context, backend: MemoryToolsBackend): () => void {
  const disposers: Array<() => void> = []

  const rememberTool = defineTool({
    name: 'memory_remember',
    description:
      'Persist a verified project memory (semantic fact, architectural decision, or development episode) into the active project memory store. Attach real file/commit/event evidence whenever possible; unverified claims are marked needs_verification.',
    parameters: {
      memory_type: {
        type: 'string',
        required: true,
        description: 'Memory category: semantic, decision, or episode.',
      },
      title: {
        type: 'string',
        required: true,
        description: 'Concise summary title.',
      },
      content: {
        type: 'string',
        required: true,
        description: 'Detailed factual memory text (secrets are automatically scrubbed).',
      },
      rationale: {
        type: 'string',
        description: 'Optional reason why a decision or change was made.',
      },
      alternatives: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional alternatives considered (for decision memories).',
      },
      tradeoffs: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional known trade-offs (for decision memories).',
      },
      related_files: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional workspace-relative file paths connected to this memory.',
      },
      related_symbols: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional code symbol names connected to this memory.',
      },
      evidence: {
        type: 'array',
        description: 'Optional supporting evidence objects ({ source_type, reference, line_start?, line_end?, excerpt? }).',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            source_type: { type: 'string', required: true },
            reference: { type: 'string', required: true },
            line_start: { type: 'number' },
            line_end: { type: 'number' },
            excerpt: { type: 'string' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', required: true },
          memoryType: { type: 'string', required: true },
          title: { type: 'string', required: true },
          validityStatus: { type: 'string', required: true },
          deduplicated: { type: 'boolean', required: true },
          evidenceCount: { type: 'integer', required: true },
          rejectedEvidence: { type: 'array', items: { type: 'string' }, required: true },
        },
      },
      render: (_args, value) => {
        const statusWord = value.deduplicated ? 'Updated existing' : 'Saved'
        const warn = value.rejectedEvidence.length > 0
          ? `\nUnverified/rejected evidence:\n${value.rejectedEvidence.map(r => `- ${r}`).join('\n')}`
          : ''
        return [{
          type: 'text',
          text: `${statusWord} ${value.memoryType} memory "${value.title}" (${value.id}) — status: ${value.validityStatus}, evidence: ${value.evidenceCount}.${warn}`,
        }]
      },
    },
    timeoutMs: 20_000,
    async execute(raw, exec) {
      const obj = raw as Record<string, unknown>
      const memType = typeof obj['memory_type'] === 'string' ? obj['memory_type'].trim() : ''
      const title = typeof obj['title'] === 'string' ? obj['title'].trim() : ''
      const content = typeof obj['content'] === 'string' ? obj['content'].trim() : ''
      if (!VALID_MEMORY_TYPES.has(memType as MemoryType)) {
        throw new ToolArgsError(['memory_type must be one of: semantic, decision, episode'])
      }
      if (!title) throw new ToolArgsError(['title must be a non-empty string'])
      if (!content) throw new ToolArgsError(['content must be a non-empty string'])

      const rootDir = await resolveSessionWorkspace(ctx, exec.agent, exec.signal)
      const res = await backend.remember(rootDir, {
        memoryType: memType as MemoryType,
        title,
        content,
        ...(typeof obj['rationale'] === 'string' ? { rationale: obj['rationale'] } : {}),
        alternatives: parseStringList(obj['alternatives']),
        tradeoffs: parseStringList(obj['tradeoffs']),
        relatedFiles: parseStringList(obj['related_files']),
        relatedSymbols: parseStringList(obj['related_symbols']),
        ...(exec.agent ? { sessionId: exec.agent.id } : {}),
        evidence: parseEvidenceList(obj['evidence']),
      })

      return {
        id: res.memory.id,
        memoryType: res.memory.memoryType,
        title: redactMemorySecrets(res.memory.title),
        validityStatus: res.memory.validityStatus,
        deduplicated: res.deduplicated,
        evidenceCount: res.memory.evidenceCount,
        rejectedEvidence: [...res.rejectedEvidence],
      }
    },
  })

  const searchTool = defineTool({
    name: 'memory_search',
    description:
      'Search persistent project memories (decisions, conventions, solved issues, episodes) using hybrid FTS5 + depth-2 code graph proximity retrieval within a bounded token budget.',
    parameters: {
      query: { type: 'string', required: true, description: 'Natural-language search query.' },
      limit: { type: 'number', description: 'Maximum memories to return (1-25, default 8).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', required: true },
          totalCandidates: { type: 'integer', required: true },
          tokenBudgetUsed: { type: 'integer', required: true },
          tokenBudgetLimit: { type: 'integer', required: true },
          hits: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                memoryType: { type: 'string', required: true },
                title: { type: 'string', required: true },
                summary: { type: 'string', required: true },
                validityStatus: { type: 'string', required: true },
                confidence: { type: 'number', required: true },
                score: { type: 'number', required: true },
                evidenceRef: { type: 'string', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        if (value.hits.length === 0) {
          return [{ type: 'text', text: `No persistent project memories matched "${value.query}".` }]
        }
        const lines = value.hits.map(hit =>
          `- [${hit.memoryType} | ${hit.validityStatus} | score=${hit.score.toFixed(2)}] ${hit.title} (${hit.id})\n  ${hit.summary}${hit.evidenceRef ? `\n  Evidence: ${hit.evidenceRef}` : ''}`,
        )
        return [{
          type: 'text',
          text: `Found ${value.hits.length}/${value.totalCandidates} memories (${value.tokenBudgetUsed}/${value.tokenBudgetLimit} est. tokens):\n${lines.join('\n')}`,
        }]
      },
    },
    timeoutMs: 20_000,
    async execute(raw, exec) {
      const obj = raw as { query?: unknown; limit?: unknown }
      const query = typeof obj.query === 'string' ? obj.query.trim() : ''
      if (!query) throw new ToolArgsError(['query must be a non-empty string'])
      const limit = typeof obj.limit === 'number' && Number.isFinite(obj.limit) ? Math.trunc(obj.limit) : undefined

      const rootDir = await resolveSessionWorkspace(ctx, exec.agent, exec.signal)
      const res = await backend.search(rootDir, query, limit)
      return {
        query: res.query,
        totalCandidates: res.totalCandidates,
        tokenBudgetUsed: res.tokenBudgetUsed,
        tokenBudgetLimit: res.tokenBudgetLimit,
        hits: res.hits.map(h => ({
          id: h.memory.id,
          memoryType: h.memory.memoryType,
          title: redactMemorySecrets(h.memory.title),
          summary: redactMemorySecrets(h.memory.summary),
          validityStatus: h.memory.validityStatus,
          confidence: Number(h.memory.confidence.toFixed(2)),
          score: Number(h.score.toFixed(3)),
          evidenceRef: h.memory.primaryEvidence ? `${h.memory.primaryEvidence.sourceType}: ${h.memory.primaryEvidence.reference}` : 'none',
        })),
      }
    },
  })

  const forgetTool = defineTool({
    name: 'memory_forget',
    description: 'Permanently remove one outdated or unwanted persistent memory from the active project store by ID.',
    parameters: {
      memory_id: { type: 'string', required: true, description: 'ID of the memory to forget (e.g. mem:...).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          memoryId: { type: 'string', required: true },
          deleted: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.deleted
          ? `Forgot persistent memory ${value.memoryId}.`
          : `Memory ${value.memoryId} was not found in this project.`,
      }],
    },
    timeoutMs: 20_000,
    async execute(raw, exec) {
      const obj = raw as { memory_id?: unknown }
      const memoryId = typeof obj.memory_id === 'string' ? obj.memory_id.trim() : ''
      if (!memoryId) throw new ToolArgsError(['memory_id must be a non-empty string'])
      const rootDir = await resolveSessionWorkspace(ctx, exec.agent, exec.signal)
      const deleted = await backend.forget(rootDir, memoryId)
      return { memoryId, deleted }
    },
  })

  disposers.push(ctx.tools.register(rememberTool))
  disposers.push(ctx.tools.register(searchTool))
  disposers.push(ctx.tools.register(forgetTool))

  return () => {
    for (const dispose of disposers) {
      dispose()
    }
  }
}

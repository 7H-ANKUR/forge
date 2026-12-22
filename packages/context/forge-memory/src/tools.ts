/**
 * Model-facing persistent project memory tools:
 * - `memory_remember` (evidence-backed writes with duplicate detection)
 * - `memory_search` (deterministic hybrid FTS5 + depth-2 graph retrieval)
 * - `memory_forget` (auditable invalidation or permanent deletion)
 * @module @deepseek-ai/dsh-forge-memory
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-working-directory'
import { ToolArgsError, defineTool } from '@deepseek-ai/dsh-tools'
import {
  DEFAULT_MEMORY_TOKEN_BUDGET,
  MAX_HYBRID_GRAPH_DEPTH,
  type HybridMemoryRetrievalResult,
  type MemoryCategory,
  type MemoryEvidenceInput,
  type MemoryEvidenceRecord,
  type MemoryEvidenceSourceType,
  type RecordMemoryResult,
} from '@deepseek-ai/dsh-forge-memory-store'
import { assertNoPolicyOverride } from './policy.ts'

export interface ForgeMemoryToolsBackend {
  remember(
    rootDir: string,
    agentId: string,
    turn: number | null,
    input: {
      category: MemoryCategory
      title: string
      content: string
      summary?: string
      scopeKey?: string
      confidence?: number
      tags?: string[]
      evidence: MemoryEvidenceInput[]
      mergeEvidenceOnDuplicate?: boolean
    },
  ): Promise<RecordMemoryResult>
  search(
    rootDir: string,
    input: {
      query: string
      category?: MemoryCategory
      seedFiles?: string[]
      seedSymbols?: string[]
      maxGraphDepth?: number
      limit?: number
      minConfidence?: number
      includeStale?: boolean
      memoryTokenBudget?: number
    },
  ): Promise<HybridMemoryRetrievalResult>
  forget(
    rootDir: string,
    input: {
      memoryId: string
      reason: string
      mode: 'invalidate' | 'delete'
    },
  ): Promise<{ memoryId: string; mode: 'invalidate' | 'delete'; changed: boolean; validityStatus?: string }>
}

const VALID_CATEGORIES = new Set<MemoryCategory>(['semantic', 'decision', 'episodic'])
const VALID_SOURCE_TYPES = new Set<MemoryEvidenceSourceType>(['file', 'commit', 'event', 'user'])

const EVIDENCE_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sourceType: { type: 'string', enum: ['file', 'commit', 'event', 'user'], required: true },
    sourceRef: { type: 'string', required: true },
    excerpt: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
    lineStart: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
    lineEnd: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
  },
} as const

function projectEvidence(items: readonly MemoryEvidenceRecord[]) {
  return items.map(ev => ({
    sourceType: ev.sourceType,
    sourceRef: ev.sourceRef,
    excerpt: ev.excerpt,
    lineStart: ev.lineStart,
    lineEnd: ev.lineEnd,
  }))
}

function formatEvidenceCitation(items: ReadonlyArray<{
  sourceType: string
  sourceRef: string
  lineStart: number | null
  lineEnd: number | null
}>): string {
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

async function resolveSessionWorkspace(
  ctx: Context,
  agent: { session: unknown } | undefined,
  signal: AbortSignal,
): Promise<string> {
  if (!agent) {
    throw new ToolArgsError(['Memory tools require an active agent session workspace'])
  }
  const cwd = await ctx.workingDirectory.ensure(
    agent as Parameters<Context['workingDirectory']['ensure']>[0],
    signal,
  )
  if (!cwd) {
    throw new ToolArgsError(['Memory tools require a valid session working directory'])
  }
  return cwd
}

function parseEvidenceList(raw: unknown): MemoryEvidenceInput[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ToolArgsError(['evidence must be a non-empty array with at least one verified source (file, commit, event, user)'])
  }
  const out: MemoryEvidenceInput[] = []
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i] as Record<string, unknown> | null | undefined
    if (typeof item !== 'object' || item === null) {
      throw new ToolArgsError([`evidence[${i}] must be an object`])
    }
    const sourceType = typeof item.source_type === 'string' ? item.source_type : ''
    if (!VALID_SOURCE_TYPES.has(sourceType as MemoryEvidenceSourceType)) {
      throw new ToolArgsError([
        `evidence[${i}].source_type must be one of: file, commit, event, user (got "${sourceType}")`,
      ])
    }
    const sourceRef = typeof item.source_ref === 'string' ? item.source_ref.trim() : ''
    if (!sourceRef) {
      throw new ToolArgsError([`evidence[${i}].source_ref must be a non-empty string`])
    }
    const excerpt = typeof item.excerpt === 'string' && item.excerpt.trim() ? item.excerpt.trim() : undefined
    if (excerpt) assertNoPolicyOverride(excerpt, `evidence[${i}].excerpt`)
    const lineStart = typeof item.line_start === 'number' && Number.isInteger(item.line_start)
      ? item.line_start
      : undefined
    const lineEnd = typeof item.line_end === 'number' && Number.isInteger(item.line_end)
      ? item.line_end
      : undefined
    const expectedContentHash = typeof item.expected_content_hash === 'string' && item.expected_content_hash.trim()
      ? item.expected_content_hash.trim()
      : undefined
    const expectedCommit = typeof item.expected_commit === 'string' && item.expected_commit.trim()
      ? item.expected_commit.trim()
      : undefined

    out.push({
      sourceType: sourceType as MemoryEvidenceSourceType,
      sourceRef,
      ...(excerpt !== undefined ? { excerpt } : {}),
      ...(lineStart !== undefined ? { lineStart } : {}),
      ...(lineEnd !== undefined ? { lineEnd } : {}),
      ...(expectedContentHash !== undefined ? { expectedContentHash } : {}),
      ...(expectedCommit !== undefined ? { expectedCommit } : {}),
    })
  }
  return out
}

function parseRememberArgs(raw: unknown) {
  if (typeof raw !== 'object' || raw === null) {
    throw new ToolArgsError(['memory_remember arguments must be an object'])
  }
  const obj = raw as Record<string, unknown>
  const category = typeof obj.category === 'string' ? obj.category : ''
  if (!VALID_CATEGORIES.has(category as MemoryCategory)) {
    throw new ToolArgsError(['category must be one of: semantic, decision, episodic'])
  }
  const title = typeof obj.title === 'string' ? obj.title.trim() : ''
  const content = typeof obj.content === 'string' ? obj.content.trim() : ''
  if (!title) throw new ToolArgsError(['title must be a non-empty string'])
  if (!content) throw new ToolArgsError(['content must be a non-empty string'])

  const summary = typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim() : undefined
  assertNoPolicyOverride(title, 'title')
  assertNoPolicyOverride(content, 'content')
  if (summary) assertNoPolicyOverride(summary, 'summary')

  const scopeKey = typeof obj.scope_key === 'string' && obj.scope_key.trim() ? obj.scope_key.trim() : undefined
  const confidence = typeof obj.confidence === 'number' && Number.isFinite(obj.confidence) ? obj.confidence : undefined
  const tags = Array.isArray(obj.tags)
    ? obj.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : undefined
  const mergeEvidenceOnDuplicate = typeof obj.merge_evidence_on_duplicate === 'boolean'
    ? obj.merge_evidence_on_duplicate
    : true
  const evidence = parseEvidenceList(obj.evidence)

  return {
    category: category as MemoryCategory,
    title,
    content,
    ...(summary !== undefined ? { summary } : {}),
    ...(scopeKey !== undefined ? { scopeKey } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(tags !== undefined ? { tags } : {}),
    evidence,
    mergeEvidenceOnDuplicate,
  }
}

function parseSearchArgs(raw: unknown) {
  if (typeof raw !== 'object' || raw === null) {
    throw new ToolArgsError(['memory_search arguments must be an object'])
  }
  const obj = raw as Record<string, unknown>
  const query = typeof obj.query === 'string' ? obj.query.trim() : ''
  if (!query) throw new ToolArgsError(['query must be a non-empty string'])
  const category = typeof obj.category === 'string' && obj.category.trim() ? obj.category.trim() : undefined
  if (category && !VALID_CATEGORIES.has(category as MemoryCategory)) {
    throw new ToolArgsError([`Invalid category: ${category}`])
  }
  const seedFiles = Array.isArray(obj.seed_files)
    ? obj.seed_files.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : undefined
  const seedSymbols = Array.isArray(obj.seed_symbols)
    ? obj.seed_symbols.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : undefined
  const rawDepth = typeof obj.max_graph_depth === 'number' && Number.isFinite(obj.max_graph_depth)
    ? Math.trunc(obj.max_graph_depth)
    : MAX_HYBRID_GRAPH_DEPTH
  const maxGraphDepth = Math.max(0, Math.min(MAX_HYBRID_GRAPH_DEPTH, rawDepth))
  const rawLimit = typeof obj.limit === 'number' && Number.isFinite(obj.limit) ? Math.trunc(obj.limit) : 8
  const limit = Math.max(1, Math.min(25, rawLimit))
  const minConfidence = typeof obj.min_confidence === 'number' && Number.isFinite(obj.min_confidence)
    ? obj.min_confidence
    : undefined
  const includeStale = typeof obj.include_stale === 'boolean' ? obj.include_stale : false

  return {
    query,
    ...(category !== undefined ? { category: category as MemoryCategory } : {}),
    ...(seedFiles !== undefined ? { seedFiles } : {}),
    ...(seedSymbols !== undefined ? { seedSymbols } : {}),
    maxGraphDepth,
    limit,
    ...(minConfidence !== undefined ? { minConfidence } : {}),
    includeStale,
    memoryTokenBudget: DEFAULT_MEMORY_TOKEN_BUDGET,
  }
}

function parseForgetArgs(raw: unknown) {
  if (typeof raw !== 'object' || raw === null) {
    throw new ToolArgsError(['memory_forget arguments must be an object'])
  }
  const obj = raw as Record<string, unknown>
  const memoryId = typeof obj.memory_id === 'string' ? obj.memory_id.trim() : ''
  const reason = typeof obj.reason === 'string' ? obj.reason.trim() : ''
  if (!memoryId) throw new ToolArgsError(['memory_id must be a non-empty string'])
  if (!reason) throw new ToolArgsError(['reason must be a non-empty string'])
  const mode = obj.mode === 'delete' ? 'delete' : 'invalidate'
  return { memoryId, reason, mode } as const
}

/** Register `memory_remember`, `memory_search`, and `memory_forget` on `ctx.tools`. */
export function registerMemoryTools(ctx: Context, backend: ForgeMemoryToolsBackend): () => void {
  const memoryRemember = defineTool({
    name: 'memory_remember',
    description:
      'Store a persistent, evidence-backed project memory (semantic, decision, or episodic). '
      + 'Every write requires at least one verifiable evidence source (file, commit, event, or user). '
      + 'Unverified guesses, secrets, and instruction overrides are rejected.',
    parameters: {
      category: {
        type: 'string',
        description: 'Memory category: semantic, decision, or episodic',
        required: true,
      },
      title: { type: 'string', description: 'Short descriptive title', required: true },
      content: { type: 'string', description: 'Verified project fact, decision, or episode summary', required: true },
      summary: { type: 'string', description: 'Optional concise one-line summary' },
      scope_key: { type: 'string', description: 'Optional scope identifier (e.g. module:auth, architecture:db)' },
      confidence: { type: 'number', description: 'Confidence score in [0, 1] (default 0.9; <0.7 requires approval)' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Optional lowercase search tags' },
      merge_evidence_on_duplicate: { type: 'boolean', description: 'Attach new evidence when matching active memory exists' },
      evidence: {
        type: 'array',
        required: true,
        description: 'Required non-empty list of evidence records backing this memory',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            source_type: { type: 'string', description: 'file, commit, event, or user', required: true },
            source_ref: { type: 'string', description: 'Relative path, commit SHA, event ID, or user message ref', required: true },
            excerpt: { type: 'string', description: 'Short supporting quote (required for user source_type)' },
            line_start: { type: 'number', description: 'Optional 1-based start line for file evidence' },
            line_end: { type: 'number', description: 'Optional 1-based end line for file evidence' },
            expected_content_hash: { type: 'string', description: 'Optional hex SHA-256 hash for staleness checks' },
            expected_commit: { type: 'string', description: 'Optional hex Git commit SHA' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', enum: ['created', 'duplicate'], required: true },
          memoryId: { type: 'string', required: true },
          category: { type: 'string', required: true },
          title: { type: 'string', required: true },
          validityStatus: { type: 'string', required: true },
          stalenessState: { type: 'string', required: true },
          confidence: { type: 'number', required: true },
          updatedAt: { type: 'integer', required: true },
          evidenceAdded: { type: 'integer', required: true },
          evidence: { type: 'array', items: EVIDENCE_OUTPUT_SCHEMA, required: true },
        },
      },
      render: (_args, value) => {
        const cite = formatEvidenceCitation(value.evidence)
        const verb = value.status === 'created' ? 'Stored' : 'Matched existing'
        return [{
          type: 'text',
          text:
            `${verb} [${value.category}] memory "${value.title}" (id=${value.memoryId}, `
            + `status=${value.validityStatus}/${value.stalenessState}, confidence=${value.confidence.toFixed(2)}, `
            + `evidenceAdded=${value.evidenceAdded})\nCited evidence: ${cite}`,
        }]
      },
    },
    timeoutMs: 15_000,
    async execute(args, exec) {
      const parsed = parseRememberArgs(args)
      const rootDir = await resolveSessionWorkspace(ctx, exec.agent, exec.signal)
      const res = await backend.remember(rootDir, exec.agent?.id ?? 'unknown', null, parsed)
      return {
        status: res.status,
        memoryId: res.entry.id,
        category: res.entry.category,
        title: res.entry.title,
        validityStatus: res.entry.validityStatus,
        stalenessState: res.entry.stalenessState,
        confidence: res.entry.confidence,
        updatedAt: res.entry.updatedAt,
        evidenceAdded: res.evidenceAdded,
        evidence: projectEvidence(res.entry.evidence),
      }
    },
  })

  const memorySearch = defineTool({
    name: 'memory_search',
    description:
      'Search persistent project memory deterministically using SQLite FTS5 + depth-2 code graph proximity. '
      + 'Returns evidence-backed records with ID, category, confidence, updated timestamp, and validity status. '
      + 'Excludes stale and inactive memories by default.',
    parameters: {
      query: { type: 'string', description: 'Search query text', required: true },
      category: { type: 'string', description: 'Optional filter: semantic, decision, or episodic' },
      seed_files: { type: 'array', items: { type: 'string' }, description: 'Optional relative file paths for depth-2 graph expansion' },
      seed_symbols: { type: 'array', items: { type: 'string' }, description: 'Optional symbol names for depth-2 graph expansion' },
      max_graph_depth: { type: 'number', description: 'Graph proximity hops (0-2, default 2)' },
      limit: { type: 'number', description: 'Maximum memories to return (1-25, default 8)' },
      min_confidence: { type: 'number', description: 'Optional minimum confidence threshold (0-1)' },
      include_stale: { type: 'boolean', description: 'When true, include stale entries flagged as NOT verified current truth' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          matchedCount: { type: 'integer', required: true },
          excludedStale: { type: 'integer', required: true },
          excludedInactive: { type: 'integer', required: true },
          duplicatesSuppressed: { type: 'integer', required: true },
          estimatedTokens: { type: 'integer', required: true },
          items: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                category: { type: 'string', required: true },
                title: { type: 'string', required: true },
                content: { type: 'string', required: true },
                confidence: { type: 'number', required: true },
                updatedAt: { type: 'integer', required: true },
                validityStatus: { type: 'string', required: true },
                stalenessState: { type: 'string', required: true },
                verifiedAsCurrent: { type: 'boolean', required: true },
                staleReason: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
                matchedBy: { type: 'array', items: { type: 'string' }, required: true },
                graphHops: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
                score: { type: 'number', required: true },
                evidence: { type: 'array', items: EVIDENCE_OUTPUT_SCHEMA, required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        if (value.items.length === 0) {
          return [{
            type: 'text',
            text:
              'No matching verified project memories found '
              + `(excludedStale=${value.excludedStale}, excludedInactive=${value.excludedInactive}).`,
          }]
        }
        const lines = value.items.map((item) => {
          const warn = item.verifiedAsCurrent ? '' : ' [STALE/UNVERIFIED — NOT CURRENT TRUTH]'
          const cite = formatEvidenceCitation(item.evidence)
          const iso = new Date(item.updatedAt).toISOString()
          return (
            `- [${item.category}] ${item.title}${warn} `
            + `(id=${item.id}, status=${item.validityStatus}/${item.stalenessState}, `
            + `confidence=${item.confidence.toFixed(2)}, updated=${iso}, score=${item.score.toFixed(3)})\n`
            + `  ${item.content}\n  evidence: ${cite}`
          )
        })
        return [{
          type: 'text',
          text:
            `Found ${value.matchedCount} project memory record(s) `
            + `(tokens~${value.estimatedTokens}, excludedStale=${value.excludedStale}, `
            + `excludedInactive=${value.excludedInactive}):\n${lines.join('\n')}`,
        }]
      },
    },
    timeoutMs: 15_000,
    async execute(args, exec) {
      const parsed = parseSearchArgs(args)
      const rootDir = await resolveSessionWorkspace(ctx, exec.agent, exec.signal)
      const res = await backend.search(rootDir, parsed)
      return {
        matchedCount: res.items.length,
        excludedStale: res.trace.excludedStale,
        excludedInactive: res.trace.excludedInactive,
        duplicatesSuppressed: res.trace.duplicatesSuppressed,
        estimatedTokens: res.trace.estimatedMemoryTokens,
        items: res.items.map(item => ({
          id: item.id,
          category: item.category,
          title: item.title,
          content: item.content,
          confidence: item.confidence,
          updatedAt: item.updatedAt,
          validityStatus: item.validityStatus,
          stalenessState: item.stalenessState,
          verifiedAsCurrent: item.verifiedAsCurrent,
          staleReason: item.staleReason,
          matchedBy: item.matchedBy,
          graphHops: item.score.graphHops,
          score: item.score.finalScore,
          evidence: projectEvidence(item.evidence),
        })),
      }
    },
  })

  const memoryForget = defineTool({
    name: 'memory_forget',
    description:
      'Invalidate (default, preserves audit history) or permanently delete (requires user approval) '
      + 'a project memory entry by ID within the current workspace project.',
    parameters: {
      memory_id: { type: 'string', description: 'ID of the memory entry to forget', required: true },
      reason: { type: 'string', description: 'Reason why the memory is no longer valid or should be deleted', required: true },
      mode: { type: 'string', description: 'invalidate (default, reversible) or delete (permanent, asks approval)' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          memoryId: { type: 'string', required: true },
          mode: { type: 'string', enum: ['invalidate', 'delete'], required: true },
          changed: { type: 'boolean', required: true },
          validityStatus: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.changed
          ? `${value.mode === 'delete' ? 'Deleted' : 'Invalidated'} project memory "${value.memoryId}".`
          : `No project memory entry "${value.memoryId}" was modified.`,
      }],
    },
    timeoutMs: 15_000,
    async execute(args, exec) {
      const parsed = parseForgetArgs(args)
      const rootDir = await resolveSessionWorkspace(ctx, exec.agent, exec.signal)
      return backend.forget(rootDir, parsed)
    },
  })

  const disposers = [
    ctx.tools.register(memoryRemember),
    ctx.tools.register(memorySearch),
    ctx.tools.register(memoryForget),
  ]
  return () => {
    for (const dispose of disposers) dispose()
  }
}

/**
 * Model-facing Code Graph tools (`graph_find`, `graph_deps`, `graph_impact`).
 * Strictly read-only, workspace-confined, and output-redacted.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-working-directory'
import { ToolArgsError, defineTool } from '@deepseek-ai/dsh-tools'
import type { SymbolKind } from '@deepseek-ai/dsh-forge-memory-store'
import { redactSourceSecrets } from './scanner/secrets.ts'
import type {
  DependencyQueryResult,
  FoundSymbolItem,
  GraphEdgeNeighbor,
  ImpactQueryResult,
} from './query/types.ts'

export interface CodeGraphToolsBackend {
  ensureIndexed(rootDir: string, signal?: AbortSignal): Promise<void>
  findSymbols(
    rootDir: string,
    filter: {
      query: string
      symbolType?: SymbolKind
      language?: string
      exportedOnly?: boolean
      limit?: number
    },
  ): Promise<FoundSymbolItem[]>
  queryDeps(
    rootDir: string,
    target: string,
    options?: { maxDepth?: number; maxNodes?: number; minConfidence?: number },
  ): Promise<DependencyQueryResult>
  queryImpact(
    rootDir: string,
    target: string,
    options?: { maxDepth?: number; maxNodes?: number; minConfidence?: number },
  ): Promise<ImpactQueryResult>
}

const VALID_SYMBOL_KINDS = new Set<SymbolKind>([
  'function',
  'method',
  'class',
  'interface',
  'type',
  'enum',
  'module',
  'variable',
  'property',
])

const EDGE_NEIGHBOR_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    label: { type: 'string', required: true },
    nodeKind: { type: 'string', required: true },
    relativePath: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
    depth: { type: 'integer', required: true },
    relationshipType: { type: 'string', required: true },
    edgeOrigin: { type: 'string', enum: ['EXTRACTED', 'INFERRED'], required: true },
    resolutionStatus: { type: 'string', enum: ['exact', 'heuristic', 'unresolved', 'ambiguous'], required: true },
    confidence: { type: 'number', required: true },
    evidence: { type: 'string', required: true },
    startLine: { type: 'integer', required: true },
  },
} as const

function renderNeighborLine(item: GraphEdgeNeighbor): string {
  const loc = item.relativePath ? ` (${item.relativePath}:${item.startLine})` : ''
  const conf = item.confidence.toFixed(2)
  return `- [d${item.depth}] ${item.relationshipType} -> ${item.label}${loc} [${item.edgeOrigin}/${item.resolutionStatus} conf=${conf}]`
}

function projectNeighbors(items: readonly GraphEdgeNeighbor[]) {
  return items.map(item => ({
    label: redactSourceSecrets(item.label),
    nodeKind: item.nodeKind,
    relativePath: item.relativePath,
    depth: item.depth,
    relationshipType: item.relationshipType,
    edgeOrigin: item.edgeOrigin,
    resolutionStatus: item.resolutionStatus,
    confidence: Number(item.confidence.toFixed(3)),
    evidence: redactSourceSecrets(item.evidence),
    startLine: item.startLine,
  }))
}

async function resolveSessionWorkspace(ctx: Context, agent: { session: unknown } | undefined, signal: AbortSignal): Promise<string> {
  if (!agent) {
    throw new ToolArgsError(['Code graph tools require an active agent session workspace'])
  }
  const cwd = await ctx.workingDirectory.ensure(agent as Parameters<Context['workingDirectory']['ensure']>[0], signal)
  if (!cwd) {
    throw new ToolArgsError(['Code graph tools require a valid session working directory'])
  }
  return cwd
}

function parseFindArgs(raw: unknown): {
  query: string
  symbolType?: SymbolKind
  language?: string
  exportedOnly?: boolean
  limit: number
} {
  if (typeof raw !== 'object' || raw === null) {
    throw new ToolArgsError(['graph_find arguments must be an object'])
  }
  const obj = raw as {
    query?: unknown
    symbol_type?: unknown
    language?: unknown
    exported_only?: unknown
    limit?: unknown
  }
  if (typeof obj.query !== 'string' || obj.query.trim().length === 0) {
    throw new ToolArgsError(['query must be a non-empty string'])
  }
  let symbolType: SymbolKind | undefined
  if (typeof obj.symbol_type === 'string' && obj.symbol_type.trim().length > 0) {
    if (!VALID_SYMBOL_KINDS.has(obj.symbol_type as SymbolKind)) {
      throw new ToolArgsError([`Invalid symbol_type: ${obj.symbol_type}`])
    }
    symbolType = obj.symbol_type as SymbolKind
  }
  const language = typeof obj.language === 'string' && obj.language.trim() ? obj.language.trim() : undefined
  const exportedOnly = typeof obj.exported_only === 'boolean' ? obj.exported_only : undefined
  const rawLimit = typeof obj.limit === 'number' && Number.isFinite(obj.limit) ? Math.trunc(obj.limit) : 25
  const limit = Math.max(1, Math.min(60, rawLimit))
  return {
    query: obj.query.trim(),
    ...(symbolType !== undefined ? { symbolType } : {}),
    ...(language !== undefined ? { language } : {}),
    ...(exportedOnly !== undefined ? { exportedOnly } : {}),
    limit,
  }
}

function parseTraversalArgs(raw: unknown, toolName: string): {
  target: string
  maxDepth: number
  maxNodes: number
} {
  if (typeof raw !== 'object' || raw === null) {
    throw new ToolArgsError([`${toolName} arguments must be an object`])
  }
  const obj = raw as { target?: unknown; max_depth?: unknown; max_nodes?: unknown }
  if (typeof obj.target !== 'string' || obj.target.trim().length === 0) {
    throw new ToolArgsError(['target must be a non-empty file path or symbol name'])
  }
  const rawDepth = typeof obj.max_depth === 'number' && Number.isFinite(obj.max_depth) ? Math.trunc(obj.max_depth) : 2
  const rawNodes = typeof obj.max_nodes === 'number' && Number.isFinite(obj.max_nodes) ? Math.trunc(obj.max_nodes) : 40
  return {
    target: obj.target.trim(),
    maxDepth: Math.max(1, Math.min(6, rawDepth)),
    maxNodes: Math.max(1, Math.min(120, rawNodes)),
  }
}

/** Register `graph_find`, `graph_deps`, and `graph_impact` on `ctx.tools`. Returns one combined disposer. */
export function registerCodeGraphTools(ctx: Context, backend: CodeGraphToolsBackend): () => void {
  const disposers: Array<() => void> = []

  const graphFind = defineTool({
    name: 'graph_find',
    description:
      'Search indexed project symbols (functions, classes, methods, interfaces, types) by name, qualified name, or file path using the FORGE structural code graph.',
    parameters: {
      query: { type: 'string', description: 'Symbol name, qualified name, or file path substring to find', required: true },
      symbol_type: {
        type: 'string',
        description: 'Optional symbol filter: function, method, class, interface, type, enum, variable',
      },
      language: { type: 'string', description: 'Optional language filter: typescript, tsx, javascript, python' },
      exported_only: { type: 'boolean', description: 'When true, return only exported/public symbols' },
      limit: { type: 'number', description: 'Maximum results (1-60, default 25)' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          matchedCount: { type: 'integer', required: true },
          symbols: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                qualifiedName: { type: 'string', required: true },
                symbolType: { type: 'string', required: true },
                relativePath: { type: 'string', required: true },
                language: { type: 'string', required: true },
                startLine: { type: 'integer', required: true },
                endLine: { type: 'integer', required: true },
                signature: { type: 'string', required: true },
                isExported: { type: 'boolean', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        if (value.symbols.length === 0) {
          return [{ type: 'text', text: 'No matching indexed symbols found.' }]
        }
        const lines = value.symbols.map(
          s =>
            `- [${s.symbolType}${s.isExported ? ', exported' : ''}] ${s.qualifiedName} @ ${s.relativePath}:${s.startLine}-${s.endLine}\n  ${s.signature}`,
        )
        return [{ type: 'text', text: `Found ${value.matchedCount} symbol(s):\n${lines.join('\n')}` }]
      },
    },
    timeoutMs: 30_000,
    async execute(args, exec) {
      const parsed = parseFindArgs(args)
      const rootDir = await resolveSessionWorkspace(ctx, exec.agent, exec.signal)
      await backend.ensureIndexed(rootDir, exec.signal)
      const items = await backend.findSymbols(rootDir, parsed)
      return {
        matchedCount: items.length,
        symbols: items.map(item => ({
          name: item.name,
          qualifiedName: item.qualifiedName,
          symbolType: item.symbolType,
          relativePath: item.relativePath,
          language: item.language,
          startLine: item.startLine,
          endLine: item.endLine,
          signature: redactSourceSecrets(item.signature),
          isExported: item.isExported,
        })),
      }
    },
  })

  const graphDeps = defineTool({
    name: 'graph_deps',
    description:
      'Inspect outgoing imports, calls, and inheritance dependencies from a file path or symbol in the FORGE code graph, preserving EXTRACTED vs INFERRED origin.',
    parameters: {
      target: { type: 'string', description: 'Relative file path or symbol name to inspect outgoing dependencies for', required: true },
      max_depth: { type: 'number', description: 'Traversal depth (1-6, default 2)' },
      max_nodes: { type: 'number', description: 'Maximum dependency edges returned (1-120, default 40)' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          target: { type: 'string', required: true },
          matchedNodeLabels: { type: 'array', items: { type: 'string' }, required: true },
          externalModules: { type: 'array', items: { type: 'string' }, required: true },
          truncated: { type: 'boolean', required: true },
          dependencies: {
            type: 'array',
            required: true,
            items: EDGE_NEIGHBOR_OUTPUT_SCHEMA,
          },
        },
      },
      render: (_args, value) => {
        if (value.matchedNodeLabels.length === 0) {
          return [{ type: 'text', text: `No graph node found matching "${value.target}".` }]
        }
        const header = `Dependencies for ${value.matchedNodeLabels.join(', ')} (${value.dependencies.length} edges${value.truncated ? ', truncated' : ''}):`
        const body = value.dependencies.map(item =>
          renderNeighborLine({
            ...item,
            nodeId: '',
            viaNodeLabel: '',
            endLine: item.startLine,
            nodeKind: item.nodeKind as GraphEdgeNeighbor['nodeKind'],
            relationshipType: item.relationshipType as GraphEdgeNeighbor['relationshipType'],
            edgeOrigin: item.edgeOrigin,
            resolutionStatus: item.resolutionStatus,
          }),
        )
        const extLine = value.externalModules.length > 0 ? `\nExternal modules: ${value.externalModules.join(', ')}` : ''
        return [{ type: 'text', text: `${header}\n${body.join('\n')}${extLine}` }]
      },
    },
    timeoutMs: 30_000,
    async execute(args, exec) {
      const parsed = parseTraversalArgs(args, 'graph_deps')
      const rootDir = await resolveSessionWorkspace(ctx, exec.agent, exec.signal)
      await backend.ensureIndexed(rootDir, exec.signal)
      const res = await backend.queryDeps(rootDir, parsed.target, {
        maxDepth: parsed.maxDepth,
        maxNodes: parsed.maxNodes,
      })
      return {
        target: res.target,
        matchedNodeLabels: res.matchedNodeLabels,
        externalModules: res.externalModules,
        truncated: res.truncated,
        dependencies: projectNeighbors(res.dependencies),
      }
    },
  })

  const graphImpact = defineTool({
    name: 'graph_impact',
    description:
      'Analyze downstream change impact (callers, importers, subclasses, and affected test files) before modifying a file or symbol in the repository.',
    parameters: {
      target: { type: 'string', description: 'Relative file path or symbol name about to be changed', required: true },
      max_depth: { type: 'number', description: 'Reverse traversal depth (1-6, default 3)' },
      max_nodes: { type: 'number', description: 'Maximum dependent edges returned (1-120, default 50)' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          target: { type: 'string', required: true },
          matchedNodeLabels: { type: 'array', items: { type: 'string' }, required: true },
          affectedFiles: { type: 'array', items: { type: 'string' }, required: true },
          affectedTests: { type: 'array', items: { type: 'string' }, required: true },
          truncated: { type: 'boolean', required: true },
          dependents: {
            type: 'array',
            required: true,
            items: EDGE_NEIGHBOR_OUTPUT_SCHEMA,
          },
        },
      },
      render: (_args, value) => {
        if (value.matchedNodeLabels.length === 0) {
          return [{ type: 'text', text: `No graph node found matching "${value.target}".` }]
        }
        const header = `Impact analysis for ${value.matchedNodeLabels.join(', ')} (${value.affectedFiles.length} file(s), ${value.affectedTests.length} test file(s)${value.truncated ? ', truncated' : ''}):`
        const files = value.affectedFiles.length > 0 ? `\nAffected files:\n${value.affectedFiles.map(f => `- ${f}`).join('\n')}` : ''
        const tests = value.affectedTests.length > 0 ? `\nAffected tests:\n${value.affectedTests.map(t => `- ${t}`).join('\n')}` : ''
        return [{ type: 'text', text: `${header}${files}${tests}` }]
      },
    },
    timeoutMs: 30_000,
    async execute(args, exec) {
      const parsed = parseTraversalArgs(args, 'graph_impact')
      const rootDir = await resolveSessionWorkspace(ctx, exec.agent, exec.signal)
      await backend.ensureIndexed(rootDir, exec.signal)
      const res = await backend.queryImpact(rootDir, parsed.target, {
        maxDepth: parsed.maxDepth,
        maxNodes: parsed.maxNodes,
      })
      return {
        target: res.target,
        matchedNodeLabels: res.matchedNodeLabels,
        affectedFiles: res.affectedFiles,
        affectedTests: res.affectedTests,
        truncated: res.truncated,
        dependents: projectNeighbors(res.dependents),
      }
    },
  })

  disposers.push(ctx.tools.register(graphFind))
  disposers.push(ctx.tools.register(graphDeps))
  disposers.push(ctx.tools.register(graphImpact))

  return () => {
    for (const dispose of disposers) {
      dispose()
    }
  }
}

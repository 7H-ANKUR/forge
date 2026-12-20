/**
 * Cycle-safe recursive-CTE code graph query engine backed by `ProjectMemoryStore`.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import type { SQLInputValue, SQLOutputValue } from 'node:sqlite'
import type {
  EdgeOrigin,
  GraphNodeKind,
  GraphNodeRecord,
  ProjectMemoryStore,
  RelationshipType,
  ResolutionStatus,
  SymbolKind,
} from '@deepseek-ai/dsh-forge-memory-store'
import { redactSourceSecrets } from '../scanner/secrets.ts'
import type {
  ArchitectureSummary,
  DependencyCycle,
  DependencyQueryResult,
  FindSymbolsFilter,
  FoundSymbolItem,
  GraphEdgeNeighbor,
  GraphPathResult,
  GraphPathStep,
  GraphTraversalOptions,
  ImpactQueryResult,
  ModuleBoundarySummary,
} from './types.ts'

const DEFAULT_MAX_DEPTH = 3
const MAX_ALLOWED_DEPTH = 8
const DEFAULT_MAX_NODES = 60
const MAX_ALLOWED_NODES = 250

type SqlRow = Record<string, SQLOutputValue>

function qStr(row: SqlRow, key: string): string {
  const v = row[key]
  return typeof v === 'string' ? v : String(v ?? '')
}

function qOptStr(row: SqlRow, key: string): string | null {
  const v = row[key]
  if (v === null || v === undefined) return null
  return typeof v === 'string' ? v : String(v)
}

function qNum(row: SqlRow, key: string): number {
  const v = row[key]
  if (typeof v === 'number') return v
  if (typeof v === 'bigint') return Number(v)
  return Number(v ?? 0)
}

function clampDepth(depth?: number): number {
  if (typeof depth !== 'number' || !Number.isFinite(depth)) return DEFAULT_MAX_DEPTH
  return Math.max(1, Math.min(MAX_ALLOWED_DEPTH, Math.trunc(depth)))
}

function clampNodes(limit?: number, fallback = DEFAULT_MAX_NODES): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return fallback
  return Math.max(1, Math.min(MAX_ALLOWED_NODES, Math.trunc(limit)))
}

/** Provides fast bounded graph lookups, dependency/impact traversal, path finding, and architecture summaries. */
export class GraphQueryEngine {
  constructor(private readonly store: ProjectMemoryStore) {}

  private get projectId(): string {
    return this.store.identity.projectId
  }

  /** Find indexed symbols matching name, qualifiedName, or file path query. */
  findSymbols(filter: FindSymbolsFilter): FoundSymbolItem[] {
    const query = filter.query.trim()
    const limit = clampNodes(filter.limit, 40)
    const conditions: string[] = ['s.project_id = ?']
    const params: SQLInputValue[] = [this.projectId]

    if (query) {
      conditions.push('(s.name = ? OR s.qualified_name LIKE ? OR s.name LIKE ? OR f.relative_path LIKE ?)')
      params.push(query, `%${query}%`, `%${query}%`, `%${query}%`)
    }
    if (filter.symbolType) {
      conditions.push('s.symbol_type = ?')
      params.push(filter.symbolType)
    }
    if (filter.language) {
      conditions.push('f.language = ?')
      params.push(filter.language)
    }
    if (filter.exportedOnly) {
      conditions.push('s.is_exported = 1')
    }

    params.push(query || '', limit)

    const sql = `
      SELECT s.id, s.name, s.qualified_name, s.symbol_type, f.relative_path, f.language,
             s.start_line, s.end_line, s.signature, s.is_exported
      FROM symbols s
      JOIN files f ON f.id = s.file_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY CASE WHEN s.name = ? THEN 0 ELSE 1 END, s.is_exported DESC, f.relative_path ASC, s.start_line ASC
      LIMIT ?;
    `
    const rows = this.store.db.prepare(sql).all(...params)

    return rows.map(r => ({
      id: qStr(r, 'id'),
      name: qStr(r, 'name'),
      qualifiedName: qStr(r, 'qualified_name'),
      symbolType: qStr(r, 'symbol_type') as SymbolKind,
      relativePath: qStr(r, 'relative_path'),
      language: qStr(r, 'language'),
      startLine: qNum(r, 'start_line'),
      endLine: qNum(r, 'end_line'),
      signature: redactSourceSecrets(qStr(r, 'signature')),
      isExported: qNum(r, 'is_exported') === 1,
    }))
  }

  /** Resolve a target string (file path, qualified symbol, symbol name, or module) to graph nodes. */
  resolveTargetNodes(target: string, limit: number = 10): GraphNodeRecord[] {
    const clean = target.trim().replace(/\\/g, '/')
    if (!clean) return []

    const exact = this.store.db
      .prepare(
        `SELECT id, project_id, node_kind, ref_id, label, file_id
         FROM graph_nodes
         WHERE project_id = ? AND label = ?
         ORDER BY CASE node_kind WHEN 'file' THEN 0 WHEN 'symbol' THEN 1 ELSE 2 END
         LIMIT ?;`,
      )
      .all(this.projectId, clean, limit)

    if (exact.length > 0) {
      return exact.map(r => ({
        id: qStr(r, 'id'),
        projectId: qStr(r, 'project_id'),
        nodeKind: qStr(r, 'node_kind') as GraphNodeKind,
        refId: qStr(r, 'ref_id'),
        label: qStr(r, 'label'),
        fileId: qOptStr(r, 'file_id'),
      }))
    }

    const fuzzy = this.store.db
      .prepare(
        `SELECT id, project_id, node_kind, ref_id, label, file_id
         FROM graph_nodes
         WHERE project_id = ? AND label LIKE ?
         ORDER BY CASE node_kind WHEN 'file' THEN 0 WHEN 'symbol' THEN 1 ELSE 2 END, LENGTH(label) ASC
         LIMIT ?;`,
      )
      .all(this.projectId, `%${clean}%`, limit)

    return fuzzy.map(r => ({
      id: qStr(r, 'id'),
      projectId: qStr(r, 'project_id'),
      nodeKind: qStr(r, 'node_kind') as GraphNodeKind,
      refId: qStr(r, 'ref_id'),
      label: qStr(r, 'label'),
      fileId: qOptStr(r, 'file_id'),
    }))
  }

  /** Traverse outgoing dependencies from `target` using cycle-safe recursive SQLite CTE. */
  queryDeps(target: string, options?: GraphTraversalOptions): DependencyQueryResult {
    const nodes = this.resolveTargetNodes(target, 5)
    if (nodes.length === 0) {
      return {
        target,
        matchedNodeLabels: [],
        dependencies: [],
        externalModules: [],
        truncated: false,
      }
    }

    const maxDepth = clampDepth(options?.maxDepth)
    const maxNodes = clampNodes(options?.maxNodes)
    const minConf = options?.minConfidence ?? 0
    const relTypes = options?.relationshipTypes

    const seedIds = new Set<string>(nodes.map(n => n.id))
    for (const node of nodes) {
      if (node.nodeKind === 'file' && node.fileId) {
        const syms = this.store.db
          .prepare('SELECT id FROM graph_nodes WHERE project_id = ? AND node_kind = \'symbol\' AND file_id = ?;')
          .all(this.projectId, node.fileId)
        for (const s of syms) seedIds.add(qStr(s, 'id'))
      }
    }

    const collected = this.walkRecursive(Array.from(seedIds), 'outgoing', maxDepth, maxNodes + 1, minConf, relTypes)
    const truncated = collected.length > maxNodes
    const trimmed = truncated ? collected.slice(0, maxNodes) : collected

    const externalModules = Array.from(
      new Set(trimmed.filter(item => item.nodeKind === 'external_module').map(item => item.label)),
    ).sort()

    return {
      target,
      matchedNodeLabels: nodes.map(n => n.label),
      dependencies: trimmed,
      externalModules,
      truncated,
    }
  }

  /** Traverse incoming dependents / change impact of `target` using cycle-safe recursive CTE. */
  queryImpact(target: string, options?: GraphTraversalOptions): ImpactQueryResult {
    const nodes = this.resolveTargetNodes(target, 5)
    if (nodes.length === 0) {
      return {
        target,
        matchedNodeLabels: [],
        dependents: [],
        affectedFiles: [],
        affectedTests: [],
        truncated: false,
      }
    }

    const maxDepth = clampDepth(options?.maxDepth)
    const maxNodes = clampNodes(options?.maxNodes)
    const minConf = options?.minConfidence ?? 0
    const relTypes = options?.relationshipTypes

    const seedIds = new Set<string>(nodes.map(n => n.id))
    for (const node of nodes) {
      if (node.nodeKind === 'file' && node.fileId) {
        const syms = this.store.db
          .prepare('SELECT id FROM graph_nodes WHERE project_id = ? AND node_kind = \'symbol\' AND file_id = ?;')
          .all(this.projectId, node.fileId)
        for (const s of syms) seedIds.add(qStr(s, 'id'))
      }
    }

    const collected = this.walkRecursive(Array.from(seedIds), 'incoming', maxDepth, maxNodes + 1, minConf, relTypes)
    const truncated = collected.length > maxNodes
    const trimmed = truncated ? collected.slice(0, maxNodes) : collected

    const affectedFileSet = new Set<string>()
    const affectedTestSet = new Set<string>()
    for (const dep of trimmed) {
      if (dep.relativePath) {
        affectedFileSet.add(dep.relativePath)
        if (
          dep.relationshipType === 'TESTS'
          || /(?:^|\/)(?:tests?|__tests__)\/|(?:\.(?:test|spec)\.|^test_.*_?\.py$|_test\.py$)/i.test(dep.relativePath)
        ) {
          affectedTestSet.add(dep.relativePath)
        }
      }
    }

    return {
      target,
      matchedNodeLabels: nodes.map(n => n.label),
      dependents: trimmed,
      affectedFiles: Array.from(affectedFileSet).sort(),
      affectedTests: Array.from(affectedTestSet).sort(),
      truncated,
    }
  }

  private walkRecursive(
    seedIds: readonly string[],
    direction: 'outgoing' | 'incoming',
    maxDepth: number,
    limit: number,
    minConf: number,
    relTypes?: readonly RelationshipType[],
  ): GraphEdgeNeighbor[] {
    if (seedIds.length === 0) return []
    const seedPlaceholders = seedIds.map(() => '?').join(', ')
    const typeFilter = relTypes && relTypes.length > 0
      ? ` AND r.relationship_type IN (${relTypes.map(() => '?').join(', ')})`
      : ''

    const joinSourceCol = direction === 'outgoing' ? 'r.source_node_id' : 'r.target_node_id'
    const joinNextCol = direction === 'outgoing' ? 'r.target_node_id' : 'r.source_node_id'

    const sql = `
      WITH RECURSIVE seeds(node_id) AS (
        SELECT id FROM graph_nodes WHERE project_id = ? AND id IN (${seedPlaceholders})
      ),
      walk(node_id, depth, visited, via_node_id, rel_type, edge_origin, res_status, confidence, evidence, start_line, end_line) AS (
        SELECT
          ${joinNextCol} AS node_id,
          1 AS depth,
          ',' || s.node_id || ',' || ${joinNextCol} || ',' AS visited,
          s.node_id AS via_node_id,
          r.relationship_type AS rel_type,
          r.edge_origin AS edge_origin,
          r.resolution_status AS res_status,
          r.confidence AS confidence,
          r.evidence AS evidence,
          r.start_line AS start_line,
          r.end_line AS end_line
        FROM seeds s
        JOIN relationships r ON ${joinSourceCol} = s.node_id
        WHERE r.project_id = ?
          AND r.confidence >= ?
          AND ${joinNextCol} != s.node_id
          ${typeFilter}

        UNION ALL

        SELECT
          ${joinNextCol} AS node_id,
          w.depth + 1 AS depth,
          w.visited || ${joinNextCol} || ',' AS visited,
          w.node_id AS via_node_id,
          r.relationship_type AS rel_type,
          r.edge_origin AS edge_origin,
          r.resolution_status AS res_status,
          r.confidence AS confidence,
          r.evidence AS evidence,
          r.start_line AS start_line,
          r.end_line AS end_line
        FROM walk w
        JOIN relationships r ON ${joinSourceCol} = w.node_id
        WHERE r.project_id = ?
          AND w.depth < ?
          AND r.confidence >= ?
          AND INSTR(w.visited, ',' || ${joinNextCol} || ',') = 0
          ${typeFilter}
      ),
      ranked AS (
        SELECT
          w.*,
          ROW_NUMBER() OVER (PARTITION BY w.node_id, w.rel_type ORDER BY w.depth ASC, w.confidence DESC) AS rn
        FROM walk w
      )
      SELECT
        r.node_id,
        r.depth,
        r.rel_type,
        r.edge_origin,
        r.res_status,
        r.confidence,
        r.evidence,
        vn.label AS via_label,
        r.start_line,
        r.end_line,
        gn.node_kind,
        gn.label,
        f.relative_path AS file_path
      FROM ranked r
      JOIN graph_nodes gn ON gn.id = r.node_id
      JOIN graph_nodes vn ON vn.id = r.via_node_id
      LEFT JOIN files f ON f.id = gn.file_id
      WHERE r.rn = 1
      ORDER BY r.depth ASC, r.confidence DESC, gn.label ASC
      LIMIT ?;
    `

    const typeParams: SQLInputValue[] = relTypes ? [...relTypes] : []
    const params: SQLInputValue[] = [
      this.projectId,
      ...seedIds,
      this.projectId,
      minConf,
      ...typeParams,
      this.projectId,
      maxDepth,
      minConf,
      ...typeParams,
      limit,
    ]

    const rows = this.store.db.prepare(sql).all(...params)
    return rows.map(row => ({
      nodeId: qStr(row, 'node_id'),
      nodeKind: qStr(row, 'node_kind') as GraphNodeKind,
      label: qStr(row, 'label'),
      relativePath: qOptStr(row, 'file_path'),
      depth: qNum(row, 'depth'),
      relationshipType: qStr(row, 'rel_type') as RelationshipType,
      edgeOrigin: qStr(row, 'edge_origin') as EdgeOrigin,
      resolutionStatus: qStr(row, 'res_status') as ResolutionStatus,
      confidence: qNum(row, 'confidence'),
      evidence: redactSourceSecrets(qStr(row, 'evidence')),
      viaNodeLabel: qStr(row, 'via_label'),
      startLine: qNum(row, 'start_line'),
      endLine: qNum(row, 'end_line'),
    }))
  }

  /** Find shortest bounded path between two targets using BFS over persisted graph edges. */
  queryPath(
    fromTarget: string,
    toTarget: string,
    options?: { maxDepth?: number; directed?: boolean },
  ): GraphPathResult {
    const starts = this.resolveTargetNodes(fromTarget, 3)
    const ends = new Set(this.resolveTargetNodes(toTarget, 5).map(n => n.id))
    const maxDepth = clampDepth(options?.maxDepth ?? 6)
    const directed = options?.directed ?? true

    if (starts.length === 0 || ends.size === 0) {
      return { from: fromTarget, to: toTarget, found: false, steps: [] }
    }

    const relRows = this.store.db
      .prepare(
        `SELECT r.source_node_id, r.target_node_id, r.relationship_type, r.edge_origin, r.resolution_status,
                r.confidence, r.start_line, sn.label AS source_label, tn.label AS target_label,
                sf.relative_path AS source_path
         FROM relationships r
         JOIN graph_nodes sn ON sn.id = r.source_node_id
         JOIN graph_nodes tn ON tn.id = r.target_node_id
         LEFT JOIN files sf ON sf.id = r.source_file_id
         WHERE r.project_id = ?;`,
      )
      .all(this.projectId)

    const adj = new Map<
      string,
      Array<{
        nextNodeId: string
        step: GraphPathStep
      }>
    >()

    const pushAdj = (fromId: string, nextId: string, step: GraphPathStep) => {
      const list = adj.get(fromId)
      if (list) list.push({ nextNodeId: nextId, step })
      else adj.set(fromId, [{ nextNodeId: nextId, step }])
    }

    for (const r of relRows) {
      const sourceLabel = qStr(r, 'source_label')
      const targetLabel = qStr(r, 'target_label')
      const sourceNodeId = qStr(r, 'source_node_id')
      const targetNodeId = qStr(r, 'target_node_id')
      const forwardStep: GraphPathStep = {
        fromLabel: sourceLabel,
        toLabel: targetLabel,
        relationshipType: qStr(r, 'relationship_type') as RelationshipType,
        edgeOrigin: qStr(r, 'edge_origin') as EdgeOrigin,
        resolutionStatus: qStr(r, 'resolution_status') as ResolutionStatus,
        confidence: qNum(r, 'confidence'),
        sourceRelativePath: qOptStr(r, 'source_path'),
        startLine: qNum(r, 'start_line'),
      }
      pushAdj(sourceNodeId, targetNodeId, forwardStep)
      if (!directed) {
        pushAdj(targetNodeId, sourceNodeId, {
          ...forwardStep,
          fromLabel: targetLabel,
          toLabel: sourceLabel,
        })
      }
    }

    const queue: Array<{ nodeId: string; path: GraphPathStep[] }> = starts.map(s => ({
      nodeId: s.id,
      path: [],
    }))
    const visited = new Set<string>(starts.map(s => s.id))

    while (queue.length > 0) {
      const current = queue.shift()
      if (!current) break
      if (ends.has(current.nodeId) && current.path.length > 0) {
        return { from: fromTarget, to: toTarget, found: true, steps: current.path }
      }
      if (current.path.length >= maxDepth) continue

      for (const edge of adj.get(current.nodeId) ?? []) {
        if (ends.has(edge.nextNodeId)) {
          return {
            from: fromTarget,
            to: toTarget,
            found: true,
            steps: [...current.path, edge.step],
          }
        }
        if (visited.has(edge.nextNodeId)) continue
        visited.add(edge.nextNodeId)
        queue.push({ nodeId: edge.nextNodeId, path: [...current.path, edge.step] })
      }
    }

    return { from: fromTarget, to: toTarget, found: false, steps: [] }
  }

  /** Detect file-level `IMPORTS` dependency cycles via bounded recursive SQLite CTE. */
  detectCycles(maxDepth: number = 5, limit: number = 20): DependencyCycle[] {
    const safeDepth = clampDepth(maxDepth)
    const safeLimit = clampNodes(limit, 20)
    const sql = `
      WITH RECURSIVE cycle_walk(start_id, current_id, depth, visited_ids, path_labels) AS (
        SELECT
          r.source_node_id AS start_id,
          r.target_node_id AS current_id,
          1 AS depth,
          ',' || r.source_node_id || ',' || r.target_node_id || ',' AS visited_ids,
          sn.label || ' -> ' || tn.label AS path_labels
        FROM relationships r
        JOIN graph_nodes sn ON sn.id = r.source_node_id AND sn.node_kind = 'file'
        JOIN graph_nodes tn ON tn.id = r.target_node_id AND tn.node_kind = 'file'
        WHERE r.project_id = ?
          AND r.relationship_type = 'IMPORTS'
          AND r.source_node_id != r.target_node_id

        UNION ALL

        SELECT
          cw.start_id,
          r.target_node_id AS current_id,
          cw.depth + 1 AS depth,
          cw.visited_ids || r.target_node_id || ',' AS visited_ids,
          cw.path_labels || ' -> ' || tn.label AS path_labels
        FROM cycle_walk cw
        JOIN relationships r ON r.source_node_id = cw.current_id
        JOIN graph_nodes tn ON tn.id = r.target_node_id AND tn.node_kind = 'file'
        WHERE r.project_id = ?
          AND r.relationship_type = 'IMPORTS'
          AND cw.depth < ?
          AND (
            r.target_node_id = cw.start_id
            OR INSTR(cw.visited_ids, ',' || r.target_node_id || ',') = 0
          )
      )
      SELECT DISTINCT path_labels
      FROM cycle_walk
      WHERE current_id = start_id AND depth >= 2
      LIMIT ?;
    `
    const rows = this.store.db.prepare(sql).all(this.projectId, this.projectId, safeDepth, safeLimit)

    const seenNormalized = new Set<string>()
    const cycles: DependencyCycle[] = []
    for (const row of rows) {
      const files = qStr(row, 'path_labels').split(' -> ')
      const body = files.slice(0, -1)
      const canonical = [...body].sort().join('\0')
      if (seenNormalized.has(canonical)) continue
      seenNormalized.add(canonical)
      cycles.push({ files })
    }
    return cycles
  }

  /** Group repository files and symbols by top module directory boundaries. */
  queryBoundaries(limit: number = 12): ModuleBoundarySummary[] {
    const fileRows = this.store.db
      .prepare(
        `SELECT f.id, f.relative_path, COUNT(s.id) AS symbol_count
         FROM files f
         LEFT JOIN symbols s ON s.file_id = f.id
         WHERE f.project_id = ?
         GROUP BY f.id;`,
      )
      .all(this.projectId)

    const extRows = this.store.db
      .prepare(
        `SELECT sf.relative_path AS source_path, tn.label AS ext_name
         FROM relationships r
         JOIN files sf ON sf.id = r.source_file_id
         JOIN graph_nodes tn ON tn.id = r.target_node_id AND tn.node_kind = 'external_module'
         WHERE r.project_id = ? AND r.relationship_type = 'IMPORTS';`,
      )
      .all(this.projectId)

    const dirKey = (relPath: string): string => {
      const parts = relPath.split('/')
      if (parts.length <= 1) return '.'
      if (parts.length >= 3 && (parts[0] === 'packages' || parts[0] === 'apps' || parts[0] === 'src')) {
        return `${parts[0]}/${parts[1]}`
      }
      return parts[0] ?? '.'
    }

    const byDir = new Map<string, { fileCount: number; symbolCount: number; exts: Set<string> }>()
    for (const row of fileRows) {
      const key = dirKey(qStr(row, 'relative_path'))
      let entry = byDir.get(key)
      if (!entry) {
        entry = { fileCount: 0, symbolCount: 0, exts: new Set() }
        byDir.set(key, entry)
      }
      entry.fileCount += 1
      entry.symbolCount += qNum(row, 'symbol_count')
    }

    for (const ext of extRows) {
      const key = dirKey(qStr(ext, 'source_path'))
      byDir.get(key)?.exts.add(qStr(ext, 'ext_name'))
    }

    return Array.from(byDir.entries())
      .map(([moduleDirectory, data]) => ({
        moduleDirectory,
        fileCount: data.fileCount,
        symbolCount: data.symbolCount,
        externalDependencies: Array.from(data.exts).sort().slice(0, 12),
      }))
      .sort((a, b) => b.fileCount - a.fileCount || a.moduleDirectory.localeCompare(b.moduleDirectory))
      .slice(0, limit)
  }

  /** Build compact project architecture summary for tools and `agent/pre-step`. */
  architectureSummary(): ArchitectureSummary {
    const stats = this.store.getStats()
    const topDirectories = this.queryBoundaries(8)

    const hubRows = this.store.db
      .prepare(
        `SELECT f.relative_path,
                (SELECT COUNT(*) FROM symbols s WHERE s.file_id = f.id) AS symbol_count,
                (SELECT COUNT(*) FROM relationships r JOIN graph_nodes gn ON gn.id = r.target_node_id WHERE gn.file_id = f.id) AS in_deg,
                (SELECT COUNT(*) FROM relationships r WHERE r.source_file_id = f.id) AS out_deg
         FROM files f
         WHERE f.project_id = ?
         ORDER BY (in_deg + out_deg) DESC, symbol_count DESC
         LIMIT 6;`,
      )
      .all(this.projectId)

    const externals = this.store
      .listExternalModules()
      .filter(m => m.ecosystem !== 'unresolved-local')
      .map(m => m.moduleName)

    const cyclesCount = this.detectCycles(4, 10).length

    return {
      projectId: this.projectId,
      fileCount: stats.fileCount,
      symbolCount: stats.symbolCount,
      externalModuleCount: stats.externalModuleCount,
      relationshipCount: stats.relationshipCount,
      topDirectories,
      hubFiles: hubRows.map(h => ({
        relativePath: qStr(h, 'relative_path'),
        symbolCount: qNum(h, 'symbol_count'),
        inDegree: qNum(h, 'in_deg'),
        outDegree: qNum(h, 'out_deg'),
      })),
      externalDependencies: Array.from(new Set(externals)).sort().slice(0, 15),
      cyclesCount,
    }
  }
}

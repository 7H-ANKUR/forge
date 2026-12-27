/**
 * Single-writer serialized SQLite project memory store with WAL concurrent reads.
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite'
import { ForgeMemoryStoreError } from './error.ts'
import { readGitHead } from './identity.ts'
import { FORGE_MEMORY_SCHEMA_VERSION, openProjectMemoryDatabase } from './schema.ts'
import type {
  EdgeOrigin,
  ExternalModuleRecord,
  FileRecord,
  GraphCommitBatch,
  GraphCommitBatchResult,
  GraphNodeKind,
  GraphNodeRecord,
  IndexJobRecord,
  IndexJobStatus,
  IndexVersionRecord,
  MemoryActivityAction,
  MemoryActivityRecord,
  MemoryDetailRecord,
  MemoryEvidenceRecord,
  MemoryFtsMatch,
  MemoryJournalMode,
  MemoryListFilter,
  MemoryOverviewStats,
  MemoryRecord,
  MemorySettingsRecord,
  MemorySortOrder,
  MemorySourceType,
  MemoryType,
  MemoryValidityStatus,
  MemoryWriteInput,
  NodeEndpointRef,
  ProjectGraphStats,
  ProjectIdentity,
  ProjectRecord,
  RelationshipRecord,
  RelationshipType,
  ResolutionStatus,
  SymbolKind,
  SymbolRecord,
} from './types.ts'

export interface ProjectMemoryStoreOptions {
  identity: ProjectIdentity
  journalMode?: MemoryJournalMode
}

type SqlRow = Record<string, SQLOutputValue>

function strCol(row: SqlRow, key: string): string {
  const v = row[key]
  return typeof v === 'string' ? v : String(v ?? '')
}

function optStrCol(row: SqlRow, key: string): string | null {
  const v = row[key]
  if (v === null || v === undefined) return null
  return typeof v === 'string' ? v : String(v)
}

function numCol(row: SqlRow, key: string): number {
  const v = row[key]
  if (typeof v === 'number') return v
  if (typeof v === 'bigint') return Number(v)
  return Number(v ?? 0)
}

function optNumCol(row: SqlRow, key: string): number | null {
  const v = row[key]
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return v
  if (typeof v === 'bigint') return Number(v)
  return Number(v)
}

function mapFileRow(row: SqlRow): FileRecord {
  return {
    id: strCol(row, 'id'),
    projectId: strCol(row, 'project_id'),
    relativePath: strCol(row, 'relative_path'),
    language: strCol(row, 'language'),
    contentHash: strCol(row, 'content_hash'),
    sizeBytes: numCol(row, 'size_bytes'),
    lineCount: numCol(row, 'line_count'),
    mtimeMs: numCol(row, 'mtime_ms'),
    indexedAt: numCol(row, 'indexed_at'),
  }
}

function mapSymbolRow(row: SqlRow): SymbolRecord {
  return {
    id: strCol(row, 'id'),
    projectId: strCol(row, 'project_id'),
    fileId: strCol(row, 'file_id'),
    symbolType: strCol(row, 'symbol_type') as SymbolKind,
    name: strCol(row, 'name'),
    qualifiedName: strCol(row, 'qualified_name'),
    signature: strCol(row, 'signature'),
    startLine: numCol(row, 'start_line'),
    endLine: numCol(row, 'end_line'),
    startCol: numCol(row, 'start_col'),
    endCol: numCol(row, 'end_col'),
    isExported: numCol(row, 'is_exported') === 1,
    contentHash: strCol(row, 'content_hash'),
  }
}

function mapGraphNodeRow(row: SqlRow): GraphNodeRecord {
  return {
    id: strCol(row, 'id'),
    projectId: strCol(row, 'project_id'),
    nodeKind: strCol(row, 'node_kind') as GraphNodeKind,
    refId: strCol(row, 'ref_id'),
    label: strCol(row, 'label'),
    fileId: optStrCol(row, 'file_id'),
  }
}

function mapRelationshipRow(row: SqlRow): RelationshipRecord {
  return {
    id: strCol(row, 'id'),
    projectId: strCol(row, 'project_id'),
    sourceNodeId: strCol(row, 'source_node_id'),
    targetNodeId: strCol(row, 'target_node_id'),
    relationshipType: strCol(row, 'relationship_type') as RelationshipType,
    edgeOrigin: strCol(row, 'edge_origin') as EdgeOrigin,
    resolutionStatus: strCol(row, 'resolution_status') as ResolutionStatus,
    confidence: numCol(row, 'confidence'),
    evidence: strCol(row, 'evidence'),
    sourceFileId: strCol(row, 'source_file_id'),
    startLine: numCol(row, 'start_line'),
    endLine: numCol(row, 'end_line'),
  }
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string')
  } catch (_badJson: unknown) {
    // Malformed JSON metadata defaults safely to an empty list.
    return []
  }
}

function buildFtsMatchQuery(raw: string): string {
  const tokens = raw
    .replace(/[^\p{L}\p{N}_./-]+/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter(token => token.length >= 2)
    .slice(0, 12)
  if (tokens.length === 0) return ''
  return tokens.map(token => `"${token.replaceAll('"', '""')}"*`).join(' OR ')
}

function mapEvidenceRow(row: SqlRow): MemoryEvidenceRecord {
  return {
    id: strCol(row, 'id'),
    memoryId: strCol(row, 'memory_id'),
    projectId: strCol(row, 'project_id'),
    sourceType: strCol(row, 'source_type') as MemorySourceType,
    reference: strCol(row, 'reference'),
    lineStart: optNumCol(row, 'line_start'),
    lineEnd: optNumCol(row, 'line_end'),
    fileHash: optStrCol(row, 'file_hash'),
    gitCommit: optStrCol(row, 'git_commit'),
    excerpt: optStrCol(row, 'excerpt'),
    verified: numCol(row, 'verified') === 1,
    isStale: numCol(row, 'is_stale') === 1,
    staleReason: optStrCol(row, 'stale_reason'),
    createdAt: numCol(row, 'created_at'),
    lastCheckedAt: optNumCol(row, 'last_checked_at'),
  }
}

function mapMemoryBaseRow(
  row: SqlRow,
  evidence: readonly MemoryEvidenceRecord[],
): MemoryRecord {
  const firstVerified = evidence.find(item => item.verified) ?? evidence[0] ?? null
  return {
    id: strCol(row, 'id'),
    projectId: strCol(row, 'project_id'),
    memoryType: strCol(row, 'memory_type') as MemoryType,
    title: strCol(row, 'title'),
    content: strCol(row, 'content'),
    summary: strCol(row, 'summary'),
    rationale: optStrCol(row, 'rationale'),
    alternatives: parseStringArray(strCol(row, 'alternatives_json')),
    tradeoffs: parseStringArray(strCol(row, 'tradeoffs_json')),
    relatedFiles: parseStringArray(strCol(row, 'related_files_json')),
    relatedSymbols: parseStringArray(strCol(row, 'related_symbols_json')),
    sessionId: optStrCol(row, 'session_id'),
    sourceType: strCol(row, 'source_type') as MemorySourceType,
    confidence: numCol(row, 'confidence'),
    validityStatus: strCol(row, 'validity_status') as MemoryValidityStatus,
    stalenessReason: optStrCol(row, 'staleness_reason'),
    contentHash: strCol(row, 'content_hash'),
    createdAt: numCol(row, 'created_at'),
    updatedAt: numCol(row, 'updated_at'),
    lastVerifiedAt: optNumCol(row, 'last_verified_at'),
    evidenceCount: evidence.length,
    primaryEvidence: firstVerified,
  }
}

function mapActivityRow(row: SqlRow): MemoryActivityRecord {
  return {
    id: strCol(row, 'id'),
    projectId: strCol(row, 'project_id'),
    memoryId: optStrCol(row, 'memory_id'),
    action: strCol(row, 'action') as MemoryActivityAction,
    summary: strCol(row, 'summary'),
    timestamp: numCol(row, 'timestamp'),
  }
}

function orderByClause(sort: MemorySortOrder | undefined): string {
  switch (sort) {
    case 'oldest':
      return 'created_at ASC, id ASC'
    case 'confidence_desc':
      return 'confidence DESC, updated_at DESC'
    case 'confidence_asc':
      return 'confidence ASC, updated_at DESC'
    case 'verified_recent':
      return 'COALESCE(last_verified_at, 0) DESC, updated_at DESC'
    case 'recent':
    default:
      return 'updated_at DESC, created_at DESC'
  }
}

/**
 * Isolated per-project SQLite database store (`memory.sqlite`).
 * All writes flow sequentially through an exclusive transaction queue while WAL reads stay concurrent.
 */
export class ProjectMemoryStore {
  readonly identity: ProjectIdentity
  readonly db: DatabaseSync
  private writeQueue: Promise<void> = Promise.resolve()
  private closed = false

  constructor(options: ProjectMemoryStoreOptions) {
    this.identity = options.identity
    this.db = openProjectMemoryDatabase(options.identity.dbPath, {
      journalMode: options.journalMode ?? 'wal',
    })
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new ForgeMemoryStoreError('STORE_CLOSED', `Memory store for ${this.identity.projectId} is closed`)
    }
  }

  /**
   * Execute a serialized read-write operation inside `BEGIN IMMEDIATE ... COMMIT`.
   */
  enqueueWrite<T>(task: (db: DatabaseSync) => T): Promise<T> {
    this.assertOpen()
    const run = this.writeQueue.then(() => {
      this.assertOpen()
      this.db.exec('BEGIN IMMEDIATE;')
      try {
        const result = task(this.db)
        this.db.exec('COMMIT;')
        return result
      } catch (error: unknown) {
        try {
          this.db.exec('ROLLBACK;')
        } catch (_rollbackErr: unknown) {
          // A closed connection already rolled back; surface the primary write failure.
        }
        if (error instanceof ForgeMemoryStoreError) throw error
        throw new ForgeMemoryStoreError('WRITE_FAILED', 'Project memory write transaction failed', { cause: error })
      }
    })
    this.writeQueue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /**
   * Ensure the `projects` row exists for this store's canonical identity and recover stale jobs.
   */
  async ensureProject(displayNameOverride?: string): Promise<ProjectRecord> {
    const now = Date.now()
    const displayName = displayNameOverride ?? this.identity.displayName
    return this.enqueueWrite((db) => {
      const existing = db
        .prepare(
          'SELECT id, root_path, remote_url, display_name, schema_version, created_at, updated_at FROM projects WHERE id = ?;',
        )
        .get(this.identity.projectId)

      if (existing) {
        db.prepare(
          'UPDATE projects SET root_path = ?, remote_url = ?, display_name = ?, schema_version = ?, updated_at = ? WHERE id = ?;',
        ).run(
          this.identity.canonicalRoot,
          this.identity.remoteUrl,
          displayName,
          FORGE_MEMORY_SCHEMA_VERSION,
          now,
          this.identity.projectId,
        )
        return {
          id: strCol(existing, 'id'),
          rootPath: this.identity.canonicalRoot,
          remoteUrl: this.identity.remoteUrl,
          displayName,
          schemaVersion: FORGE_MEMORY_SCHEMA_VERSION,
          createdAt: numCol(existing, 'created_at'),
          updatedAt: now,
        }
      }

      db.prepare(
        'INSERT INTO projects (id, root_path, remote_url, display_name, schema_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?);',
      ).run(
        this.identity.projectId,
        this.identity.canonicalRoot,
        this.identity.remoteUrl,
        displayName,
        FORGE_MEMORY_SCHEMA_VERSION,
        now,
        now,
      )

      return {
        id: this.identity.projectId,
        rootPath: this.identity.canonicalRoot,
        remoteUrl: this.identity.remoteUrl,
        displayName,
        schemaVersion: FORGE_MEMORY_SCHEMA_VERSION,
        createdAt: now,
        updatedAt: now,
      }
    })
  }

  /** Mark any previously `running` index jobs as `interrupted` after an unexpected exit. */
  async markInterruptedJobs(): Promise<number> {
    const now = Date.now()
    return this.enqueueWrite((db) => {
      const info = db
        .prepare(
          `UPDATE index_jobs
           SET status = 'interrupted',
               finished_at = COALESCE(finished_at, ?),
               error_message = COALESCE(error_message, 'Process terminated before job completion')
           WHERE project_id = ? AND status = 'running';`,
        )
        .run(now, this.identity.projectId)
      return Number(info.changes)
    })
  }

  /** Start tracking a new indexing run. */
  async startIndexJob(jobId: string = `job:${randomUUID()}`): Promise<IndexJobRecord> {
    await this.ensureProject()
    const now = Date.now()
    return this.enqueueWrite((db) => {
      db.prepare(
        `INSERT INTO index_jobs (id, project_id, status, started_at, finished_at, files_scanned, files_indexed, files_removed, error_message)
         VALUES (?, ?, 'running', ?, NULL, 0, 0, 0, NULL);`,
      ).run(jobId, this.identity.projectId, now)
      return {
        id: jobId,
        projectId: this.identity.projectId,
        status: 'running',
        startedAt: now,
        finishedAt: null,
        filesScanned: 0,
        filesIndexed: 0,
        filesRemoved: 0,
        errorMessage: null,
      }
    })
  }

  /** Mark an active indexing run finished with final counts. */
  async finishIndexJob(
    jobId: string,
    update: {
      status: Exclude<IndexJobStatus, 'running'>
      filesScanned: number
      filesIndexed: number
      filesRemoved: number
      errorMessage?: string | null
    },
  ): Promise<void> {
    const now = Date.now()
    await this.enqueueWrite((db) => {
      db.prepare(
        `UPDATE index_jobs
         SET status = ?, finished_at = ?, files_scanned = ?, files_indexed = ?, files_removed = ?, error_message = ?
         WHERE id = ? AND project_id = ?;`,
      ).run(
        update.status,
        now,
        update.filesScanned,
        update.filesIndexed,
        update.filesRemoved,
        update.errorMessage ?? null,
        jobId,
        this.identity.projectId,
      )
    })
  }

  /** Read the current git HEAD commit hash for this project's canonical root, or null. */
  readGitHead(): string | null {
    return readGitHead(this.identity.canonicalRoot)
  }

  /** Record a version snapshot after a completed index run. */
  async recordIndexVersion(input: {
    parserVersion: string
    gitHead?: string | null
  }): Promise<IndexVersionRecord> {
    const now = Date.now()
    const id = `ver:${randomUUID()}`
    return this.enqueueWrite((db) => {
      const counts = db
        .prepare(
          `SELECT
            (SELECT COUNT(*) FROM files WHERE project_id = ?) AS file_count,
            (SELECT COUNT(*) FROM symbols WHERE project_id = ?) AS symbol_count,
            (SELECT COUNT(*) FROM relationships WHERE project_id = ?) AS rel_count;`,
        )
        .get(this.identity.projectId, this.identity.projectId, this.identity.projectId) ?? {}

      const fileCount = numCol(counts, 'file_count')
      const symbolCount = numCol(counts, 'symbol_count')
      const relationshipCount = numCol(counts, 'rel_count')

      db.prepare(
        `INSERT INTO index_versions (id, project_id, schema_version, parser_version, git_head, file_count, symbol_count, relationship_count, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      ).run(
        id,
        this.identity.projectId,
        FORGE_MEMORY_SCHEMA_VERSION,
        input.parserVersion,
        input.gitHead ?? null,
        fileCount,
        symbolCount,
        relationshipCount,
        now,
      )

      return {
        id,
        projectId: this.identity.projectId,
        schemaVersion: FORGE_MEMORY_SCHEMA_VERSION,
        parserVersion: input.parserVersion,
        gitHead: input.gitHead ?? null,
        fileCount,
        symbolCount,
        relationshipCount,
        recordedAt: now,
      }
    })
  }

  /**
   * Apply deletions, strict in-place renames, file/symbol upserts, external module registration,
   * and relationship updates in a single atomic transaction.
   */
  async commitGraphBatch(batch: GraphCommitBatch): Promise<GraphCommitBatchResult> {
    await this.ensureProject()
    const projectId = this.identity.projectId
    const now = Date.now()

    return this.enqueueWrite((db) => {
      let filesDeleted = 0
      let filesRenamed = 0
      let filesUpserted = 0
      let symbolsUpserted = 0
      let relationshipsWritten = 0

      const selectFileByPath = db.prepare(
        'SELECT id, relative_path, content_hash FROM files WHERE project_id = ? AND relative_path = ?;',
      )
      const deleteFileById = db.prepare('DELETE FROM files WHERE id = ?;')
      const deleteGraphNodesForFile = db.prepare(
        'DELETE FROM graph_nodes WHERE project_id = ? AND file_id = ?;',
      )

      for (const deletedPath of batch.deletedPaths ?? []) {
        const existing = selectFileByPath.get(projectId, deletedPath)
        if (!existing) continue
        const existingId = strCol(existing, 'id')
        deleteGraphNodesForFile.run(projectId, existingId)
        const res = deleteFileById.run(existingId)
        filesDeleted += Number(res.changes)
      }

      const updateFilePathStmt = db.prepare(
        `UPDATE files
         SET relative_path = ?, content_hash = ?, size_bytes = ?, line_count = ?, mtime_ms = ?, indexed_at = ?
         WHERE id = ?;`,
      )
      const updateFileNodeLabelStmt = db.prepare(
        `UPDATE graph_nodes
         SET label = ?
         WHERE project_id = ? AND node_kind = 'file' AND ref_id = ?;`,
      )

      for (const rename of batch.renames ?? []) {
        const existing = selectFileByPath.get(projectId, rename.oldRelativePath)
        if (!existing) continue
        const existingId = strCol(existing, 'id')
        updateFilePathStmt.run(
          rename.newRelativePath,
          rename.contentHash,
          rename.sizeBytes,
          rename.lineCount,
          rename.mtimeMs,
          now,
          existingId,
        )
        updateFileNodeLabelStmt.run(rename.newRelativePath, projectId, existingId)
        filesRenamed += 1
      }

      const insertFileStmt = db.prepare(
        `INSERT INTO files (id, project_id, relative_path, language, content_hash, size_bytes, line_count, mtime_ms, indexed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      )
      const updateFileMetaStmt = db.prepare(
        `UPDATE files
         SET language = ?, content_hash = ?, size_bytes = ?, line_count = ?, mtime_ms = ?, indexed_at = ?
         WHERE id = ?;`,
      )
      const upsertNodeStmt = db.prepare(
        `INSERT INTO graph_nodes (id, project_id, node_kind, ref_id, label, file_id)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, node_kind, ref_id) DO UPDATE SET
           label = excluded.label,
           file_id = excluded.file_id;`,
      )
      const listFileSymbolsStmt = db.prepare(
        'SELECT id, symbol_type, qualified_name FROM symbols WHERE project_id = ? AND file_id = ?;',
      )
      const deleteSymbolStmt = db.prepare('DELETE FROM symbols WHERE id = ?;')
      const deleteNodeByRefStmt = db.prepare(
        'DELETE FROM graph_nodes WHERE project_id = ? AND node_kind = ? AND ref_id = ?;',
      )
      const insertSymbolStmt = db.prepare(
        `INSERT INTO symbols (id, project_id, file_id, symbol_type, name, qualified_name, signature, start_line, end_line, start_col, end_col, is_exported, content_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      )
      const updateSymbolStmt = db.prepare(
        `UPDATE symbols
         SET name = ?, signature = ?, start_line = ?, end_line = ?, start_col = ?, end_col = ?, is_exported = ?, content_hash = ?
         WHERE id = ?;`,
      )

      const fileIdByPath = new Map<string, string>()
      for (const row of db.prepare('SELECT id, relative_path FROM files WHERE project_id = ?;').all(projectId)) {
        fileIdByPath.set(strCol(row, 'relative_path'), strCol(row, 'id'))
      }

      const symbolNodeKey = (fileId: string, symbolType: SymbolKind, qualifiedName: string): string =>
        `${fileId}\0${symbolType}\0${qualifiedName}`
      const symbolIdCache = new Map<string, string>()

      for (const file of batch.upsertedFiles ?? []) {
        let fileId = fileIdByPath.get(file.relativePath)
        const indexedAt = file.indexedAt ?? now
        if (!fileId) {
          fileId = `file:${randomUUID()}`
          insertFileStmt.run(
            fileId,
            projectId,
            file.relativePath,
            file.language,
            file.contentHash,
            file.sizeBytes,
            file.lineCount,
            file.mtimeMs,
            indexedAt,
          )
          fileIdByPath.set(file.relativePath, fileId)
        } else {
          updateFileMetaStmt.run(
            file.language,
            file.contentHash,
            file.sizeBytes,
            file.lineCount,
            file.mtimeMs,
            indexedAt,
            fileId,
          )
        }

        upsertNodeStmt.run(`node:file:${fileId}`, projectId, 'file', fileId, file.relativePath, fileId)

        const existingSymbols = new Map<string, string>()
        for (const symRow of listFileSymbolsStmt.all(projectId, fileId)) {
          existingSymbols.set(
            `${strCol(symRow, 'symbol_type')}\0${strCol(symRow, 'qualified_name')}`,
            strCol(symRow, 'id'),
          )
        }

        const retainedNaturalKeys = new Set<string>()
        for (const sym of file.symbols) {
          const natKey = `${sym.symbolType}\0${sym.qualifiedName}`
          retainedNaturalKeys.add(natKey)
          let symId = existingSymbols.get(natKey)
          if (!symId) {
            symId = `sym:${randomUUID()}`
            insertSymbolStmt.run(
              symId,
              projectId,
              fileId,
              sym.symbolType,
              sym.name,
              sym.qualifiedName,
              sym.signature,
              sym.startLine,
              sym.endLine,
              sym.startCol,
              sym.endCol,
              sym.isExported ? 1 : 0,
              sym.contentHash,
            )
          } else {
            updateSymbolStmt.run(
              sym.name,
              sym.signature,
              sym.startLine,
              sym.endLine,
              sym.startCol,
              sym.endCol,
              sym.isExported ? 1 : 0,
              sym.contentHash,
              symId,
            )
          }
          upsertNodeStmt.run(`node:sym:${symId}`, projectId, 'symbol', symId, sym.qualifiedName, fileId)
          symbolIdCache.set(symbolNodeKey(fileId, sym.symbolType, sym.qualifiedName), symId)
          symbolsUpserted += 1
        }

        for (const [natKey, oldSymId] of existingSymbols) {
          if (retainedNaturalKeys.has(natKey)) continue
          deleteNodeByRefStmt.run(projectId, 'symbol', oldSymId)
          deleteSymbolStmt.run(oldSymId)
        }

        filesUpserted += 1
      }

      const deleteRelsByFileStmt = db.prepare(
        'DELETE FROM relationships WHERE project_id = ? AND source_file_id = ?;',
      )
      for (const relPath of batch.replaceRelationshipsForPaths ?? []) {
        const fid = fileIdByPath.get(relPath)
        if (fid) {
          deleteRelsByFileStmt.run(projectId, fid)
        }
      }

      const selectExtModStmt = db.prepare(
        'SELECT id FROM external_modules WHERE project_id = ? AND module_name = ? AND ecosystem = ?;',
      )
      const insertExtModStmt = db.prepare(
        'INSERT INTO external_modules (id, project_id, module_name, ecosystem) VALUES (?, ?, ?, ?);',
      )
      const selectNodeIdStmt = db.prepare(
        'SELECT id FROM graph_nodes WHERE project_id = ? AND node_kind = ? AND ref_id = ?;',
      )
      const selectSymbolIdStmt = db.prepare(
        'SELECT id FROM symbols WHERE project_id = ? AND file_id = ? AND symbol_type = ? AND qualified_name = ?;',
      )
      const insertRelStmt = db.prepare(
        `INSERT INTO relationships (id, project_id, source_node_id, target_node_id, relationship_type, edge_origin, resolution_status, confidence, evidence, source_file_id, start_line, end_line)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      )

      const resolveNodeId = (endpoint: NodeEndpointRef): string | null => {
        if (endpoint.kind === 'file') {
          const fileId = fileIdByPath.get(endpoint.relativePath)
          if (!fileId) return null
          const row = selectNodeIdStmt.get(projectId, 'file', fileId)
          return row ? strCol(row, 'id') : null
        }
        if (endpoint.kind === 'symbol') {
          const fileId = fileIdByPath.get(endpoint.fileRelativePath)
          if (!fileId) return null
          const cached = symbolIdCache.get(symbolNodeKey(fileId, endpoint.symbolType, endpoint.qualifiedName))
          const symRow = cached === undefined
            ? selectSymbolIdStmt.get(projectId, fileId, endpoint.symbolType, endpoint.qualifiedName)
            : undefined
          const symId = cached ?? (symRow ? strCol(symRow, 'id') : undefined)
          if (!symId) return null
          const row = selectNodeIdStmt.get(projectId, 'symbol', symId)
          return row ? strCol(row, 'id') : null
        }
        const existingExt = selectExtModStmt.get(projectId, endpoint.moduleName, endpoint.ecosystem)
        let extId = existingExt ? strCol(existingExt, 'id') : undefined
        if (!extId) {
          extId = `ext:${randomUUID()}`
          insertExtModStmt.run(extId, projectId, endpoint.moduleName, endpoint.ecosystem)
        }
        const nodeId = `node:ext:${extId}`
        upsertNodeStmt.run(nodeId, projectId, 'external_module', extId, endpoint.moduleName, null)
        const existingNode = selectNodeIdStmt.get(projectId, 'external_module', extId)
        return existingNode ? strCol(existingNode, 'id') : nodeId
      }

      for (const rel of batch.relationships ?? []) {
        const sourceFileId = fileIdByPath.get(rel.sourceFileRelativePath)
        if (!sourceFileId) continue
        const sourceNodeId = resolveNodeId(rel.source)
        const targetNodeId = resolveNodeId(rel.target)
        if (!sourceNodeId || !targetNodeId) continue

        insertRelStmt.run(
          `rel:${randomUUID()}`,
          projectId,
          sourceNodeId,
          targetNodeId,
          rel.relationshipType,
          rel.edgeOrigin,
          rel.resolutionStatus,
          rel.confidence,
          rel.evidence,
          sourceFileId,
          rel.startLine,
          rel.endLine,
        )
        relationshipsWritten += 1
      }

      return {
        filesDeleted,
        filesRenamed,
        filesUpserted,
        symbolsUpserted,
        relationshipsWritten,
      }
    })
  }

  /** Explicitly wipe graph tables for this project (never called automatically). */
  async resetProjectGraph(): Promise<void> {
    await this.enqueueWrite((db) => {
      db.prepare('DELETE FROM relationships WHERE project_id = ?;').run(this.identity.projectId)
      db.prepare('DELETE FROM graph_nodes WHERE project_id = ?;').run(this.identity.projectId)
      db.prepare('DELETE FROM symbols WHERE project_id = ?;').run(this.identity.projectId)
      db.prepare('DELETE FROM external_modules WHERE project_id = ?;').run(this.identity.projectId)
      db.prepare('DELETE FROM files WHERE project_id = ?;').run(this.identity.projectId)
    })
  }

  /** Read project record, or null if not initialized yet. */
  getProject(): ProjectRecord | null {
    this.assertOpen()
    const row = this.db
      .prepare(
        'SELECT id, root_path, remote_url, display_name, schema_version, created_at, updated_at FROM projects WHERE id = ?;',
      )
      .get(this.identity.projectId)
    if (!row) return null
    return {
      id: strCol(row, 'id'),
      rootPath: strCol(row, 'root_path'),
      remoteUrl: optStrCol(row, 'remote_url'),
      displayName: strCol(row, 'display_name'),
      schemaVersion: numCol(row, 'schema_version'),
      createdAt: numCol(row, 'created_at'),
      updatedAt: numCol(row, 'updated_at'),
    }
  }

  /** List all tracked files for this project. */
  listFiles(): FileRecord[] {
    this.assertOpen()
    const rows = this.db
      .prepare(
        'SELECT id, project_id, relative_path, language, content_hash, size_bytes, line_count, mtime_ms, indexed_at FROM files WHERE project_id = ? ORDER BY relative_path ASC;',
      )
      .all(this.identity.projectId)
    return rows.map(mapFileRow)
  }

  /** Lookup one indexed file by normalized relative path. */
  getFileByPath(relativePath: string): FileRecord | null {
    this.assertOpen()
    const row = this.db
      .prepare(
        'SELECT id, project_id, relative_path, language, content_hash, size_bytes, line_count, mtime_ms, indexed_at FROM files WHERE project_id = ? AND relative_path = ?;',
      )
      .get(this.identity.projectId, relativePath)
    return row ? mapFileRow(row) : null
  }

  /** List symbols belonging to one file ID. */
  listSymbolsByFileId(fileId: string): SymbolRecord[] {
    this.assertOpen()
    const rows = this.db
      .prepare(
        'SELECT id, project_id, file_id, symbol_type, name, qualified_name, signature, start_line, end_line, start_col, end_col, is_exported, content_hash FROM symbols WHERE project_id = ? AND file_id = ? ORDER BY start_line ASC, start_col ASC;',
      )
      .all(this.identity.projectId, fileId)
    return rows.map(mapSymbolRow)
  }

  /** Search symbols by exact or prefix/substring match. */
  findSymbolsByName(query: string, limit: number = 50): Array<SymbolRecord & { relativePath: string }> {
    this.assertOpen()
    const rows = this.db
      .prepare(
        `SELECT s.id, s.project_id, s.file_id, s.symbol_type, s.name, s.qualified_name, s.signature,
                s.start_line, s.end_line, s.start_col, s.end_col, s.is_exported, s.content_hash, f.relative_path
         FROM symbols s
         JOIN files f ON f.id = s.file_id
         WHERE s.project_id = ? AND (s.name = ? OR s.qualified_name LIKE ? OR s.name LIKE ?)
         ORDER BY CASE WHEN s.name = ? THEN 0 ELSE 1 END, s.is_exported DESC, f.relative_path ASC, s.start_line ASC
         LIMIT ?;`,
      )
      .all(this.identity.projectId, query, `%${query}%`, `%${query}%`, query, limit)
    return rows.map(row => ({
      ...mapSymbolRow(row),
      relativePath: strCol(row, 'relative_path'),
    }))
  }

  /** List all registered external modules for this project. */
  listExternalModules(): ExternalModuleRecord[] {
    this.assertOpen()
    const rows = this.db
      .prepare('SELECT id, project_id, module_name, ecosystem FROM external_modules WHERE project_id = ? ORDER BY module_name ASC;')
      .all(this.identity.projectId)
    return rows.map(row => ({
      id: strCol(row, 'id'),
      projectId: strCol(row, 'project_id'),
      moduleName: strCol(row, 'module_name'),
      ecosystem: strCol(row, 'ecosystem'),
    }))
  }

  /** Resolve one graph node by kind + refId or label. */
  findGraphNodesByLabel(label: string, kind?: GraphNodeKind): GraphNodeRecord[] {
    this.assertOpen()
    const sql = kind
      ? 'SELECT id, project_id, node_kind, ref_id, label, file_id FROM graph_nodes WHERE project_id = ? AND node_kind = ? AND label LIKE ? ORDER BY label ASC LIMIT 50;'
      : 'SELECT id, project_id, node_kind, ref_id, label, file_id FROM graph_nodes WHERE project_id = ? AND label LIKE ? ORDER BY label ASC LIMIT 50;'
    const params: SQLInputValue[] = kind
      ? [this.identity.projectId, kind, `%${label}%`]
      : [this.identity.projectId, `%${label}%`]
    const rows = this.db.prepare(sql).all(...params)
    return rows.map(mapGraphNodeRow)
  }

  /** List outgoing relationships from a node ID. */
  getOutgoingRelationships(nodeId: string): RelationshipRecord[] {
    this.assertOpen()
    const rows = this.db
      .prepare(
        'SELECT id, project_id, source_node_id, target_node_id, relationship_type, edge_origin, resolution_status, confidence, evidence, source_file_id, start_line, end_line FROM relationships WHERE project_id = ? AND source_node_id = ?;',
      )
      .all(this.identity.projectId, nodeId)
    return rows.map(mapRelationshipRow)
  }

  /** List incoming relationships to a node ID. */
  getIncomingRelationships(nodeId: string): RelationshipRecord[] {
    this.assertOpen()
    const rows = this.db
      .prepare(
        'SELECT id, project_id, source_node_id, target_node_id, relationship_type, edge_origin, resolution_status, confidence, evidence, source_file_id, start_line, end_line FROM relationships WHERE project_id = ? AND target_node_id = ?;',
      )
      .all(this.identity.projectId, nodeId)
    return rows.map(mapRelationshipRow)
  }

  /** List recent index jobs, newest first. */
  listIndexJobs(limit: number = 10): IndexJobRecord[] {
    this.assertOpen()
    const rows = this.db
      .prepare(
        'SELECT id, project_id, status, started_at, finished_at, files_scanned, files_indexed, files_removed, error_message FROM index_jobs WHERE project_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?;',
      )
      .all(this.identity.projectId, limit)
    return rows.map(row => ({
      id: strCol(row, 'id'),
      projectId: strCol(row, 'project_id'),
      status: strCol(row, 'status') as IndexJobStatus,
      startedAt: numCol(row, 'started_at'),
      finishedAt: optNumCol(row, 'finished_at'),
      filesScanned: numCol(row, 'files_scanned'),
      filesIndexed: numCol(row, 'files_indexed'),
      filesRemoved: numCol(row, 'files_removed'),
      errorMessage: optStrCol(row, 'error_message'),
    }))
  }

  /** Compute aggregate counts and last indexing job status. */
  getStats(): ProjectGraphStats {
    this.assertOpen()
    const row = this.db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM files WHERE project_id = ?) AS file_count,
          (SELECT COUNT(*) FROM symbols WHERE project_id = ?) AS symbol_count,
          (SELECT COUNT(*) FROM external_modules WHERE project_id = ?) AS ext_count,
          (SELECT COUNT(*) FROM graph_nodes WHERE project_id = ?) AS node_count,
          (SELECT COUNT(*) FROM relationships WHERE project_id = ?) AS rel_count,
          (SELECT MAX(indexed_at) FROM files WHERE project_id = ?) AS last_indexed_at;`,
      )
      .get(
        this.identity.projectId,
        this.identity.projectId,
        this.identity.projectId,
        this.identity.projectId,
        this.identity.projectId,
        this.identity.projectId,
      ) ?? {}
    const jobs = this.listIndexJobs(1)
    return {
      projectId: this.identity.projectId,
      fileCount: numCol(row, 'file_count'),
      symbolCount: numCol(row, 'symbol_count'),
      externalModuleCount: numCol(row, 'ext_count'),
      nodeCount: numCol(row, 'node_count'),
      relationshipCount: numCol(row, 'rel_count'),
      lastIndexedAt: optNumCol(row, 'last_indexed_at'),
      lastJob: jobs[0] ?? null,
    }
  }

  // -------------------------------------------------------------------------
  // Phase 5: Persistent Project Memory CRUD, FTS5, Evidence & Activity
  // -------------------------------------------------------------------------

  /** Return per-project memory settings, falling back to safe defaults when unset. */
  getMemorySettings(): MemorySettingsRecord {
    this.assertOpen()
    const row = this.db
      .prepare(
        'SELECT project_id, auto_capture, enable_retrieval, review_before_save, token_budget, max_results, updated_at FROM memory_settings WHERE project_id = ?;',
      )
      .get(this.identity.projectId)
    if (!row) {
      return {
        projectId: this.identity.projectId,
        autoCapture: true,
        enableRetrieval: true,
        reviewBeforeSave: false,
        tokenBudget: 1200,
        maxResults: 8,
        updatedAt: 0,
      }
    }
    return {
      projectId: strCol(row, 'project_id'),
      autoCapture: numCol(row, 'auto_capture') === 1,
      enableRetrieval: numCol(row, 'enable_retrieval') === 1,
      reviewBeforeSave: numCol(row, 'review_before_save') === 1,
      tokenBudget: numCol(row, 'token_budget'),
      maxResults: numCol(row, 'max_results'),
      updatedAt: numCol(row, 'updated_at'),
    }
  }

  /** Persist updated per-project memory settings. */
  async updateMemorySettings(patch: {
    autoCapture?: boolean
    enableRetrieval?: boolean
    reviewBeforeSave?: boolean
    tokenBudget?: number
    maxResults?: number
  }): Promise<MemorySettingsRecord> {
    await this.ensureProject()
    const current = this.getMemorySettings()
    const next: MemorySettingsRecord = {
      projectId: this.identity.projectId,
      autoCapture: patch.autoCapture ?? current.autoCapture,
      enableRetrieval: patch.enableRetrieval ?? current.enableRetrieval,
      reviewBeforeSave: patch.reviewBeforeSave ?? current.reviewBeforeSave,
      tokenBudget: Math.max(200, Math.min(4000, Math.trunc(patch.tokenBudget ?? current.tokenBudget))),
      maxResults: Math.max(1, Math.min(25, Math.trunc(patch.maxResults ?? current.maxResults))),
      updatedAt: Date.now(),
    }
    await this.enqueueWrite((db) => {
      db.prepare(
        `INSERT INTO memory_settings (project_id, auto_capture, enable_retrieval, review_before_save, token_budget, max_results, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET
           auto_capture = excluded.auto_capture,
           enable_retrieval = excluded.enable_retrieval,
           review_before_save = excluded.review_before_save,
           token_budget = excluded.token_budget,
           max_results = excluded.max_results,
           updated_at = excluded.updated_at;`,
      ).run(
        next.projectId,
        next.autoCapture ? 1 : 0,
        next.enableRetrieval ? 1 : 0,
        next.reviewBeforeSave ? 1 : 0,
        next.tokenBudget,
        next.maxResults,
        next.updatedAt,
      )
    })
    return next
  }

  private loadEvidenceByMemoryIds(memoryIds: readonly string[]): Map<string, MemoryEvidenceRecord[]> {
    const grouped = new Map<string, MemoryEvidenceRecord[]>()
    if (memoryIds.length === 0) return grouped
    const placeholders = memoryIds.map(() => '?').join(', ')
    const rows = this.db
      .prepare(
        `SELECT id, memory_id, project_id, source_type, reference, line_start, line_end, file_hash, git_commit, excerpt, verified, is_stale, stale_reason, created_at, last_checked_at
         FROM memory_evidence
         WHERE project_id = ? AND memory_id IN (${placeholders})
         ORDER BY verified DESC, created_at ASC;`,
      )
      .all(this.identity.projectId, ...memoryIds)
    for (const row of rows) {
      const mapped = mapEvidenceRow(row)
      const list = grouped.get(mapped.memoryId)
      if (list) list.push(mapped)
      else grouped.set(mapped.memoryId, [mapped])
    }
    return grouped
  }

  /** Insert a new memory or deduplicate against an existing row with the same `contentHash`. */
  async upsertMemory(input: MemoryWriteInput): Promise<{ detail: MemoryDetailRecord; deduplicated: boolean }> {
    await this.ensureProject()
    const projectId = this.identity.projectId
    const now = Date.now()
    const summaryText = input.summary && input.summary.trim().length > 0
      ? input.summary.trim()
      : input.content.trim().slice(0, 220)

    const outcome = await this.enqueueWrite((db) => {
      const existing = db
        .prepare(
          'SELECT id FROM memories WHERE project_id = ? AND content_hash = ? AND memory_type = ? LIMIT 1;',
        )
        .get(projectId, input.contentHash, input.memoryType)

      if (existing) {
        const existingId = strCol(existing, 'id')
        db.prepare(
          `UPDATE memories
           SET updated_at = ?, confidence = MAX(confidence, ?), validity_status = ?, staleness_reason = ?, last_verified_at = COALESCE(?, last_verified_at)
           WHERE id = ? AND project_id = ?;`,
        ).run(
          now,
          input.confidence,
          input.validityStatus,
          input.stalenessReason ?? null,
          input.lastVerifiedAt ?? null,
          existingId,
          projectId,
        )

        const insertEvStmt = db.prepare(
          `INSERT INTO memory_evidence (id, memory_id, project_id, source_type, reference, line_start, line_end, file_hash, git_commit, excerpt, verified, is_stale, stale_reason, created_at, last_checked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?);`,
        )
        const existingEvCheck = db.prepare(
          'SELECT id FROM memory_evidence WHERE memory_id = ? AND source_type = ? AND reference = ? LIMIT 1;',
        )
        for (const ev of input.evidence) {
          if (existingEvCheck.get(existingId, ev.sourceType, ev.reference)) continue
          insertEvStmt.run(
            `ev:${randomUUID()}`,
            existingId,
            projectId,
            ev.sourceType,
            ev.reference,
            ev.lineStart ?? null,
            ev.lineEnd ?? null,
            ev.fileHash ?? null,
            ev.gitCommit ?? null,
            ev.excerpt ?? null,
            ev.verified ? 1 : 0,
            now,
            ev.verified ? now : null,
          )
        }

        db.prepare(
          'INSERT INTO memory_activity (id, project_id, memory_id, action, summary, timestamp) VALUES (?, ?, ?, ?, ?, ?);',
        ).run(`act:${randomUUID()}`, projectId, existingId, 'updated', `Updated memory: ${input.title}`, now)

        return { memoryId: existingId, deduplicated: true }
      }

      const memoryId = `mem:${randomUUID()}`
      db.prepare(
        `INSERT INTO memories (
          id, project_id, memory_type, title, content, summary, rationale,
          alternatives_json, tradeoffs_json, related_files_json, related_symbols_json,
          session_id, source_type, confidence, validity_status, staleness_reason,
          content_hash, created_at, updated_at, last_verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      ).run(
        memoryId,
        projectId,
        input.memoryType,
        input.title,
        input.content,
        summaryText,
        input.rationale ?? null,
        JSON.stringify(input.alternatives ?? []),
        JSON.stringify(input.tradeoffs ?? []),
        JSON.stringify(input.relatedFiles ?? []),
        JSON.stringify(input.relatedSymbols ?? []),
        input.sessionId ?? null,
        input.sourceType,
        input.confidence,
        input.validityStatus,
        input.stalenessReason ?? null,
        input.contentHash,
        now,
        now,
        input.lastVerifiedAt ?? null,
      )

      const insertEvStmt = db.prepare(
        `INSERT INTO memory_evidence (id, memory_id, project_id, source_type, reference, line_start, line_end, file_hash, git_commit, excerpt, verified, is_stale, stale_reason, created_at, last_checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?);`,
      )
      for (const ev of input.evidence) {
        insertEvStmt.run(
          `ev:${randomUUID()}`,
          memoryId,
          projectId,
          ev.sourceType,
          ev.reference,
          ev.lineStart ?? null,
          ev.lineEnd ?? null,
          ev.fileHash ?? null,
          ev.gitCommit ?? null,
          ev.excerpt ?? null,
          ev.verified ? 1 : 0,
          now,
          ev.verified ? now : null,
        )
      }

      db.prepare(
        'INSERT INTO memory_activity (id, project_id, memory_id, action, summary, timestamp) VALUES (?, ?, ?, ?, ?, ?);',
      ).run(`act:${randomUUID()}`, projectId, memoryId, 'created', `Saved ${input.memoryType} memory: ${input.title}`, now)

      return { memoryId, deduplicated: false }
    })

    const detail = this.getMemoryDetail(outcome.memoryId)
    if (!detail) {
      throw new ForgeMemoryStoreError('WRITE_FAILED', `Failed to load saved memory ${outcome.memoryId}`)
    }
    return { detail, deduplicated: outcome.deduplicated }
  }

  /** Fetch one memory record with all evidence entries, or null if absent. */
  getMemoryDetail(memoryId: string): MemoryDetailRecord | null {
    this.assertOpen()
    const row = this.db
      .prepare('SELECT * FROM memories WHERE project_id = ? AND id = ? LIMIT 1;')
      .get(this.identity.projectId, memoryId)
    if (!row) return null
    const evMap = this.loadEvidenceByMemoryIds([memoryId])
    const evidence = evMap.get(memoryId) ?? []
    return {
      ...mapMemoryBaseRow(row, evidence),
      evidence,
    }
  }

  /** List memories with optional filtering, text search, and ordering. */
  listMemories(filter: MemoryListFilter = {}): MemoryRecord[] {
    this.assertOpen()
    const conditions: string[] = ['project_id = ?']
    const params: SQLInputValue[] = [this.identity.projectId]

    if (filter.memoryType) {
      conditions.push('memory_type = ?')
      params.push(filter.memoryType)
    }
    if (filter.validityStatus) {
      conditions.push('validity_status = ?')
      params.push(filter.validityStatus)
    }
    if (filter.sourceType) {
      conditions.push('source_type = ?')
      params.push(filter.sourceType)
    }
    if (filter.search && filter.search.trim().length > 0) {
      const like = `%${filter.search.trim()}%`
      conditions.push('(title LIKE ? OR summary LIKE ? OR content LIKE ? OR COALESCE(rationale, \'\') LIKE ?)')
      params.push(like, like, like, like)
    }

    const limit = Math.max(1, Math.min(200, Math.trunc(filter.limit ?? 100)))
    const offset = Math.max(0, Math.trunc(filter.offset ?? 0))
    params.push(limit, offset)

    const sql = `
      SELECT * FROM memories
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${orderByClause(filter.sort)}
      LIMIT ? OFFSET ?;
    `
    const rows = this.db.prepare(sql).all(...params)
    const ids = rows.map(row => strCol(row, 'id'))
    const evMap = this.loadEvidenceByMemoryIds(ids)
    return rows.map((row) => {
      const id = strCol(row, 'id')
      return mapMemoryBaseRow(row, evMap.get(id) ?? [])
    })
  }

  /** Search persisted memories through SQLite FTS5 (`bm25` ordering), falling back cleanly on empty tokenization. */
  searchMemoriesFts(query: string, limit: number = 25): MemoryFtsMatch[] {
    this.assertOpen()
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)))
    const ftsQuery = buildFtsMatchQuery(query)
    if (!ftsQuery) return []

    let rows: SqlRow[] = []
    try {
      rows = this.db
        .prepare(
          `SELECT m.*, bm25(memories_fts, 4.0, 2.0, 1.0, 1.5) AS fts_rank
           FROM memories_fts f
           JOIN memories m ON m.id = f.memory_id
           WHERE f.project_id = ? AND memories_fts MATCH ?
           ORDER BY fts_rank ASC, m.updated_at DESC
           LIMIT ?;`,
        )
        .all(this.identity.projectId, ftsQuery, safeLimit)
    } catch (_ftsErr: unknown) {
      // Unusual punctuation in user query falls back to literal substring matching.
      const like = `%${query.trim()}%`
      rows = this.db
        .prepare(
          `SELECT m.*, 0.0 AS fts_rank
           FROM memories m
           WHERE m.project_id = ? AND (m.title LIKE ? OR m.summary LIKE ? OR m.content LIKE ?)
           ORDER BY m.updated_at DESC
           LIMIT ?;`,
        )
        .all(this.identity.projectId, like, like, like, safeLimit)
    }

    const ids = rows.map(row => strCol(row, 'id'))
    const evMap = this.loadEvidenceByMemoryIds(ids)
    return rows.map((row) => {
      const id = strCol(row, 'id')
      return {
        memory: mapMemoryBaseRow(row, evMap.get(id) ?? []),
        ftsRank: numCol(row, 'fts_rank'),
      }
    })
  }

  /** Update a memory's validity status and log an activity item when status changes. */
  async setMemoryValidity(
    memoryId: string,
    status: MemoryValidityStatus,
    reason: string | null = null,
    lastVerifiedAt: number | null = null,
  ): Promise<MemoryDetailRecord | null> {
    const existing = this.getMemoryDetail(memoryId)
    if (!existing) return null
    const now = Date.now()
    const action: MemoryActivityAction = status === 'stale'
      ? 'marked_stale'
      : status === 'valid'
        ? 'verified'
        : status === 'invalidated'
          ? 'invalidated'
          : 'needs_verification'

    await this.enqueueWrite((db) => {
      db.prepare(
        `UPDATE memories
         SET validity_status = ?, staleness_reason = ?, updated_at = ?, last_verified_at = COALESCE(?, last_verified_at)
         WHERE id = ? AND project_id = ?;`,
      ).run(status, reason, now, lastVerifiedAt, memoryId, this.identity.projectId)

      if (existing.validityStatus !== status || existing.stalenessReason !== reason) {
        const label = reason ? `${existing.title} (${reason})` : existing.title
        db.prepare(
          'INSERT INTO memory_activity (id, project_id, memory_id, action, summary, timestamp) VALUES (?, ?, ?, ?, ?, ?);',
        ).run(`act:${randomUUID()}`, this.identity.projectId, memoryId, action, label, now)
      }
    })
    return this.getMemoryDetail(memoryId)
  }

  /** Record the freshness check outcome for one evidence row. */
  async updateEvidenceCheck(
    evidenceId: string,
    update: { isStale: boolean; staleReason: string | null; verified: boolean },
  ): Promise<void> {
    const now = Date.now()
    await this.enqueueWrite((db) => {
      db.prepare(
        `UPDATE memory_evidence
         SET is_stale = ?, stale_reason = ?, verified = ?, last_checked_at = ?
         WHERE id = ? AND project_id = ?;`,
      ).run(update.isStale ? 1 : 0, update.staleReason, update.verified ? 1 : 0, now, evidenceId, this.identity.projectId)
    })
  }

  /** Delete one memory permanently and log a `forgotten` activity entry. */
  async deleteMemory(memoryId: string): Promise<boolean> {
    const existing = this.getMemoryDetail(memoryId)
    if (!existing) return false
    const now = Date.now()
    await this.enqueueWrite((db) => {
      db.prepare('DELETE FROM memory_evidence WHERE project_id = ? AND memory_id = ?;').run(
        this.identity.projectId,
        memoryId,
      )
      db.prepare('DELETE FROM memories WHERE project_id = ? AND id = ?;').run(this.identity.projectId, memoryId)
      db.prepare(
        'INSERT INTO memory_activity (id, project_id, memory_id, action, summary, timestamp) VALUES (?, ?, ?, ?, ?, ?);',
      ).run(`act:${randomUUID()}`, this.identity.projectId, memoryId, 'forgotten', `Forgot memory: ${existing.title}`, now)
    })
    return true
  }

  /** Record an explicit activity entry. */
  async recordMemoryActivity(
    memoryId: string | null,
    action: MemoryActivityAction,
    summary: string,
  ): Promise<void> {
    await this.ensureProject()
    await this.enqueueWrite((db) => {
      db.prepare(
        'INSERT INTO memory_activity (id, project_id, memory_id, action, summary, timestamp) VALUES (?, ?, ?, ?, ?, ?);',
      ).run(`act:${randomUUID()}`, this.identity.projectId, memoryId, action, summary, Date.now())
    })
  }

  /** Return recent activity records, newest first. */
  listMemoryActivity(limit: number = 20): MemoryActivityRecord[] {
    this.assertOpen()
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)))
    const rows = this.db
      .prepare(
        'SELECT id, project_id, memory_id, action, summary, timestamp FROM memory_activity WHERE project_id = ? ORDER BY timestamp DESC, rowid DESC LIMIT ?;',
      )
      .all(this.identity.projectId, safeLimit)
    return rows.map(mapActivityRow)
  }

  /** Compute live project memory overview counts directly from SQLite. */
  getMemoryOverview(): MemoryOverviewStats {
    this.assertOpen()
    const project = this.getProject()
    const row = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total_count,
          COALESCE(SUM(CASE WHEN memory_type = 'semantic' THEN 1 ELSE 0 END), 0) AS semantic_count,
          COALESCE(SUM(CASE WHEN memory_type = 'decision' THEN 1 ELSE 0 END), 0) AS decision_count,
          COALESCE(SUM(CASE WHEN memory_type = 'episode' THEN 1 ELSE 0 END), 0) AS episode_count,
          COALESCE(SUM(CASE WHEN validity_status = 'valid' THEN 1 ELSE 0 END), 0) AS valid_count,
          COALESCE(SUM(CASE WHEN validity_status = 'stale' THEN 1 ELSE 0 END), 0) AS stale_count,
          COALESCE(SUM(CASE WHEN validity_status = 'needs_verification' THEN 1 ELSE 0 END), 0) AS needs_verification_count,
          COALESCE(SUM(CASE WHEN validity_status = 'invalidated' THEN 1 ELSE 0 END), 0) AS invalidated_count,
          MAX(updated_at) AS last_updated_at,
          MAX(last_verified_at) AS last_verified_at
         FROM memories
         WHERE project_id = ?;`,
      )
      .get(this.identity.projectId) ?? {}

    return {
      projectId: this.identity.projectId,
      displayName: project?.displayName ?? this.identity.displayName,
      rootPath: project?.rootPath ?? this.identity.canonicalRoot,
      totalCount: numCol(row, 'total_count'),
      semanticCount: numCol(row, 'semantic_count'),
      decisionCount: numCol(row, 'decision_count'),
      episodeCount: numCol(row, 'episode_count'),
      validCount: numCol(row, 'valid_count'),
      staleCount: numCol(row, 'stale_count'),
      needsVerificationCount: numCol(row, 'needs_verification_count'),
      invalidatedCount: numCol(row, 'invalidated_count'),
      lastUpdatedAt: optNumCol(row, 'last_updated_at'),
      lastVerifiedAt: optNumCol(row, 'last_verified_at'),
      recentActivity: this.listMemoryActivity(12),
      settings: this.getMemorySettings(),
    }
  }

  /** Open a separate read-only WAL SQLite handle for concurrent query callers or tests. */
  openReadOnlyReader(): DatabaseSync {
    this.assertOpen()
    return openProjectMemoryDatabase(this.identity.dbPath, { readOnly: true })
  }

  /** Await in-flight serialized writes and close the SQLite handle cleanly. */
  async close(): Promise<void> {
    if (this.closed) return
    await this.writeQueue
    this.closed = true
    this.db.close()
  }
}

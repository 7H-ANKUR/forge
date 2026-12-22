/**
 * Internal transactional repository for evidence-backed persistent project memory
 * stored inside the existing per-project `memory.sqlite` database.
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite'
import { ForgeMemoryStoreError } from './error.ts'
import {
  computeMemoryFingerprint,
  validateMemoryEvidence,
  validateMemoryInput,
  type NormalizedEvidence,
} from './evidence-validator.ts'
import { assertNoSecretsInMemoryText } from './secret-filter.ts'
import type { ProjectMemoryStore } from './store.ts'
import type {
  CreateMemoryEntryInput,
  MemoryCategory,
  MemoryEntryRecord,
  MemoryEvidenceInput,
  MemoryEvidenceRecord,
  MemoryEvidenceSourceType,
  MemoryJsonValue,
  MemoryListFilter,
  MemoryProvenance,
  MemorySearchHit,
  MemorySearchOptions,
  MemoryStalenessState,
  MemoryValidityStatus,
  ProjectMemoryRepositoryContract,
  ProjectMemoryStats,
  RecordMemoryResult,
} from './types.ts'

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

function parseJsonObject(raw: string): Record<string, MemoryJsonValue> {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, MemoryJsonValue>
    }
  } catch {
    // Corrupted metadata falls back cleanly to empty object.
  }
  return {}
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string')
    }
  } catch {
    // Corrupted tag JSON falls back cleanly to empty array.
  }
  return []
}

function mapEvidenceRow(row: SqlRow): MemoryEvidenceRecord {
  return {
    id: strCol(row, 'id'),
    projectId: strCol(row, 'project_id'),
    memoryId: strCol(row, 'memory_id'),
    sourceType: strCol(row, 'source_type') as MemoryEvidenceSourceType,
    sourceRef: strCol(row, 'source_ref'),
    excerpt: optStrCol(row, 'excerpt'),
    lineStart: optNumCol(row, 'line_start'),
    lineEnd: optNumCol(row, 'line_end'),
    expectedContentHash: optStrCol(row, 'expected_content_hash'),
    expectedCommit: optStrCol(row, 'expected_commit'),
    observedAt: numCol(row, 'observed_at'),
    metadata: parseJsonObject(strCol(row, 'metadata_json')),
  }
}

function mapEntryRow(row: SqlRow, evidence: MemoryEvidenceRecord[]): MemoryEntryRecord {
  const provenanceObj = parseJsonObject(strCol(row, 'provenance_json'))
  return {
    id: strCol(row, 'id'),
    projectId: strCol(row, 'project_id'),
    category: strCol(row, 'category') as MemoryCategory,
    title: strCol(row, 'title'),
    content: strCol(row, 'content'),
    summary: optStrCol(row, 'summary'),
    scopeKey: strCol(row, 'scope_key'),
    fingerprint: strCol(row, 'fingerprint'),
    confidence: numCol(row, 'confidence'),
    validityStatus: strCol(row, 'validity_status') as MemoryValidityStatus,
    stalenessState: strCol(row, 'staleness_state') as MemoryStalenessState,
    staleReason: optStrCol(row, 'stale_reason'),
    staleDetectedAt: optNumCol(row, 'stale_detected_at'),
    verifiedAt: optNumCol(row, 'verified_at'),
    invalidatedAt: optNumCol(row, 'invalidated_at'),
    invalidatedReason: optStrCol(row, 'invalidated_reason'),
    supersededById: optStrCol(row, 'superseded_by_id'),
    originKind: strCol(row, 'origin_kind') as MemoryEvidenceSourceType,
    provenance: provenanceObj as unknown as MemoryProvenance,
    tags: parseJsonStringArray(strCol(row, 'tags_json')),
    createdAt: numCol(row, 'created_at'),
    updatedAt: numCol(row, 'updated_at'),
    evidence,
  }
}

function buildFtsQuery(rawQuery: string): string | null {
  const tokens = rawQuery.match(/[A-Za-z0-9_]+/g) ?? []
  const unique: string[] = []
  for (const token of tokens) {
    if (token.length < 2) continue
    const lower = token.toLowerCase()
    if (!unique.includes(lower)) unique.push(lower)
    if (unique.length >= 12) break
  }
  if (unique.length === 0) return null
  return unique.map(t => `"${t}"`).join(' OR ')
}

function evidenceSignature(ev: {
  sourceType: string
  sourceRef: string
  lineStart: number | null
  lineEnd: number | null
  excerpt: string | null
}): string {
  return `${ev.sourceType}\0${ev.sourceRef}\0${ev.lineStart ?? ''}\0${ev.lineEnd ?? ''}\0${ev.excerpt ?? ''}`
}

/**
 * Project-isolated repository for semantic, decision, and episodic memory records.
 * Uses the parent {@link ProjectMemoryStore}'s single-writer transaction queue (`BEGIN IMMEDIATE`)
 * and shares the same `memory.sqlite` file as the Phase 4 code graph.
 */
export class ProjectMemoryRepository implements ProjectMemoryRepositoryContract {
  constructor(private readonly store: ProjectMemoryStore) {}

  private get projectId(): string {
    return this.store.identity.projectId
  }

  private ensureProjectRow(db: DatabaseSync, now: number): void {
    const existing = db.prepare('SELECT id FROM projects WHERE id = ?;').get(this.projectId)
    if (existing) return
    db.prepare(
      'INSERT INTO projects (id, root_path, remote_url, display_name, schema_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?);',
    ).run(
      this.projectId,
      this.store.identity.canonicalRoot,
      this.store.identity.remoteUrl,
      this.store.identity.displayName,
      2,
      now,
      now,
    )
  }

  private loadEvidenceForMemory(db: DatabaseSync, memoryId: string): MemoryEvidenceRecord[] {
    const rows = db
      .prepare(
        `SELECT id, project_id, memory_id, source_type, source_ref, excerpt, line_start, line_end,
                expected_content_hash, expected_commit, observed_at, metadata_json
         FROM memory_evidence
         WHERE project_id = ? AND memory_id = ?
         ORDER BY observed_at ASC, id ASC;`,
      )
      .all(this.projectId, memoryId)
    return rows.map(mapEvidenceRow)
  }

  private loadEntryFromDb(db: DatabaseSync, memoryId: string): MemoryEntryRecord | null {
    const row = db
      .prepare(
        `SELECT id, project_id, category, title, content, summary, scope_key, fingerprint,
                confidence, validity_status, staleness_state, stale_reason, stale_detected_at,
                verified_at, invalidated_at, invalidated_reason, superseded_by_id,
                origin_kind, provenance_json, tags_json, created_at, updated_at
         FROM memory_entries
         WHERE project_id = ? AND id = ?;`,
      )
      .get(this.projectId, memoryId)
    if (!row) return null
    return mapEntryRow(row, this.loadEvidenceForMemory(db, memoryId))
  }

  private insertEvidenceRow(db: DatabaseSync, memoryId: string, ev: NormalizedEvidence): MemoryEvidenceRecord {
    const id = `ev:${randomUUID()}`
    db.prepare(
      `INSERT INTO memory_evidence (
         id, project_id, memory_id, source_type, source_ref, excerpt,
         line_start, line_end, expected_content_hash, expected_commit, observed_at, metadata_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    ).run(
      id,
      this.projectId,
      memoryId,
      ev.sourceType,
      ev.sourceRef,
      ev.excerpt,
      ev.lineStart,
      ev.lineEnd,
      ev.expectedContentHash,
      ev.expectedCommit,
      ev.observedAt,
      ev.metadataJson,
    )
    return {
      id,
      projectId: this.projectId,
      memoryId,
      sourceType: ev.sourceType,
      sourceRef: ev.sourceRef,
      excerpt: ev.excerpt,
      lineStart: ev.lineStart,
      lineEnd: ev.lineEnd,
      expectedContentHash: ev.expectedContentHash,
      expectedCommit: ev.expectedCommit,
      observedAt: ev.observedAt,
      metadata: parseJsonObject(ev.metadataJson),
    }
  }

  private insertEntryWithEvidence(db: DatabaseSync, input: CreateMemoryEntryInput, now: number): MemoryEntryRecord {
    const normalized = validateMemoryInput(input, this.projectId, now)
    const id = `mem:${randomUUID()}`
    db.prepare(
      `INSERT INTO memory_entries (
         id, project_id, category, title, content, summary, scope_key, fingerprint,
         confidence, validity_status, staleness_state, stale_reason, stale_detected_at,
         verified_at, invalidated_at, invalidated_reason, superseded_by_id,
         origin_kind, provenance_json, tags_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'fresh', NULL, NULL, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?);`,
    ).run(
      id,
      this.projectId,
      normalized.category,
      normalized.title,
      normalized.content,
      normalized.summary,
      normalized.scopeKey,
      normalized.fingerprint,
      normalized.confidence,
      normalized.verifiedAt,
      normalized.originKind,
      normalized.provenanceJson,
      normalized.tagsJson,
      normalized.createdAt,
      normalized.createdAt,
    )

    for (const ev of normalized.evidence) {
      this.insertEvidenceRow(db, id, ev)
    }
    const created = this.loadEntryFromDb(db, id)
    if (!created) {
      throw new ForgeMemoryStoreError('WRITE_FAILED', `Failed to read back inserted memory entry "${id}"`)
    }
    return created
  }

  /**
   * Persist a new evidence-backed memory entry inside a single serialized transaction.
   * Rejects unverified claims, secrets, high-entropy tokens, and cross-project targets.
   * Detects active duplicates by canonical fingerprint.
   */
  async recordMemory(input: CreateMemoryEntryInput): Promise<RecordMemoryResult> {
    const now = Date.now()
    const normalized = validateMemoryInput(input, this.projectId, now)

    return this.store.enqueueWrite((db) => {
      this.ensureProjectRow(db, now)

      const dupRow = db
        .prepare(
          `SELECT id FROM memory_entries
           WHERE project_id = ? AND fingerprint = ? AND validity_status = 'active'
           LIMIT 1;`,
        )
        .get(this.projectId, normalized.fingerprint)

      if (dupRow) {
        const dupId = strCol(dupRow, 'id')
        let evidenceAdded = 0
        if (input.mergeEvidenceOnDuplicate) {
          const existingEv = this.loadEvidenceForMemory(db, dupId)
          const seen = new Set(existingEv.map(evidenceSignature))
          for (const ev of normalized.evidence) {
            const sig = evidenceSignature(ev)
            if (seen.has(sig)) continue
            this.insertEvidenceRow(db, dupId, ev)
            seen.add(sig)
            evidenceAdded += 1
          }
          if (evidenceAdded > 0) {
            db.prepare('UPDATE memory_entries SET updated_at = ?, verified_at = ? WHERE project_id = ? AND id = ?;').run(
              now,
              now,
              this.projectId,
              dupId,
            )
          }
        }
        const entry = this.loadEntryFromDb(db, dupId)
        if (!entry) {
          throw new ForgeMemoryStoreError('WRITE_FAILED', `Duplicate memory entry "${dupId}" vanished during transaction`)
        }
        return {
          status: 'duplicate',
          entry,
          matchedBy: 'fingerprint',
          evidenceAdded,
        }
      }

      const entry = this.insertEntryWithEvidence(db, input, now)
      return {
        status: 'created',
        entry,
        evidenceAdded: entry.evidence.length,
      }
    })
  }

  /** Fetch one memory entry and its evidence, strictly scoped to this project. */
  getMemoryById(memoryId: string): MemoryEntryRecord | null {
    return this.loadEntryFromDb(this.store.db, memoryId)
  }

  /** Find an existing active duplicate entry matching category + scopeKey + normalized content. */
  findDuplicate(input: Pick<CreateMemoryEntryInput, 'category' | 'content' | 'scopeKey'>): MemoryEntryRecord | null {
    const fingerprint = computeMemoryFingerprint(input.category, input.content, input.scopeKey)
    const row = this.store.db
      .prepare(
        `SELECT id FROM memory_entries
         WHERE project_id = ? AND fingerprint = ? AND validity_status = 'active'
         LIMIT 1;`,
      )
      .get(this.projectId, fingerprint)
    if (!row) return null
    return this.loadEntryFromDb(this.store.db, strCol(row, 'id'))
  }

  /** List memory entries matching optional category, validity, staleness, scope, or source filters. */
  listMemories(filter?: MemoryListFilter): MemoryEntryRecord[] {
    const conditions: string[] = ['m.project_id = ?']
    const params: SQLInputValue[] = [this.projectId]

    if (filter?.category) {
      conditions.push('m.category = ?')
      params.push(filter.category)
    }
    if (filter?.validityStatus !== undefined) {
      const list: readonly MemoryValidityStatus[] = Array.isArray(filter.validityStatus)
        ? filter.validityStatus
        : [filter.validityStatus]
      if (list.length > 0) {
        conditions.push(`m.validity_status IN (${list.map(() => '?').join(', ')})`)
        params.push(...list)
      }
    }
    if (filter?.stalenessState !== undefined) {
      const list: readonly MemoryStalenessState[] = Array.isArray(filter.stalenessState)
        ? filter.stalenessState
        : [filter.stalenessState]
      if (list.length > 0) {
        conditions.push(`m.staleness_state IN (${list.map(() => '?').join(', ')})`)
        params.push(...list)
      }
    }
    if (filter?.scopeKey) {
      conditions.push('m.scope_key = ?')
      params.push(filter.scopeKey.trim().replace(/\\/g, '/').toLowerCase())
    }
    if (typeof filter?.minConfidence === 'number' && Number.isFinite(filter.minConfidence)) {
      conditions.push('m.confidence >= ?')
      params.push(filter.minConfidence)
    }
    if (filter?.sourceType || filter?.sourceRef) {
      const evConds = ['e.memory_id = m.id', 'e.project_id = m.project_id']
      if (filter.sourceType) {
        evConds.push('e.source_type = ?')
        params.push(filter.sourceType)
      }
      if (filter.sourceRef) {
        evConds.push('e.source_ref = ?')
        params.push(filter.sourceRef.trim().replace(/\\/g, '/'))
      }
      conditions.push(`EXISTS (SELECT 1 FROM memory_evidence e WHERE ${evConds.join(' AND ')})`)
    }

    const limit = Math.max(1, Math.min(200, Math.trunc(filter?.limit ?? 50)))
    const offset = Math.max(0, Math.trunc(filter?.offset ?? 0))
    params.push(limit, offset)

    const rows = this.store.db
      .prepare(
        `SELECT m.id, m.project_id, m.category, m.title, m.content, m.summary, m.scope_key, m.fingerprint,
                m.confidence, m.validity_status, m.staleness_state, m.stale_reason, m.stale_detected_at,
                m.verified_at, m.invalidated_at, m.invalidated_reason, m.superseded_by_id,
                m.origin_kind, m.provenance_json, m.tags_json, m.created_at, m.updated_at
         FROM memory_entries m
         WHERE ${conditions.join(' AND ')}
         ORDER BY m.updated_at DESC, m.id ASC
         LIMIT ? OFFSET ?;`,
      )
      .all(...params)

    return rows.map(row => mapEntryRow(row, this.loadEvidenceForMemory(this.store.db, strCol(row, 'id'))))
  }

  /**
   * Search persistent memories via FTS5 (`porter unicode61`) strictly isolated to this project.
   */
  searchMemories(query: string, options?: MemorySearchOptions): MemorySearchHit[] {
    const ftsQuery = buildFtsQuery(query)
    if (!ftsQuery) return []

    const conditions: string[] = ['memory_entries_fts MATCH ?', 'm.project_id = ?', 'memory_entries_fts.project_id = ?']
    const params: SQLInputValue[] = [ftsQuery, this.projectId, this.projectId]

    const activeOnly = options?.activeOnly ?? (options?.validityStatus === undefined)
    if (activeOnly && options?.validityStatus === undefined) {
      conditions.push("m.validity_status = 'active'")
    }
    if (options?.category) {
      conditions.push('m.category = ?')
      params.push(options.category)
    }
    if (options?.validityStatus !== undefined) {
      const list: readonly MemoryValidityStatus[] = Array.isArray(options.validityStatus)
        ? options.validityStatus
        : [options.validityStatus]
      if (list.length > 0) {
        conditions.push(`m.validity_status IN (${list.map(() => '?').join(', ')})`)
        params.push(...list)
      }
    }
    if (options?.stalenessState !== undefined) {
      const list: readonly MemoryStalenessState[] = Array.isArray(options.stalenessState)
        ? options.stalenessState
        : [options.stalenessState]
      if (list.length > 0) {
        conditions.push(`m.staleness_state IN (${list.map(() => '?').join(', ')})`)
        params.push(...list)
      }
    }
    if (typeof options?.minConfidence === 'number' && Number.isFinite(options.minConfidence)) {
      conditions.push('m.confidence >= ?')
      params.push(options.minConfidence)
    }

    const limit = Math.max(1, Math.min(100, Math.trunc(options?.limit ?? 20)))
    params.push(limit)

    const rows = this.store.db
      .prepare(
        `SELECT m.id, m.project_id, m.category, m.title, m.content, m.summary, m.scope_key, m.fingerprint,
                m.confidence, m.validity_status, m.staleness_state, m.stale_reason, m.stale_detected_at,
                m.verified_at, m.invalidated_at, m.invalidated_reason, m.superseded_by_id,
                m.origin_kind, m.provenance_json, m.tags_json, m.created_at, m.updated_at,
                bm25(memory_entries_fts) AS rank
         FROM memory_entries_fts
         JOIN memory_entries m ON m.id = memory_entries_fts.memory_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY bm25(memory_entries_fts) ASC, m.updated_at DESC
         LIMIT ?;`,
      )
      .all(...params)

    return rows.map(row => ({
      entry: mapEntryRow(row, this.loadEvidenceForMemory(this.store.db, strCol(row, 'id'))),
      rank: numCol(row, 'rank'),
    }))
  }

  /** Attach an additional validated evidence record to an existing memory owned by this project. */
  async addEvidence(memoryId: string, evidence: MemoryEvidenceInput): Promise<MemoryEvidenceRecord> {
    const now = Date.now()
    const normalized = validateMemoryEvidence(evidence, now)
    return this.store.enqueueWrite((db) => {
      const owner = db
        .prepare('SELECT id FROM memory_entries WHERE project_id = ? AND id = ?;')
        .get(this.projectId, memoryId)
      if (!owner) {
        throw new ForgeMemoryStoreError('MEMORY_NOT_FOUND', `Memory entry "${memoryId}" not found in project "${this.projectId}"`)
      }
      const inserted = this.insertEvidenceRow(db, memoryId, normalized)
      db.prepare('UPDATE memory_entries SET updated_at = ? WHERE project_id = ? AND id = ?;').run(
        now,
        this.projectId,
        memoryId,
      )
      return inserted
    })
  }

  /** Mark one memory entry stale with an explicit reason and timestamp. */
  async markStale(memoryId: string, reason: string, detectedAt: number = Date.now()): Promise<MemoryEntryRecord> {
    const cleanReason = reason.trim()
    if (!cleanReason) {
      throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'Stale reason must be a non-empty string')
    }
    assertNoSecretsInMemoryText(cleanReason, 'staleReason')
    const ts = Math.trunc(detectedAt)
    return this.store.enqueueWrite((db) => {
      const res = db
        .prepare(
          `UPDATE memory_entries
           SET staleness_state = 'stale', stale_reason = ?, stale_detected_at = ?, updated_at = ?
           WHERE project_id = ? AND id = ?;`,
        )
        .run(cleanReason, ts, ts, this.projectId, memoryId)
      if (Number(res.changes) === 0) {
        throw new ForgeMemoryStoreError('MEMORY_NOT_FOUND', `Memory entry "${memoryId}" not found in project "${this.projectId}"`)
      }
      const updated = this.loadEntryFromDb(db, memoryId)
      if (!updated) throw new ForgeMemoryStoreError('MEMORY_NOT_FOUND', `Memory entry "${memoryId}" not found`)
      return updated
    })
  }

  /** Re-verify a memory entry as fresh and clear previous staleness markers. */
  async markFresh(memoryId: string, verifiedAt: number = Date.now()): Promise<MemoryEntryRecord> {
    const ts = Math.trunc(verifiedAt)
    return this.store.enqueueWrite((db) => {
      const res = db
        .prepare(
          `UPDATE memory_entries
           SET staleness_state = 'fresh', stale_reason = NULL, stale_detected_at = NULL, verified_at = ?, updated_at = ?
           WHERE project_id = ? AND id = ?;`,
        )
        .run(ts, ts, this.projectId, memoryId)
      if (Number(res.changes) === 0) {
        throw new ForgeMemoryStoreError('MEMORY_NOT_FOUND', `Memory entry "${memoryId}" not found in project "${this.projectId}"`)
      }
      const updated = this.loadEntryFromDb(db, memoryId)
      if (!updated) throw new ForgeMemoryStoreError('MEMORY_NOT_FOUND', `Memory entry "${memoryId}" not found`)
      return updated
    })
  }

  /** Mark all active memories backed by a specific evidence source stale in one transaction. */
  async markStalenessBySource(
    sourceType: MemoryEvidenceSourceType,
    sourceRef: string,
    reason: string,
    detectedAt: number = Date.now(),
  ): Promise<number> {
    const cleanRef = sourceRef.trim().replace(/\\/g, '/')
    const cleanReason = reason.trim()
    if (!cleanRef || !cleanReason) {
      throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'sourceRef and reason must be non-empty strings')
    }
    assertNoSecretsInMemoryText(cleanReason, 'staleReason')
    const ts = Math.trunc(detectedAt)
    return this.store.enqueueWrite((db) => {
      const res = db
        .prepare(
          `UPDATE memory_entries
           SET staleness_state = 'stale', stale_reason = ?, stale_detected_at = ?, updated_at = ?
           WHERE project_id = ?
             AND validity_status = 'active'
             AND EXISTS (
               SELECT 1 FROM memory_evidence e
               WHERE e.project_id = memory_entries.project_id
                 AND e.memory_id = memory_entries.id
                 AND e.source_type = ?
                 AND e.source_ref = ?
             );`,
        )
        .run(cleanReason, ts, ts, this.projectId, sourceType, cleanRef)
      return Number(res.changes)
    })
  }

  /** Atomically supersede an existing memory entry with a new evidence-backed replacement. */
  async supersedeMemory(existingMemoryId: string, replacement: CreateMemoryEntryInput): Promise<MemoryEntryRecord> {
    const now = Date.now()
    validateMemoryInput(replacement, this.projectId, now)

    return this.store.enqueueWrite((db) => {
      const existing = db
        .prepare('SELECT id FROM memory_entries WHERE project_id = ? AND id = ?;')
        .get(this.projectId, existingMemoryId)
      if (!existing) {
        const foreignRow = db.prepare('SELECT project_id FROM memory_entries WHERE id = ?;').get(existingMemoryId)
        if (foreignRow) {
          throw new ForgeMemoryStoreError(
            'CROSS_PROJECT_REFERENCE',
            `Cannot supersede memory entry "${existingMemoryId}" belonging to another project`,
          )
        }
        throw new ForgeMemoryStoreError('MEMORY_NOT_FOUND', `Memory entry "${existingMemoryId}" not found in project "${this.projectId}"`)
      }

      // Mark old entry superseded first so the replacement can legally reuse the active fingerprint if desired.
      db.prepare(
        `UPDATE memory_entries
         SET validity_status = 'superseded', updated_at = ?
         WHERE project_id = ? AND id = ?;`,
      ).run(now, this.projectId, existingMemoryId)

      const created = this.insertEntryWithEvidence(db, replacement, now)

      db.prepare(
        `UPDATE memory_entries
         SET superseded_by_id = ?, updated_at = ?
         WHERE project_id = ? AND id = ?;`,
      ).run(created.id, now, this.projectId, existingMemoryId)

      return created
    })
  }

  /** Mark one memory entry invalidated with reason and timestamp while keeping history auditable. */
  async invalidateMemory(
    memoryId: string,
    reason: string,
    invalidatedAt: number = Date.now(),
  ): Promise<MemoryEntryRecord> {
    const cleanReason = reason.trim()
    if (!cleanReason) {
      throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'Invalidation reason must be a non-empty string')
    }
    assertNoSecretsInMemoryText(cleanReason, 'invalidatedReason')
    const ts = Math.trunc(invalidatedAt)
    return this.store.enqueueWrite((db) => {
      const res = db
        .prepare(
          `UPDATE memory_entries
           SET validity_status = 'invalidated', invalidated_at = ?, invalidated_reason = ?, updated_at = ?
           WHERE project_id = ? AND id = ?;`,
        )
        .run(ts, cleanReason, ts, this.projectId, memoryId)
      if (Number(res.changes) === 0) {
        throw new ForgeMemoryStoreError('MEMORY_NOT_FOUND', `Memory entry "${memoryId}" not found in project "${this.projectId}"`)
      }
      const updated = this.loadEntryFromDb(db, memoryId)
      if (!updated) throw new ForgeMemoryStoreError('MEMORY_NOT_FOUND', `Memory entry "${memoryId}" not found`)
      return updated
    })
  }

  /** Permanently delete a memory entry owned by this project (cascades evidence and FTS5). */
  async deleteMemory(memoryId: string): Promise<boolean> {
    return this.store.enqueueWrite((db) => {
      const res = db
        .prepare('DELETE FROM memory_entries WHERE project_id = ? AND id = ?;')
        .run(this.projectId, memoryId)
      return Number(res.changes) > 0
    })
  }

  /** Return aggregate counts for persistent memory entries inside this project. */
  getMemoryStats(): ProjectMemoryStats {
    const row = this.store.db
      .prepare(
        `SELECT
           COUNT(*) AS total_entries,
           SUM(CASE WHEN validity_status = 'active' THEN 1 ELSE 0 END) AS active_entries,
           SUM(CASE WHEN validity_status = 'superseded' THEN 1 ELSE 0 END) AS superseded_entries,
           SUM(CASE WHEN validity_status = 'invalidated' THEN 1 ELSE 0 END) AS invalidated_entries,
           SUM(CASE WHEN validity_status = 'active' AND staleness_state = 'stale' THEN 1 ELSE 0 END) AS stale_entries,
           SUM(CASE WHEN category = 'semantic' THEN 1 ELSE 0 END) AS semantic_count,
           SUM(CASE WHEN category = 'decision' THEN 1 ELSE 0 END) AS decision_count,
           SUM(CASE WHEN category = 'episodic' THEN 1 ELSE 0 END) AS episodic_count
         FROM memory_entries
         WHERE project_id = ?;`,
      )
      .get(this.projectId)

    const evRow = this.store.db
      .prepare('SELECT COUNT(*) AS cnt FROM memory_evidence WHERE project_id = ?;')
      .get(this.projectId)

    return {
      projectId: this.projectId,
      totalEntries: row ? numCol(row, 'total_entries') : 0,
      activeEntries: row ? numCol(row, 'active_entries') : 0,
      supersededEntries: row ? numCol(row, 'superseded_entries') : 0,
      invalidatedEntries: row ? numCol(row, 'invalidated_entries') : 0,
      staleEntries: row ? numCol(row, 'stale_entries') : 0,
      evidenceCount: evRow ? numCol(evRow, 'cnt') : 0,
      byCategory: {
        semantic: row ? numCol(row, 'semantic_count') : 0,
        decision: row ? numCol(row, 'decision_count') : 0,
        episodic: row ? numCol(row, 'episodic_count') : 0,
      },
    }
  }
}

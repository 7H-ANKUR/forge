/**
 * Type contracts for isolated per-project FORGE SQLite memory storage (`memory.sqlite`).
 * @module @deepseek-ai/dsh-forge-memory-store
 */

/** Canonical graph node kind. */
export type GraphNodeKind = 'file' | 'symbol' | 'external_module'

/** Supported AST symbol classifications. */
export type SymbolKind =
  | 'function'
  | 'method'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'module'
  | 'variable'
  | 'property'

/** Directed code graph relationship types. */
export type RelationshipType =
  | 'IMPORTS'
  | 'CALLS'
  | 'INHERITS'
  | 'IMPLEMENTS'
  | 'DEFINES'
  | 'EXPORTS'
  | 'CONTAINS'
  | 'REFERENCES'
  | 'TESTS'

/** Extraction origin distinguishing AST facts from heuristic/resolved links. */
export type EdgeOrigin = 'EXTRACTED' | 'INFERRED'

/** Resolution certainty for an edge. */
export type ResolutionStatus = 'exact' | 'heuristic' | 'unresolved' | 'ambiguous'

/** Lifecycle state of an indexing run. */
export type IndexJobStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

/** SQLite journal mode supported by the store. */
export type MemoryJournalMode = 'wal' | 'delete' | 'truncate' | 'persist'

/** Canonical project identifier and storage location. */
export interface ProjectIdentity {
  /** Deterministic SHA-256 hex digest of `canonicalRoot + '\n' + (normalizedRemote ?? '')`. */
  projectId: string
  /** Realpath-resolved, slash-normalized root directory (Windows drive lowercase). */
  canonicalRoot: string
  /** Normalized git origin URL with any credentials removed, or null when absent. */
  remoteUrl: string | null
  /** Human-readable directory basename. */
  displayName: string
  /** Absolute path to `<storageRoot>/projects/<projectId>/memory.sqlite`. */
  dbPath: string
}

/** Row in `projects`. */
export interface ProjectRecord {
  id: string
  rootPath: string
  remoteUrl: string | null
  displayName: string
  schemaVersion: number
  createdAt: number
  updatedAt: number
}

/** Row in `files`. */
export interface FileRecord {
  id: string
  projectId: string
  relativePath: string
  language: string
  contentHash: string
  sizeBytes: number
  lineCount: number
  mtimeMs: number
  indexedAt: number
}

/** Row in `symbols`. */
export interface SymbolRecord {
  id: string
  projectId: string
  fileId: string
  symbolType: SymbolKind
  name: string
  qualifiedName: string
  signature: string
  startLine: number
  endLine: number
  startCol: number
  endCol: number
  isExported: boolean
  contentHash: string
}

/** Row in `external_modules`. */
export interface ExternalModuleRecord {
  id: string
  projectId: string
  moduleName: string
  ecosystem: string
}

/** Row in `graph_nodes`. */
export interface GraphNodeRecord {
  id: string
  projectId: string
  nodeKind: GraphNodeKind
  refId: string
  label: string
  fileId: string | null
}

/** Row in `relationships`. */
export interface RelationshipRecord {
  id: string
  projectId: string
  sourceNodeId: string
  targetNodeId: string
  relationshipType: RelationshipType
  edgeOrigin: EdgeOrigin
  resolutionStatus: ResolutionStatus
  confidence: number
  evidence: string
  sourceFileId: string
  startLine: number
  endLine: number
}

/** Row in `index_jobs`. */
export interface IndexJobRecord {
  id: string
  projectId: string
  status: IndexJobStatus
  startedAt: number
  finishedAt: number | null
  filesScanned: number
  filesIndexed: number
  filesRemoved: number
  errorMessage: string | null
}

/** Row in `index_versions`. */
export interface IndexVersionRecord {
  id: string
  projectId: string
  schemaVersion: number
  parserVersion: string
  gitHead: string | null
  fileCount: number
  symbolCount: number
  relationshipCount: number
  recordedAt: number
}

/** Extracted symbol payload ready to commit for one file. */
export interface GraphSymbolInput {
  symbolType: SymbolKind
  name: string
  qualifiedName: string
  signature: string
  startLine: number
  endLine: number
  startCol: number
  endCol: number
  isExported: boolean
  contentHash: string
}

/** Extracted file metadata + symbols ready to commit. */
export interface GraphFileInput {
  relativePath: string
  language: string
  contentHash: string
  sizeBytes: number
  lineCount: number
  mtimeMs: number
  indexedAt?: number
  symbols: readonly GraphSymbolInput[]
}

/** Strict file rename operation preserving surrogate `files.id` and `symbols.id`. */
export interface FileRenameInput {
  oldRelativePath: string
  newRelativePath: string
  contentHash: string
  sizeBytes: number
  lineCount: number
  mtimeMs: number
}

/** Reference to a source or target node when inserting relationships. */
export type NodeEndpointRef =
  | { kind: 'file'; relativePath: string }
  | { kind: 'symbol'; fileRelativePath: string; symbolType: SymbolKind; qualifiedName: string }
  | { kind: 'external_module'; moduleName: string; ecosystem: string }

/** Directed relationship input resolved to node endpoints during commit. */
export interface GraphRelationshipInput {
  source: NodeEndpointRef
  target: NodeEndpointRef
  relationshipType: RelationshipType
  edgeOrigin: EdgeOrigin
  resolutionStatus: ResolutionStatus
  confidence: number
  evidence: string
  sourceFileRelativePath: string
  startLine: number
  endLine: number
}

/** Single-writer transactional batch applied to a project's code graph. */
export interface GraphCommitBatch {
  /** Deleted relative paths to remove from the graph. */
  deletedPaths?: readonly string[]
  /** Strict unique-hash file renames to migrate in place before upserts. */
  renames?: readonly FileRenameInput[]
  /** Added or modified files along with their extracted symbols. */
  upsertedFiles?: readonly GraphFileInput[]
  /** File paths whose outgoing relationships should be replaced before inserting `relationships`. */
  replaceRelationshipsForPaths?: readonly string[]
  /** Directed edges to insert inside the same transaction. */
  relationships?: readonly GraphRelationshipInput[]
}

/** Counts returned by a committed batch. */
export interface GraphCommitBatchResult {
  filesDeleted: number
  filesRenamed: number
  filesUpserted: number
  symbolsUpserted: number
  relationshipsWritten: number
}

/** Aggregate statistics for a project store. */
export interface ProjectGraphStats {
  projectId: string
  fileCount: number
  symbolCount: number
  externalModuleCount: number
  nodeCount: number
  relationshipCount: number
  lastIndexedAt: number | null
  lastJob: IndexJobRecord | null
}

/** Supported persistent project memory categories. */
export type MemoryCategory = 'semantic' | 'decision' | 'episodic'

/** Verified evidence source types permitted to back stored memories. */
export type MemoryEvidenceSourceType = 'file' | 'commit' | 'event' | 'user'

/** Lifecycle validity state of a memory entry. */
export type MemoryValidityStatus = 'active' | 'superseded' | 'invalidated' | 'expired'

/** Staleness tracking state for evidence-backed memory entries. */
export type MemoryStalenessState = 'fresh' | 'stale' | 'unknown'

/** Actor classification recorded in memory provenance. */
export type MemoryOriginActor = 'user' | 'system' | 'git' | 'agent-with-evidence'

/** Structured provenance metadata attached to a memory entry (never contains secrets). */
export interface MemoryProvenance {
  actor: MemoryOriginActor
  sessionId?: string | null
  turn?: number | null
  toolName?: string | null
  note?: string | null
}

/** JSON-safe metadata value persisted in `memory_evidence.metadata_json`. */
export type MemoryJsonValue =
  | string
  | number
  | boolean
  | null
  | MemoryJsonValue[]
  | { [key: string]: MemoryJsonValue }

/** Input describing one verifiable evidence item backing a memory record. */
export interface MemoryEvidenceInput {
  sourceType: MemoryEvidenceSourceType
  sourceRef: string
  excerpt?: string | null
  lineStart?: number | null
  lineEnd?: number | null
  expectedContentHash?: string | null
  expectedCommit?: string | null
  observedAt?: number
  metadata?: Readonly<Record<string, MemoryJsonValue>>
}

/** Persisted row in `memory_evidence`. */
export interface MemoryEvidenceRecord {
  id: string
  projectId: string
  memoryId: string
  sourceType: MemoryEvidenceSourceType
  sourceRef: string
  excerpt: string | null
  lineStart: number | null
  lineEnd: number | null
  expectedContentHash: string | null
  expectedCommit: string | null
  observedAt: number
  metadata: Record<string, MemoryJsonValue>
}

/** Input payload for creating a persistent, evidence-backed memory entry. */
export interface CreateMemoryEntryInput {
  /** Optional explicit guard asserting caller targets the open store's project ID. */
  projectId?: string
  category: MemoryCategory
  title: string
  content: string
  summary?: string | null
  scopeKey?: string
  confidence?: number
  tags?: readonly string[]
  provenance: MemoryProvenance
  evidence: readonly MemoryEvidenceInput[]
  /** When true and an active duplicate exists, attach any new distinct evidence rows. */
  mergeEvidenceOnDuplicate?: boolean
  createdAt?: number
  verifiedAt?: number
}

/** Persisted row in `memory_entries` joined with its evidence records. */
export interface MemoryEntryRecord {
  id: string
  projectId: string
  category: MemoryCategory
  title: string
  content: string
  summary: string | null
  scopeKey: string
  fingerprint: string
  confidence: number
  validityStatus: MemoryValidityStatus
  stalenessState: MemoryStalenessState
  staleReason: string | null
  staleDetectedAt: number | null
  verifiedAt: number | null
  invalidatedAt: number | null
  invalidatedReason: string | null
  supersededById: string | null
  originKind: MemoryEvidenceSourceType
  provenance: MemoryProvenance
  tags: string[]
  createdAt: number
  updatedAt: number
  evidence: MemoryEvidenceRecord[]
}

/** Outcome returned by {@link ProjectMemoryRepository.recordMemory}. */
export interface RecordMemoryResult {
  status: 'created' | 'duplicate'
  entry: MemoryEntryRecord
  matchedBy?: 'fingerprint'
  evidenceAdded: number
}

/** Query filters for listing persistent memory entries within one project. */
export interface MemoryListFilter {
  category?: MemoryCategory
  validityStatus?: MemoryValidityStatus | readonly MemoryValidityStatus[]
  stalenessState?: MemoryStalenessState | readonly MemoryStalenessState[]
  scopeKey?: string
  sourceType?: MemoryEvidenceSourceType
  sourceRef?: string
  minConfidence?: number
  limit?: number
  offset?: number
}

/** Search options for FTS5 retrieval over persistent project memory. */
export interface MemorySearchOptions extends MemoryListFilter {
  /** Restrict results strictly to `active` entries (default true). */
  activeOnly?: boolean
}

/** Search hit returned by FTS5 retrieval. */
export interface MemorySearchHit {
  entry: MemoryEntryRecord
  rank: number
}

/** Aggregate statistics for persistent project memory rows. */
export interface ProjectMemoryStats {
  projectId: string
  totalEntries: number
  activeEntries: number
  supersededEntries: number
  invalidatedEntries: number
  staleEntries: number
  evidenceCount: number
  byCategory: Record<MemoryCategory, number>
}

/** Reason descriptor emitted when secret-pattern or high-entropy filtering rejects text. */
export interface SecretDetectionFinding {
  kind: 'pattern' | 'high_entropy' | 'sensitive_path'
  rule: string
  field: string
}

/** Configurable weights and decay settings for deterministic hybrid memory retrieval. */
export interface HybridRankingWeights {
  ftsWeight: number
  graphWeight: number
  recencyWeight: number
  confidenceWeight: number
  freshnessWeight: number
  /** Half-life in days for exponential recency decay (default 30). */
  recencyHalfLifeDays: number
  /** Score multiplier applied to explicitly requested stale entries (default 0.25). */
  stalePenalty: number
}

/** Request options for hybrid FTS5 + depth-2 graph memory retrieval. */
export interface HybridMemoryRetrievalRequest {
  query: string
  /** Optional workspace-relative file paths used as depth-0 graph proximity seeds. */
  seedFiles?: readonly string[]
  /** Optional symbol names used as depth-0 graph proximity seeds. */
  seedSymbols?: readonly string[]
  /** Optional category restriction. */
  category?: MemoryCategory
  /** Maximum graph traversal hops (hard-capped at 2; default 2). */
  maxGraphDepth?: number
  /** Maximum number of entries to return (default 10). */
  limit?: number
  /** Memory context token budget (default 1200). */
  memoryTokenBudget?: number
  /** Explicit opt-in to include stale memories marked `verifiedAsCurrent: false` (default false). */
  includeStale?: boolean
  /** Explicit opt-in to include expired/invalidated/superseded entries marked `verifiedAsCurrent: false` (default false). */
  includeInactive?: boolean
  /** Optional minimum confidence filter (`0..1`). */
  minConfidence?: number
  /** Optional ranking weight overrides. */
  rankingWeights?: Partial<HybridRankingWeights>
  /** Deterministic reference clock in ms (defaults to `Date.now()`). */
  nowMs?: number
}

/** Component-level score breakdown recorded in retrieval traces. */
export interface HybridScoreBreakdown {
  ftsRawBm25: number | null
  ftsNormalized: number
  graphProximity: number
  graphHops: number | null
  recency: number
  confidence: number
  freshness: number
  staleMultiplier: number
  finalScore: number
}

/** One evidence-backed, ranked memory item returned by hybrid retrieval. */
export interface HybridMemoryRetrievalItem {
  id: string
  category: MemoryCategory
  title: string
  content: string
  summary: string | null
  scopeKey: string
  evidence: MemoryEvidenceRecord[]
  confidence: number
  updatedAt: number
  verifiedAt: number | null
  validityStatus: MemoryValidityStatus
  stalenessState: MemoryStalenessState
  staleReason: string | null
  /** Strictly true only when `validityStatus === 'active'` and `stalenessState !== 'stale'` with backing evidence. */
  verifiedAsCurrent: boolean
  matchedBy: Array<'fts' | 'graph'>
  score: HybridScoreBreakdown
}

/** Retrieval trace explaining candidate selection, suppression, and budget accounting. */
export interface HybridRetrievalTrace {
  ftsCandidates: number
  graphSeedNodes: number
  graphReachableFiles: number
  graphCandidates: number
  excludedStale: number
  excludedInactive: number
  duplicatesSuppressed: number
  budgetTrimmed: number
  estimatedMemoryTokens: number
  memoryTokenBudget: number
  effectiveGraphDepth: number
}

/** Complete output from deterministic hybrid memory retrieval. */
export interface HybridMemoryRetrievalResult {
  items: HybridMemoryRetrievalItem[]
  trace: HybridRetrievalTrace
}

/** Combined bounded prompt context assembly for Phase 5 memory + Phase 4 code graph. */
export interface CombinedContextResult {
  memoryText: string | null
  codeGraphText: string | null
  combinedText: string
  memoryTokens: number
  codeGraphTokens: number
  totalTokens: number
  memoryBudgetTokens: number
  codeGraphBudgetTokens: number
  totalBudgetTokens: number
  truncated: boolean
}

/** Internal repository contract for persistent project memory (before agent tools). */
export interface ProjectMemoryRepositoryContract {
  recordMemory(input: CreateMemoryEntryInput): Promise<RecordMemoryResult>
  getMemoryById(memoryId: string): MemoryEntryRecord | null
  findDuplicate(input: Pick<CreateMemoryEntryInput, 'category' | 'content' | 'scopeKey'>): MemoryEntryRecord | null
  listMemories(filter?: MemoryListFilter): MemoryEntryRecord[]
  searchMemories(query: string, options?: MemorySearchOptions): MemorySearchHit[]
  addEvidence(memoryId: string, evidence: MemoryEvidenceInput): Promise<MemoryEvidenceRecord>
  markStale(memoryId: string, reason: string, detectedAt?: number): Promise<MemoryEntryRecord>
  markFresh(memoryId: string, verifiedAt?: number): Promise<MemoryEntryRecord>
  markStalenessBySource(
    sourceType: MemoryEvidenceSourceType,
    sourceRef: string,
    reason: string,
    detectedAt?: number,
  ): Promise<number>
  supersedeMemory(existingMemoryId: string, replacement: CreateMemoryEntryInput): Promise<MemoryEntryRecord>
  invalidateMemory(memoryId: string, reason: string, invalidatedAt?: number): Promise<MemoryEntryRecord>
  deleteMemory(memoryId: string): Promise<boolean>
  getMemoryStats(): ProjectMemoryStats
}

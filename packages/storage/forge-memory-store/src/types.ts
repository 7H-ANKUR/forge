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

// ---------------------------------------------------------------------------
// Phase 5: Persistent Project Memory Contracts
// ---------------------------------------------------------------------------

/** Persistent memory category. */
export type MemoryType = 'semantic' | 'decision' | 'episode'

/** Origin kind of a stored memory or evidence record. */
export type MemorySourceType = 'file' | 'commit' | 'event' | 'user'

/** Verification / freshness state of a stored memory. */
export type MemoryValidityStatus = 'valid' | 'stale' | 'needs_verification' | 'invalidated'

/** Event action stored in `memory_activity`. */
export type MemoryActivityAction =
  | 'created'
  | 'updated'
  | 'verified'
  | 'marked_stale'
  | 'needs_verification'
  | 'invalidated'
  | 'forgotten'

/** Sort order supported by `listMemories`. */
export type MemorySortOrder =
  | 'recent'
  | 'oldest'
  | 'confidence_desc'
  | 'confidence_asc'
  | 'verified_recent'

/** One traceable evidence entry linked to a memory. */
export interface MemoryEvidenceInput {
  sourceType: MemorySourceType
  reference: string
  lineStart?: number | null
  lineEnd?: number | null
  fileHash?: string | null
  gitCommit?: string | null
  excerpt?: string | null
  verified?: boolean
}

/** Row in `memory_evidence`. */
export interface MemoryEvidenceRecord {
  id: string
  memoryId: string
  projectId: string
  sourceType: MemorySourceType
  reference: string
  lineStart: number | null
  lineEnd: number | null
  fileHash: string | null
  gitCommit: string | null
  excerpt: string | null
  verified: boolean
  isStale: boolean
  staleReason: string | null
  createdAt: number
  lastCheckedAt: number | null
}

/** Row in `memories` enriched with compact primary evidence summary. */
export interface MemoryRecord {
  id: string
  projectId: string
  memoryType: MemoryType
  title: string
  content: string
  summary: string
  rationale: string | null
  alternatives: string[]
  tradeoffs: string[]
  relatedFiles: string[]
  relatedSymbols: string[]
  sessionId: string | null
  sourceType: MemorySourceType
  confidence: number
  validityStatus: MemoryValidityStatus
  stalenessReason: string | null
  contentHash: string
  createdAt: number
  updatedAt: number
  lastVerifiedAt: number | null
  evidenceCount: number
  primaryEvidence: MemoryEvidenceRecord | null
}

/** Full memory inspection payload including all evidence records. */
export interface MemoryDetailRecord extends MemoryRecord {
  evidence: MemoryEvidenceRecord[]
}

/** Row in `memory_activity`. */
export interface MemoryActivityRecord {
  id: string
  projectId: string
  memoryId: string | null
  action: MemoryActivityAction
  summary: string
  timestamp: number
}

/** Row in `memory_settings` (per-project). */
export interface MemorySettingsRecord {
  projectId: string
  autoCapture: boolean
  enableRetrieval: boolean
  reviewBeforeSave: boolean
  tokenBudget: number
  maxResults: number
  updatedAt: number
}

/** Overview statistics computed strictly from persisted rows. */
export interface MemoryOverviewStats {
  projectId: string
  displayName: string
  rootPath: string
  totalCount: number
  semanticCount: number
  decisionCount: number
  episodeCount: number
  validCount: number
  staleCount: number
  needsVerificationCount: number
  invalidatedCount: number
  lastUpdatedAt: number | null
  lastVerifiedAt: number | null
  recentActivity: MemoryActivityRecord[]
  settings: MemorySettingsRecord
}

/** Input payload for persisting a new or deduplicated memory. */
export interface MemoryWriteInput {
  memoryType: MemoryType
  title: string
  content: string
  summary?: string
  rationale?: string | null
  alternatives?: readonly string[]
  tradeoffs?: readonly string[]
  relatedFiles?: readonly string[]
  relatedSymbols?: readonly string[]
  sessionId?: string | null
  sourceType: MemorySourceType
  confidence: number
  validityStatus: MemoryValidityStatus
  stalenessReason?: string | null
  contentHash: string
  lastVerifiedAt?: number | null
  evidence: readonly MemoryEvidenceInput[]
}

/** Filter parameters for `listMemories`. */
export interface MemoryListFilter {
  memoryType?: MemoryType
  validityStatus?: MemoryValidityStatus
  sourceType?: MemorySourceType
  search?: string
  sort?: MemorySortOrder
  limit?: number
  offset?: number
}

/** One FTS5 raw hit before hybrid ranking. */
export interface MemoryFtsMatch {
  memory: MemoryRecord
  ftsRank: number
}

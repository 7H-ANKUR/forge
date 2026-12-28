/**
 * Pure, client-safe types and Typert Remote boundary DTOs for `@deepseek-ai/dsh-forge-code-graph`.
 * Contains zero Node.js or database imports so browser bundles can consume `./types`.
 * @module @deepseek-ai/dsh-forge-code-graph/types
 */

export type GraphNodeKind = 'file' | 'symbol' | 'external_module'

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

export type EdgeOrigin = 'EXTRACTED' | 'INFERRED'

export type ResolutionStatus = 'exact' | 'heuristic' | 'unresolved' | 'ambiguous'

export interface IndexWorkspaceSummary {
  projectId: string
  jobId: string
  filesScanned: number
  filesAdded: number
  filesModified: number
  filesRenamed: number
  filesDeleted: number
  filesSkippedUnchanged: number
  filesWithParseErrors: number
  symbolsWritten: number
  relationshipsWritten: number
  interruptedJobsRecovered: number
  durationMs: number
}

export interface FindSymbolsFilter {
  query: string
  symbolType?: SymbolKind
  language?: string
  exportedOnly?: boolean
  limit?: number
}

export interface FoundSymbolItem {
  id: string
  name: string
  qualifiedName: string
  symbolType: SymbolKind
  relativePath: string
  language: string
  startLine: number
  endLine: number
  signature: string
  isExported: boolean
}

export interface GraphEdgeNeighbor {
  nodeId: string
  nodeKind: GraphNodeKind
  label: string
  relativePath: string | null
  depth: number
  relationshipType: RelationshipType
  edgeOrigin: EdgeOrigin
  resolutionStatus: ResolutionStatus
  confidence: number
  evidence: string
  viaNodeLabel: string
  startLine: number
  endLine: number
}

export interface GraphTraversalOptions {
  maxDepth?: number
  maxNodes?: number
  minConfidence?: number
  relationshipTypes?: readonly RelationshipType[]
}

export interface DependencyQueryResult {
  target: string
  matchedNodeLabels: string[]
  dependencies: GraphEdgeNeighbor[]
  externalModules: string[]
  truncated: boolean
}

export interface ImpactQueryResult {
  target: string
  matchedNodeLabels: string[]
  dependents: GraphEdgeNeighbor[]
  affectedFiles: string[]
  affectedTests: string[]
  truncated: boolean
}

export interface GraphPathStep {
  fromLabel: string
  toLabel: string
  relationshipType: RelationshipType
  edgeOrigin: EdgeOrigin
  resolutionStatus: ResolutionStatus
  confidence: number
  sourceRelativePath: string | null
  startLine: number
}

export interface GraphPathResult {
  from: string
  to: string
  found: boolean
  steps: GraphPathStep[]
}

export interface ModuleBoundarySummary {
  moduleDirectory: string
  fileCount: number
  symbolCount: number
  externalDependencies: string[]
}

export interface DependencyCycle {
  files: string[]
}

export interface ArchitectureSummary {
  projectId: string
  fileCount: number
  symbolCount: number
  externalModuleCount: number
  relationshipCount: number
  topDirectories: ModuleBoundarySummary[]
  hubFiles: Array<{ relativePath: string; symbolCount: number; inDegree: number; outDegree: number }>
  externalDependencies: string[]
  cyclesCount: number
}

export type GitChangeKind = 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked'

export interface GitChangedFileDto {
  relativePath: string
  oldPath: string | null
  kind: GitChangeKind
  staged: boolean
  unstaged: boolean
  addedLines: number
  deletedLines: number
}

export interface GitWorkspaceChangesDto {
  isGitRepo: boolean
  branch: string | null
  files: GitChangedFileDto[]
  error: string | null
}

export interface GitFileDiffDto {
  relativePath: string
  staged: boolean
  diff: string
  truncated: boolean
  error: string | null
}

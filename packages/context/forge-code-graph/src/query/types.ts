/**
 * Result and filter types for FORGE recursive-CTE code graph queries.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import type {
  EdgeOrigin,
  GraphNodeKind,
  RelationshipType,
  ResolutionStatus,
  SymbolKind,
} from '@deepseek-ai/dsh-forge-memory-store'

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

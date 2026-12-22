/**
 * Browser-safe RPC contract mirroring `@deepseek-ai/dsh-api-forge-controller`.
 * Keeps the client bundle decoupled from Host Node modules.
 * @module @deepseek-ai/dsh-client-ui-forge-panels/client
 */

export type RemoteEnvelope<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code?: string; readonly message: string } }

export interface IndexJobSnapshot {
  readonly jobId: string
  readonly projectId: string
  readonly projectRoot: string
  readonly status: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed'
  readonly phase: string
  readonly forceFullReindex: boolean
  readonly error?: string
  readonly summary?: {
    readonly filesScanned: number
    readonly symbolsWritten: number
    readonly relationshipsWritten: number
    readonly durationMs: number
  }
}

export interface GraphSymbolItem {
  readonly id: string
  readonly name: string
  readonly qualifiedName: string
  readonly symbolType: string
  readonly relativePath: string
  readonly startLine: number
  readonly isExported: boolean
}

export interface GraphBoundaryItem {
  readonly moduleDirectory: string
  readonly fileCount: number
  readonly symbolCount: number
}

export interface GraphArchitectureView {
  readonly fileCount: number
  readonly symbolCount: number
  readonly relationshipCount: number
  readonly externalModuleCount?: number
  readonly cyclesCount?: number
  readonly topDirectories?: readonly GraphBoundaryItem[]
}

export interface GraphDependencyView {
  readonly target: string
  readonly dependencies: readonly {
    readonly nodeId: string
    readonly label: string
    readonly relativePath: string | null
    readonly relationshipType: string
    readonly edgeOrigin: string
  }[]
  readonly externalModules: readonly string[]
  readonly truncated: boolean
}

export interface GraphImpactView {
  readonly target: string
  readonly affectedFiles: readonly string[]
  readonly affectedTests: readonly string[]
  readonly truncated: boolean
}

export interface MemoryEvidenceItem {
  readonly sourceType: string
  readonly sourceRef: string
  readonly excerpt: string | null
  readonly lineStart?: number | null
}

export interface MemoryItemView {
  readonly id: string
  readonly category: 'semantic' | 'decision' | 'episodic'
  readonly title: string
  readonly content: string
  readonly summary: string | null
  readonly confidence: number
  readonly validityStatus: string
  readonly updatedAt: number
  readonly evidence: readonly MemoryEvidenceItem[]
}

export interface MemoryStatsView {
  readonly projectId: string
  readonly fileCount: number
  readonly symbolCount: number
  readonly relationshipCount: number
  readonly memory: {
    readonly totalEntries: number
    readonly activeEntries: number
    readonly staleEntries: number
    readonly invalidatedEntries: number
  }
}

export interface UsageEntryView {
  readonly requestKey: string
  readonly provider: string
  readonly model: string
  readonly promptTokens: number | null
  readonly completionTokens: number | null
  readonly totalTokens: number | null
  readonly costOrigin: string
  readonly costInr: number | null
  readonly createdAt: number
}

export interface UsageSummaryView {
  readonly totalRequests: number
  readonly promptTokens: number
  readonly completionTokens: number
  readonly totalTokens: number
  readonly measuredCostInr: number
  readonly estimatedCostInr: number
  readonly totalCostInr: number
  readonly byProviderModel?: readonly {
    readonly key: string
    readonly requests: number
    readonly totalTokens: number
    readonly totalInr: number
  }[]
  readonly alerts?: readonly {
    readonly scope: string
    readonly message: string
    readonly threshold: 'warning_80' | 'limit_100'
  }[]
}

export interface BudgetStatusView {
  readonly scope: string
  readonly scopeKey: string
  readonly spentInr: number
  readonly limitInr: number
  readonly ratio: number
  readonly state: 'ok' | 'warning_80' | 'limit_100'
}

export interface BudgetCheckView {
  readonly blocked: boolean
  readonly statuses: readonly BudgetStatusView[]
}

export interface McpTemplateView {
  readonly id: string
  readonly displayName: string
  readonly description: string
  readonly category: string
  readonly transport: 'stdio' | 'streamable-http'
  readonly permissionLevel: 'read-only' | 'workspace-write' | 'privileged'
  readonly requiredCredentials: readonly string[]
}

export interface McpServerView {
  readonly projectKey: string
  readonly serverName: string
  readonly scopedName: string
  readonly templateId?: string
  readonly transport: 'stdio' | 'streamable-http'
  readonly enabled: boolean
  readonly registered: boolean
  readonly permissionLevel: 'read-only' | 'workspace-write' | 'privileged'
  readonly status: { readonly state: string; readonly lastError?: string }
}

export interface McpHealthView {
  readonly ok: boolean
  readonly error?: string
  readonly toolNames: readonly string[]
}

export interface ForgeRemoteNamespaces {
  readonly forgeCodeGraph?: {
    startIndex(req: { projectRoot: string; forceFullReindex?: boolean }): Promise<RemoteEnvelope<IndexJobSnapshot>>
    cancelIndex(jobId: string): Promise<RemoteEnvelope<{ jobId: string; cancelled: boolean }>>
    listJobs(projectRoot?: string): Promise<RemoteEnvelope<IndexJobSnapshot[]>>
    architectureSummary(req: { projectRoot: string }): Promise<RemoteEnvelope<GraphArchitectureView>>
    findSymbols(req: { projectRoot: string; query: string; limit?: number }): Promise<RemoteEnvelope<GraphSymbolItem[]>>
    queryDeps(req: { projectRoot: string; target: string; maxDepth?: number }): Promise<RemoteEnvelope<GraphDependencyView>>
    queryImpact(req: { projectRoot: string; target: string; maxDepth?: number }): Promise<RemoteEnvelope<GraphImpactView>>
  }
  readonly forgeMemory?: {
    stats(req: { projectRoot: string }): Promise<RemoteEnvelope<MemoryStatsView>>
    search(req: {
      projectRoot: string
      query: string
      category?: 'semantic' | 'decision' | 'episodic'
      includeStale?: boolean
      limit?: number
    }): Promise<RemoteEnvelope<{ items: MemoryItemView[] }>>
    forget(req: { projectRoot: string; memoryId: string; reason: string; mode: 'invalidate' | 'delete' }): Promise<RemoteEnvelope<unknown>>
    reconcile(req: { projectRoot: string }): Promise<RemoteEnvelope<{ checkedEntries: number; invalidatedDeleted: number; renamesMigrated: number }>>
    cleanup(req: { projectRoot: string }): Promise<RemoteEnvelope<{ duplicatesMerged: number; inactivePruned: number }>>
  }
  readonly forgeUsage?: {
    usageSummary(req?: { projectId?: string }): Promise<RemoteEnvelope<UsageSummaryView>>
    usageLog(req?: { projectId?: string; limit?: number }): Promise<RemoteEnvelope<UsageEntryView[]>>
    checkBudget(req?: { projectId?: string }): Promise<RemoteEnvelope<BudgetCheckView>>
    setBudgets(req: { dailyLimitInr?: number; projectLimitInr?: number; enforceHardLimit?: boolean }): Promise<RemoteEnvelope<{ ok: true }>>
  }
  readonly forgeMcp?: {
    listTemplates(): Promise<RemoteEnvelope<McpTemplateView[]>>
    searchTemplates(req: { query?: string }): Promise<RemoteEnvelope<McpTemplateView[]>>
    listServers(req?: { projectKey?: string }): Promise<RemoteEnvelope<McpServerView[]>>
    installTemplate(req: {
      projectKey: string
      templateId: string
      serverName?: string
      approved?: boolean
      projectRoot?: string
      parameters?: Record<string, string>
    }): Promise<RemoteEnvelope<McpServerView>>
    setEnabled(req: { projectKey: string; serverName: string; enabled: boolean }): Promise<RemoteEnvelope<McpServerView>>
    restartServer(req: { projectKey: string; serverName: string }): Promise<RemoteEnvelope<{ ok: true }>>
    checkHealth(req: { projectKey: string; serverName: string }): Promise<RemoteEnvelope<McpHealthView>>
    removeServer(req: { projectKey: string; serverName: string }): Promise<RemoteEnvelope<{ ok: true }>>
  }
}

export function unwrapRemote<T>(result: RemoteEnvelope<T> | T): T {
  if (typeof result === 'object' && result !== null && 'ok' in result) {
    if (result.ok) return result.value
    throw new Error(result.error.message || result.error.code || 'Remote request failed')
  }
  return result
}

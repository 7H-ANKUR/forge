/**
 * Pure, client-safe types and event declarations for `@deepseek-ai/dsh-forge-mcp-hub`.
 * @module @deepseek-ai/dsh-forge-mcp-hub
 */

export type McpCategory =
  | 'source_control'
  | 'databases'
  | 'browser_web'
  | 'productivity'
  | 'cloud_infra'
  | 'dev_env'
  | 'other'

export type McpTrustLevel = 'verified' | 'community' | 'unverified'

export type McpAuthType =
  | 'none'
  | 'oauth'
  | 'api_key'
  | 'access_token'
  | 'env_vars'
  | 'custom_headers'

export type McpListingState =
  | 'available'
  | 'installed'
  | 'connected'
  | 'disconnected'
  | 'needs_auth'
  | 'failed'
  | 'disabled'

export type McpToolRiskLevel = 'read' | 'write' | 'destructive'

export type McpTransportKind = 'stdio' | 'streamable-http'

export interface McpCatalogItemDto {
  readonly id: string
  readonly serverName: string
  readonly displayName: string
  readonly description: string
  readonly category: McpCategory
  readonly publisher: string
  readonly docsUrl: string
  readonly installMethod: string
  readonly transport: McpTransportKind
  readonly authType: McpAuthType
  readonly authGuide: string
  readonly requiredConfigFields: readonly string[]
  readonly defaultCommand?: string
  readonly defaultArgs?: readonly string[]
  readonly defaultUrl?: string
  readonly trustLevel: McpTrustLevel
  readonly source: 'curated' | 'official_registry' | 'custom'
  readonly listingState: McpListingState
  readonly supportsTools: boolean
  readonly supportsResources: boolean
  readonly supportsPrompts: boolean
}

export interface McpConnectedServerDto {
  readonly name: string
  readonly configured: boolean
  readonly state: string
  readonly attempt: number | null
  readonly lastError: string | null
  readonly transport: McpTransportKind | 'unknown'
  readonly toolCount: number
  readonly toolNames: readonly string[]
  readonly projectDisabled: boolean
  readonly scope: 'global' | 'custom' | 'plugin'
}

export interface CustomMcpServerInputDto {
  readonly serverName: string
  readonly description?: string
  readonly transport: McpTransportKind
  readonly command?: string
  readonly args?: readonly string[]
  readonly cwd?: string
  readonly url?: string
  readonly env?: Readonly<Record<string, string>>
  readonly headers?: Readonly<Record<string, string>>
  readonly startupTimeoutMs?: number
  readonly approvedLocalCommand?: boolean
  readonly enabled?: boolean
}

export interface CustomMcpServerRecordDto {
  readonly serverName: string
  readonly description: string
  readonly transport: McpTransportKind
  readonly command: string | null
  readonly args: readonly string[]
  readonly cwd: string | null
  readonly url: string | null
  readonly envKeys: readonly string[]
  readonly headerKeys: readonly string[]
  readonly startupTimeoutMs: number
  readonly approvedLocalCommand: boolean
  readonly enabled: boolean
  readonly updatedAt: number
}

export interface McpToolPermissionDto {
  readonly serverName: string
  readonly toolName: string
  readonly enabled: boolean
  readonly riskLevel: McpToolRiskLevel
  readonly requireApproval: boolean
  readonly updatedAt: number
}

export interface SetToolPermissionInputDto {
  readonly serverName: string
  readonly toolName: string
  readonly enabled?: boolean
  readonly riskLevel?: McpToolRiskLevel
  readonly requireApproval?: boolean
}

export interface McpActivityEntryDto {
  readonly id: string
  readonly serverName: string | null
  readonly action: 'connect' | 'disconnect' | 'restart' | 'probe' | 'custom_add' | 'custom_remove' | 'permission' | 'guard_block' | 'registry_refresh' | 'error'
  readonly summary: string
  readonly level: 'info' | 'warn' | 'error'
  readonly timestamp: number
}

export interface RegistryRefreshResultDto {
  readonly sourceUrl: string
  readonly ok: boolean
  readonly importedCount: number
  readonly rejectedCount: number
  readonly error: string | null
  readonly refreshedAt: number
}

export interface McpHubOverviewDto {
  readonly catalogCount: number
  readonly connectedCount: number
  readonly failedCount: number
  readonly customCount: number
  readonly disabledToolCount: number
  readonly recentActivity: readonly McpActivityEntryDto[]
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** Emitted when MCP catalogue, custom servers, permissions, or activity change. @mode emit */
    'forge-mcp-hub/changed'(): void
  }
}

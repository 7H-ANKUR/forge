/**
 * FORGE Phase 6 MCP Hub service (`ctx.forgeMcpHub` / `ctx.remote.forgeMcpHub`).
 * Wraps `ctx.mcpManager` and `ctx.tools` directly (no parallel MCP client or tool pipeline).
 * @module @deepseek-ai/dsh-forge-mcp-hub
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { getCuratedCatalog } from './catalogue.ts'
import { registerForgeMcpHubCommands } from './commands.ts'
import { parseMcpToolName, registerMcpPermissionGuard } from './guard.ts'
import { assertSafeMcpEnvOrHeaders, redactMcpSecrets } from './redact.ts'
import { fetchOfficialRegistry, OFFICIAL_MCP_REGISTRY_URL } from './registry.ts'
import { inferToolRisk, McpHubStore, type StoredCustomServerRow } from './store.ts'
import type {
  CustomMcpServerInputDto,
  CustomMcpServerRecordDto,
  McpActivityEntryDto,
  McpCatalogItemDto,
  McpCategory,
  McpConnectedServerDto,
  McpHubOverviewDto,
  McpListingState,
  McpToolPermissionDto,
  RegistryRefreshResultDto,
  SetToolPermissionInputDto,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeMcpHub: ForgeMcpHubService
  }
}

export interface Config {
  /** Override SQLite path (use `:memory:` in isolated tests). */
  dbPath?: string
  /** Optional override URL for official registry metadata refresh. */
  registryUrl?: string
}

const ForgeMcpHubConfig: z<Config> = z.object({
  dbPath: z.string(),
  registryUrl: z.string(),
})

const SERVER_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/u

function resolveDefaultDbPath(ctx: Context): string {
  const getter = Reflect.get(ctx, 'get')
  if (typeof getter === 'function') {
    const homePaths = getter.call(ctx, 'homePaths') as { home?: string } | undefined
    if (homePaths?.home) return join(homePaths.home, 'forge-mcp-hub.sqlite')
  }
  return join(homedir(), '.forge', 'mcp-hub.sqlite')
}

function toPublicRecord(row: StoredCustomServerRow): CustomMcpServerRecordDto {
  return {
    serverName: row.serverName,
    description: row.description,
    transport: row.transport,
    command: row.command,
    args: row.args,
    cwd: row.cwd,
    url: row.url,
    envKeys: row.envKeys,
    headerKeys: row.headerKeys,
    startupTimeoutMs: row.startupTimeoutMs,
    approvedLocalCommand: row.approvedLocalCommand,
    enabled: row.enabled,
    updatedAt: row.updatedAt,
  }
}

function mapListingState(state: string): McpListingState {
  switch (state) {
    case 'connected': return 'connected'
    case 'waiting-credentials':
    case 'waiting-authorization': return 'needs_auth'
    case 'disabled': return 'disabled'
    case 'failed': return 'failed'
    case 'connecting': return 'installed'
    default: return 'disconnected'
  }
}

export class ForgeMcpHubService extends TypertRemoteService {
  static readonly inject = ['mcpManager', 'tools', 'commands'] as const
  static readonly Config = ForgeMcpHubConfig

  private readonly store: McpHubStore
  private readonly registryUrl: string
  private readonly liveDisposers = new Map<string, () => void>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeMcpHub')
    this.store = new McpHubStore(config.dbPath ?? resolveDefaultDbPath(ctx))
    this.registryUrl = config.registryUrl ?? OFFICIAL_MCP_REGISTRY_URL

    const disposeGuard = registerMcpPermissionGuard(ctx, this.store, () => {
      ctx.emit('forge-mcp-hub/changed')
    })

    const disposeCommands = registerForgeMcpHubCommands(ctx, {
      overview: () => this.overview(),
      connected: root => this.connected(root),
      restartServer: name => this.restartServer(name),
      disconnectServer: name => this.disconnectServer(name),
    })

    const disposeStatus = ctx.on('mcp-manager/status', (name, status) => {
      if (status.state === 'failed') {
        this.store.recordActivity({
          serverName: name,
          action: 'error',
          level: 'error',
          summary: `Server "${name}" entered failed state (${status.reason}).`,
        })
      }
      ctx.emit('forge-mcp-hub/changed')
    })

    // Only mount previously user-approved & enabled custom servers on startup.
    for (const saved of this.store.listCustomServers()) {
      if (!saved.enabled) continue
      if (saved.transport === 'stdio' && !saved.approvedLocalCommand) continue
      try {
        this.mountCustomRecord(saved)
      } catch (err: unknown) {
        this.store.recordActivity({
          serverName: saved.serverName,
          action: 'error',
          level: 'error',
          summary: `Failed to restore custom server "${saved.serverName}": ${err instanceof Error ? err.message : String(err)}`,
        })
      }
    }

    ctx.effect(() => () => {
      for (const dispose of this.liveDisposers.values()) dispose()
      this.liveDisposers.clear()
      disposeStatus()
      disposeCommands()
      disposeGuard()
      this.store.close()
    }, 'forge-mcp-hub.lifecycle')
  }

  private mountCustomRecord(saved: StoredCustomServerRow): void {
    const existing = this.liveDisposers.get(saved.serverName)
    if (existing) {
      existing()
      this.liveDisposers.delete(saved.serverName)
    }

    if (saved.transport === 'stdio') {
      if (!saved.command) throw new Error('stdio server requires a command.')
      if (!saved.approvedLocalCommand) {
        throw new Error('Explicit user approval is required before launching a local stdio MCP command.')
      }
      const dispose = this.ctx.mcpManager.register(saved.serverName, {
        transport: 'stdio',
        command: saved.command,
        args: [...saved.args],
        env: saved.env,
        cwd: saved.cwd ?? '',
        startupTimeoutMs: saved.startupTimeoutMs,
      })
      this.liveDisposers.set(saved.serverName, dispose)
      return
    }

    if (!saved.url) throw new Error('streamable-http server requires a URL.')
    const dispose = this.ctx.mcpManager.register(saved.serverName, {
      transport: 'streamable-http',
      url: saved.url,
      headers: saved.headers,
      startupTimeoutMs: saved.startupTimeoutMs,
    })
    this.liveDisposers.set(saved.serverName, dispose)
  }

  private discoverToolsByServer(): Map<string, string[]> {
    const byServer = new Map<string, string[]>()
    try {
      const entries = this.ctx.tools.getAll()
      for (const def of entries) {
        const parsed = parseMcpToolName(def.name)
        if (!parsed) continue
        const list = byServer.get(parsed.serverName) ?? []
        list.push(parsed.toolName)
        byServer.set(parsed.serverName, list)
      }
    } catch (_err: unknown) {
      // Tools registry may be unavailable during shutdown.
    }
    return byServer
  }

  /** Return live MCP Hub overview metrics and recent redacted activity. */
  @Remote('overview')
  overview(): McpHubOverviewDto {
    const servers = this.ctx.mcpManager.list()
    const connectedCount = servers.filter(s => s.status.state === 'connected').length
    const failedCount = servers.filter(s => s.status.state === 'failed').length
    const disabledToolCount = this.store.listToolPermissions().filter(p => !p.enabled).length
    return {
      catalogCount: getCuratedCatalog().length + this.store.listRegistryCache().length,
      connectedCount,
      failedCount,
      customCount: this.store.listCustomServers().length,
      disabledToolCount,
      recentActivity: this.store.listActivity(20),
    }
  }

  /** Return searchable MCP catalogue enriched with honest live connection states. */
  @Remote('catalogue')
  catalogue(query?: string, category?: McpCategory): readonly McpCatalogItemDto[] {
    const live = new Map(this.ctx.mcpManager.list().map(s => [s.name, s.status.state]))
    const merged: McpCatalogItemDto[] = [
      ...getCuratedCatalog(),
      ...this.store.listRegistryCache(),
    ]
    const seen = new Set<string>()
    const deduped: McpCatalogItemDto[] = []
    for (const item of merged) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      const liveState = live.get(item.serverName)
      deduped.push({
        ...item,
        listingState: liveState !== undefined ? mapListingState(liveState) : 'available',
      })
    }

    const q = (query ?? '').trim().toLowerCase()
    return deduped.filter((item) => {
      if (category && item.category !== category) return false
      if (!q) return true
      return (
        item.displayName.toLowerCase().includes(q)
        || item.serverName.toLowerCase().includes(q)
        || item.description.toLowerCase().includes(q)
        || item.publisher.toLowerCase().includes(q)
      )
    })
  }

  /** Explicitly refresh cached metadata from the Official MCP Registry (untrusted metadata). */
  @Remote('refreshRegistry')
  async refreshRegistry(): Promise<RegistryRefreshResultDto> {
    const result = await fetchOfficialRegistry(this.registryUrl)
    if (result.ok) {
      this.store.replaceRegistryCache(result.items)
      this.store.recordActivity({
        serverName: null,
        action: 'registry_refresh',
        level: 'info',
        summary: `Refreshed MCP Registry metadata (${result.items.length} listed, ${result.rejectedCount} rejected).`,
      })
    } else {
      this.store.recordActivity({
        serverName: null,
        action: 'error',
        level: 'warn',
        summary: `MCP Registry refresh failed: ${result.error ?? 'unknown error'}`,
      })
    }
    this.ctx.emit('forge-mcp-hub/changed')
    return {
      sourceUrl: this.registryUrl,
      ok: result.ok,
      importedCount: result.items.length,
      rejectedCount: result.rejectedCount,
      error: result.error,
      refreshedAt: Date.now(),
    }
  }

  /** Return all configured, custom, and plugin-registered MCP servers with live status. */
  @Remote('connected')
  connected(projectRoot?: string): readonly McpConnectedServerDto[] {
    const toolsByServer = this.discoverToolsByServer()
    const customMap = new Map(this.store.listCustomServers().map(c => [c.serverName, c]))
    return this.ctx.mcpManager.list().map((entry) => {
      const custom = customMap.get(entry.name)
      const toolNames = toolsByServer.get(entry.name) ?? []
      const rawError = 'lastError' in entry.status && typeof entry.status.lastError === 'string'
        ? redactMcpSecrets(entry.status.lastError)
        : null
      return {
        name: entry.name,
        configured: entry.configured,
        state: entry.status.state,
        attempt: 'attempt' in entry.status && typeof entry.status.attempt === 'number' ? entry.status.attempt : null,
        lastError: rawError,
        transport: custom?.transport ?? 'unknown',
        toolCount: toolNames.length,
        toolNames,
        projectDisabled: projectRoot ? this.store.isProjectServerDisabled(projectRoot, entry.name) : false,
        scope: custom ? 'custom' : entry.configured ? 'global' : 'plugin',
      }
    })
  }

  /** List persisted custom MCP server definitions (credential keys only, never values). */
  @Remote('listCustomServers')
  listCustomServers(): readonly CustomMcpServerRecordDto[] {
    return this.store.listCustomServers().map(toPublicRecord)
  }

  /** Add or update a custom MCP server with strict secret-template & stdio approval checks. */
  @Remote('addCustomServer')
  addCustomServer(input: CustomMcpServerInputDto): CustomMcpServerRecordDto {
    const name = input.serverName.trim()
    if (!SERVER_NAME_RE.test(name)) {
      throw new Error('Server name must match [A-Za-z0-9_-]{1,32}.')
    }
    assertSafeMcpEnvOrHeaders(input.env, 'env')
    assertSafeMcpEnvOrHeaders(input.headers, 'headers')

    if (input.transport === 'stdio') {
      if (!input.command?.trim()) throw new Error('A stdio MCP server requires a command.')
      if (input.approvedLocalCommand !== true) {
        throw new Error('Explicit user approval is required before adding a local stdio MCP command.')
      }
    } else {
      if (!input.url?.trim()) throw new Error('A streamable-http MCP server requires a URL.')
      const parsedUrl = new URL(input.url.trim())
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        throw new Error('MCP server URL must use http:// or https://.')
      }
    }

    const saved = this.store.upsertCustomServer({ ...input, serverName: name })
    if (saved.enabled) {
      this.mountCustomRecord(saved)
    } else {
      this.disconnectServer(saved.serverName)
    }

    this.store.recordActivity({
      serverName: saved.serverName,
      action: 'custom_add',
      level: 'info',
      summary: `Registered custom ${saved.transport} MCP server "${saved.serverName}".`,
    })
    this.ctx.emit('forge-mcp-hub/changed')
    return toPublicRecord(saved)
  }

  /** Remove a custom MCP server and unmount it from `ctx.mcpManager`. */
  @Remote('removeCustomServer')
  removeCustomServer(serverName: string): boolean {
    this.disconnectServer(serverName)
    const removed = this.store.removeCustomServer(serverName)
    if (removed) {
      this.store.recordActivity({
        serverName,
        action: 'custom_remove',
        level: 'info',
        summary: `Removed custom MCP server "${serverName}".`,
      })
      this.ctx.emit('forge-mcp-hub/changed')
    }
    return removed
  }

  /** Unmount a Hub-managed custom server without deleting its saved definition. */
  @Remote('disconnectServer')
  disconnectServer(serverName: string): boolean {
    const dispose = this.liveDisposers.get(serverName)
    if (!dispose) return false
    dispose()
    this.liveDisposers.delete(serverName)
    this.store.recordActivity({
      serverName,
      action: 'disconnect',
      level: 'info',
      summary: `Disconnected MCP server "${serverName}".`,
    })
    this.ctx.emit('forge-mcp-hub/changed')
    return true
  }

  /** Restart/reconnect one server through `ctx.mcpManager.restart()`. */
  @Remote('restartServer')
  async restartServer(serverName: string): Promise<void> {
    await this.ctx.mcpManager.restart(serverName)
    this.store.recordActivity({
      serverName,
      action: 'restart',
      level: 'info',
      summary: `Restarted MCP server "${serverName}".`,
    })
    this.ctx.emit('forge-mcp-hub/changed')
  }

  /** Probe one server through `ctx.mcpManager.probe()`. */
  @Remote('probeServer')
  async probeServer(serverName: string): Promise<{ ok: boolean; toolCount: number; error: string | null }> {
    const result = await this.ctx.mcpManager.probe(serverName)
    const ok = result.ok
    const toolCount = result.ok ? result.toolNames.length : 0
    const error = result.ok ? null : redactMcpSecrets(result.message)
    this.store.recordActivity({
      serverName,
      action: 'probe',
      level: ok ? 'info' : 'warn',
      summary: ok
        ? `Probe succeeded for "${serverName}" (${toolCount} tool(s)).`
        : `Probe failed for "${serverName}" (${result.stage}): ${error}`,
    })
    this.ctx.emit('forge-mcp-hub/changed')
    return { ok, toolCount, error }
  }

  /** List configured and inferred tool permissions across connected MCP servers. */
  @Remote('listToolPermissions')
  listToolPermissions(serverName?: string): readonly McpToolPermissionDto[] {
    const saved = this.store.listToolPermissions(serverName)
    const byKey = new Map(saved.map(p => [`${p.serverName}::${p.toolName}`, p]))
    const discovered = this.discoverToolsByServer()
    for (const [srv, tools] of discovered) {
      if (serverName && srv !== serverName) continue
      for (const tool of tools) {
        const key = `${srv}::${tool}`
        if (!byKey.has(key)) {
          const risk = inferToolRisk(tool)
          byKey.set(key, {
            serverName: srv,
            toolName: tool,
            enabled: true,
            riskLevel: risk,
            requireApproval: risk === 'destructive',
            updatedAt: 0,
          })
        }
      }
    }
    return [...byKey.values()].sort((a, b) =>
      `${a.serverName}/${a.toolName}`.localeCompare(`${b.serverName}/${b.toolName}`),
    )
  }

  /** Set per-tool enable/risk/approval policy. */
  @Remote('setToolPermission')
  setToolPermission(input: SetToolPermissionInputDto): McpToolPermissionDto {
    const updated = this.store.setToolPermission(input)
    this.store.recordActivity({
      serverName: input.serverName,
      action: 'permission',
      level: 'info',
      summary: `Updated permission for ${input.serverName}/${input.toolName} (enabled=${updated.enabled}, risk=${updated.riskLevel}, approval=${updated.requireApproval}).`,
    })
    this.ctx.emit('forge-mcp-hub/changed')
    return updated
  }

  /** Enable or block a global/custom MCP server inside a specific project workspace. */
  @Remote('setProjectServerPolicy')
  setProjectServerPolicy(projectRoot: string, serverName: string, disabled: boolean): boolean {
    this.store.setProjectServerDisabled(projectRoot, serverName, disabled)
    this.store.recordActivity({
      serverName,
      action: 'permission',
      level: 'info',
      summary: `${disabled ? 'Blocked' : 'Allowed'} MCP server "${serverName}" for project ${projectRoot}.`,
    })
    this.ctx.emit('forge-mcp-hub/changed')
    return true
  }

  /** Return recent secret-redacted MCP Hub activity entries. */
  @Remote('activity')
  activity(limit?: number): readonly McpActivityEntryDto[] {
    return this.store.listActivity(limit ?? 50)
  }
}

export default ForgeMcpHubService

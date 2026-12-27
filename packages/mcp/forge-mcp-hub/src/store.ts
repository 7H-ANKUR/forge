/**
 * SQLite persistence (`node:sqlite`, WAL mode) for FORGE MCP Hub:
 * custom server configs (templates only, never plaintext secrets), tool permissions,
 * project-level server blocks, cached registry metadata, and redacted activity logs.
 * @module @deepseek-ai/dsh-forge-mcp-hub
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { redactMcpSecrets } from './redact.ts'
import type {
  CustomMcpServerInputDto,
  CustomMcpServerRecordDto,
  McpActivityEntryDto,
  McpCatalogItemDto,
  McpToolPermissionDto,
  McpToolRiskLevel,
  McpTransportKind,
  SetToolPermissionInputDto,
} from './types.ts'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS mcp_hub_custom_servers (
  server_name TEXT PRIMARY KEY,
  description TEXT NOT NULL DEFAULT '',
  transport TEXT NOT NULL,
  command TEXT,
  args_json TEXT NOT NULL DEFAULT '[]',
  cwd TEXT,
  url TEXT,
  env_json TEXT NOT NULL DEFAULT '{}',
  headers_json TEXT NOT NULL DEFAULT '{}',
  startup_timeout_ms INTEGER NOT NULL DEFAULT 30000,
  approved_local_command INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_hub_tool_permissions (
  server_name TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  risk_level TEXT NOT NULL DEFAULT 'read',
  require_approval INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (server_name, tool_name)
);

CREATE TABLE IF NOT EXISTS mcp_hub_project_overrides (
  project_root TEXT NOT NULL,
  server_name TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_root, server_name)
);

CREATE TABLE IF NOT EXISTS mcp_hub_registry_cache (
  id TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_hub_activity (
  id TEXT PRIMARY KEY,
  server_name TEXT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  timestamp INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mcp_activity_ts ON mcp_hub_activity(timestamp DESC);
`

function parseJsonOr<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch (_err: unknown) {
    // Corrupted cached JSON falls back cleanly.
    return fallback
  }
}

export interface StoredCustomServerRow extends CustomMcpServerRecordDto {
  readonly env: Record<string, string>
  readonly headers: Record<string, string>
}

export class McpHubStore {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec(SCHEMA_SQL)
  }

  close(): void {
    this.db.close()
  }

  upsertCustomServer(input: CustomMcpServerInputDto): StoredCustomServerRow {
    const now = Date.now()
    const env = { ...(input.env ?? {}) }
    const headers = { ...(input.headers ?? {}) }
    const args = [...(input.args ?? [])]
    const timeout = input.startupTimeoutMs ?? 30_000
    const approved = input.approvedLocalCommand === true
    const enabled = input.enabled !== false

    this.db.prepare(`
      INSERT INTO mcp_hub_custom_servers
      (server_name, description, transport, command, args_json, cwd, url,
       env_json, headers_json, startup_timeout_ms, approved_local_command, enabled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(server_name) DO UPDATE SET
        description = excluded.description,
        transport = excluded.transport,
        command = excluded.command,
        args_json = excluded.args_json,
        cwd = excluded.cwd,
        url = excluded.url,
        env_json = excluded.env_json,
        headers_json = excluded.headers_json,
        startup_timeout_ms = excluded.startup_timeout_ms,
        approved_local_command = excluded.approved_local_command,
        enabled = excluded.enabled,
        updated_at = excluded.updated_at
    `).run(
      input.serverName,
      (input.description ?? '').trim(),
      input.transport,
      input.command ?? null,
      JSON.stringify(args),
      input.cwd ?? null,
      input.url ?? null,
      JSON.stringify(env),
      JSON.stringify(headers),
      timeout,
      approved ? 1 : 0,
      enabled ? 1 : 0,
      now,
    )

    return {
      serverName: input.serverName,
      description: (input.description ?? '').trim(),
      transport: input.transport,
      command: input.command ?? null,
      args,
      cwd: input.cwd ?? null,
      url: input.url ?? null,
      envKeys: Object.keys(env),
      headerKeys: Object.keys(headers),
      startupTimeoutMs: timeout,
      approvedLocalCommand: approved,
      enabled,
      updatedAt: now,
      env,
      headers,
    }
  }

  listCustomServers(): StoredCustomServerRow[] {
    const rows = this.db.prepare('SELECT * FROM mcp_hub_custom_servers ORDER BY server_name ASC').all() as Array<Record<string, unknown>>
    return rows.map((row) => {
      const env = parseJsonOr<Record<string, string>>(row['env_json'] as string, {})
      const headers = parseJsonOr<Record<string, string>>(row['headers_json'] as string, {})
      return {
        serverName: String(row['server_name']),
        description: String(row['description']),
        transport: row['transport'] as McpTransportKind,
        command: typeof row['command'] === 'string' ? row['command'] : null,
        args: parseJsonOr<string[]>(row['args_json'] as string, []),
        cwd: typeof row['cwd'] === 'string' ? row['cwd'] : null,
        url: typeof row['url'] === 'string' ? row['url'] : null,
        envKeys: Object.keys(env),
        headerKeys: Object.keys(headers),
        startupTimeoutMs: Number(row['startup_timeout_ms']),
        approvedLocalCommand: Number(row['approved_local_command']) !== 0,
        enabled: Number(row['enabled']) !== 0,
        updatedAt: Number(row['updated_at']),
        env,
        headers,
      }
    })
  }

  removeCustomServer(serverName: string): boolean {
    const res = this.db.prepare('DELETE FROM mcp_hub_custom_servers WHERE server_name = ?').run(serverName)
    return Number(res.changes) > 0
  }

  setToolPermission(input: SetToolPermissionInputDto): McpToolPermissionDto {
    const existing = this.getToolPermission(input.serverName, input.toolName)
    const next: McpToolPermissionDto = {
      serverName: input.serverName,
      toolName: input.toolName,
      enabled: input.enabled ?? existing?.enabled ?? true,
      riskLevel: input.riskLevel ?? existing?.riskLevel ?? inferToolRisk(input.toolName),
      requireApproval: input.requireApproval ?? existing?.requireApproval ?? false,
      updatedAt: Date.now(),
    }
    this.db.prepare(`
      INSERT INTO mcp_hub_tool_permissions
      (server_name, tool_name, enabled, risk_level, require_approval, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(server_name, tool_name) DO UPDATE SET
        enabled = excluded.enabled,
        risk_level = excluded.risk_level,
        require_approval = excluded.require_approval,
        updated_at = excluded.updated_at
    `).run(
      next.serverName,
      next.toolName,
      next.enabled ? 1 : 0,
      next.riskLevel,
      next.requireApproval ? 1 : 0,
      next.updatedAt,
    )
    return next
  }

  getToolPermission(serverName: string, toolName: string): McpToolPermissionDto | null {
    const row = this.db.prepare(
      'SELECT * FROM mcp_hub_tool_permissions WHERE server_name = ? AND tool_name = ?',
    ).get(serverName, toolName) as Record<string, unknown> | undefined
    if (!row) return null
    return {
      serverName: String(row['server_name']),
      toolName: String(row['tool_name']),
      enabled: Number(row['enabled']) !== 0,
      riskLevel: row['risk_level'] as McpToolRiskLevel,
      requireApproval: Number(row['require_approval']) !== 0,
      updatedAt: Number(row['updated_at']),
    }
  }

  listToolPermissions(serverName?: string): McpToolPermissionDto[] {
    const rows = (serverName
      ? this.db.prepare('SELECT * FROM mcp_hub_tool_permissions WHERE server_name = ? ORDER BY tool_name ASC').all(serverName)
      : this.db.prepare('SELECT * FROM mcp_hub_tool_permissions ORDER BY server_name ASC, tool_name ASC').all()
    ) as Array<Record<string, unknown>>
    return rows.map(row => ({
      serverName: String(row['server_name']),
      toolName: String(row['tool_name']),
      enabled: Number(row['enabled']) !== 0,
      riskLevel: row['risk_level'] as McpToolRiskLevel,
      requireApproval: Number(row['require_approval']) !== 0,
      updatedAt: Number(row['updated_at']),
    }))
  }

  setProjectServerDisabled(projectRoot: string, serverName: string, disabled: boolean): void {
    this.db.prepare(`
      INSERT INTO mcp_hub_project_overrides (project_root, server_name, disabled, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(project_root, server_name) DO UPDATE SET
        disabled = excluded.disabled,
        updated_at = excluded.updated_at
    `).run(projectRoot, serverName, disabled ? 1 : 0, Date.now())
  }

  isProjectServerDisabled(projectRoot: string, serverName: string): boolean {
    const row = this.db.prepare(
      'SELECT disabled FROM mcp_hub_project_overrides WHERE project_root = ? AND server_name = ?',
    ).get(projectRoot, serverName) as { disabled?: number } | undefined
    return row ? Number(row.disabled) !== 0 : false
  }

  replaceRegistryCache(items: readonly McpCatalogItemDto[]): void {
    const now = Date.now()
    this.db.exec('DELETE FROM mcp_hub_registry_cache')
    const insert = this.db.prepare(
      'INSERT INTO mcp_hub_registry_cache (id, payload_json, updated_at) VALUES (?, ?, ?)',
    )
    for (const item of items) {
      insert.run(item.id, JSON.stringify(item), now)
    }
  }

  listRegistryCache(): McpCatalogItemDto[] {
    const rows = this.db.prepare('SELECT payload_json FROM mcp_hub_registry_cache ORDER BY id ASC').all() as Array<{ payload_json: string }>
    const out: McpCatalogItemDto[] = []
    for (const row of rows) {
      const parsed = parseJsonOr<McpCatalogItemDto | null>(row.payload_json, null)
      if (parsed) out.push(parsed)
    }
    return out
  }

  recordActivity(entry: Omit<McpActivityEntryDto, 'id' | 'timestamp'>): McpActivityEntryDto {
    const rec: McpActivityEntryDto = {
      id: `mcp-act:${randomUUID()}`,
      serverName: entry.serverName,
      action: entry.action,
      summary: redactMcpSecrets(entry.summary).slice(0, 400),
      level: entry.level,
      timestamp: Date.now(),
    }
    this.db.prepare(`
      INSERT INTO mcp_hub_activity (id, server_name, action, summary, level, timestamp)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(rec.id, rec.serverName, rec.action, rec.summary, rec.level, rec.timestamp)
    return rec
  }

  listActivity(limit = 50): McpActivityEntryDto[] {
    const rows = this.db.prepare(
      'SELECT * FROM mcp_hub_activity ORDER BY timestamp DESC LIMIT ?',
    ).all(limit) as Array<Record<string, unknown>>
    return rows.map(row => ({
      id: String(row['id']),
      serverName: typeof row['server_name'] === 'string' ? row['server_name'] : null,
      action: row['action'] as McpActivityEntryDto['action'],
      summary: String(row['summary']),
      level: row['level'] as McpActivityEntryDto['level'],
      timestamp: Number(row['timestamp']),
    }))
  }
}

export function inferToolRisk(toolName: string): McpToolRiskLevel {
  const lower = toolName.toLowerCase()
  if (/(delete|remove|drop|destroy|truncate|purge|terminate|kill|revoke|force_push|deploy)/u.test(lower)) {
    return 'destructive'
  }
  if (/(create|update|write|insert|edit|patch|post|send|merge|close|execute|run|push|upload|set)/u.test(lower)) {
    return 'write'
  }
  return 'read'
}

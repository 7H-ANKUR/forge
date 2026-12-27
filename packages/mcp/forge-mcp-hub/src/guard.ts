/**
 * `ctx.tools.guard()` enforcement for MCP tools (`mcp__<server>__<tool>`).
 * Blocks disabled tools, project-blocked servers, and unapproved destructive calls,
 * logging every block with secrets redacted.
 * @module @deepseek-ai/dsh-forge-mcp-hub
 */

import type { Context } from '@deepseek-ai/cordis'
import { inferToolRisk, type McpHubStore } from './store.ts'

export function parseMcpToolName(name: string): { serverName: string; toolName: string } | null {
  if (!name.startsWith('mcp__')) return null
  const rest = name.slice(5)
  const sep = rest.indexOf('__')
  if (sep <= 0 || sep + 2 >= rest.length) return null
  return {
    serverName: rest.slice(0, sep),
    toolName: rest.slice(sep + 2),
  }
}

export function registerMcpPermissionGuard(
  ctx: Context,
  store: McpHubStore,
  onChanged: () => void,
): () => void {
  return ctx.tools.guard((exec) => {
    const parsed = parseMcpToolName(exec.name)
    if (!parsed) return undefined

    const cwd = exec.agent?.session.header.cwd
    if (cwd && store.isProjectServerDisabled(cwd, parsed.serverName)) {
      store.recordActivity({
        serverName: parsed.serverName,
        action: 'guard_block',
        level: 'warn',
        summary: `Blocked ${exec.name}: server "${parsed.serverName}" is disabled for project ${cwd}.`,
      })
      onChanged()
      return `MCP server "${parsed.serverName}" is disabled for this project by FORGE MCP Hub.`
    }

    const perm = store.getToolPermission(parsed.serverName, parsed.toolName)
    if (perm && !perm.enabled) {
      store.recordActivity({
        serverName: parsed.serverName,
        action: 'guard_block',
        level: 'warn',
        summary: `Blocked ${exec.name}: tool is disabled in MCP Hub Permissions.`,
      })
      onChanged()
      return `MCP tool "${exec.name}" is disabled in FORGE MCP Hub Permissions.`
    }

    const risk = perm?.riskLevel ?? inferToolRisk(parsed.toolName)
    if (perm?.requireApproval || risk === 'destructive') {
      // Explicit opt-in required: perm with enabled=true & requireApproval=false allows destructive tools.
      const explicitlyApproved = perm !== null && perm.enabled && !perm.requireApproval
      if (!explicitlyApproved) {
        store.recordActivity({
          serverName: parsed.serverName,
          action: 'guard_block',
          level: 'warn',
          summary: `Blocked ${exec.name}: requires explicit approval (${risk} operation).`,
        })
        onChanged()
        return `MCP tool "${exec.name}" (${risk}) requires explicit approval in FORGE MCP Hub Permissions before execution.`
      }
    }

    return undefined
  })
}

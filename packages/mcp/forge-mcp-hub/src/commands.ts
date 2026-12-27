/**
 * Human-facing `/mcp` slash command backed directly by `ForgeMcpHubService`.
 * @module @deepseek-ai/dsh-forge-mcp-hub
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandDefinition, CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import type { McpConnectedServerDto, McpHubOverviewDto } from './types.ts'

export interface McpHubCommandBackend {
  overview(): McpHubOverviewDto
  connected(projectRoot?: string): readonly McpConnectedServerDto[]
  restartServer(name: string): Promise<void>
  disconnectServer(name: string): boolean
}

export function registerForgeMcpHubCommands(
  ctx: Context,
  backend: McpHubCommandBackend,
): () => void {
  const cmd: CommandDefinition = {
    definitionId: brandString<CommandDefinitionId>('forge-mcp-hub/mcp'),
    name: 'mcp',
    description: 'Manage FORGE MCP Hub integrations (/mcp list|status|tools|connect|disconnect).',
    input: { hint: '[list|status|tools|connect <name>|disconnect <name>]', attachments: false },
    async handler(invocation) {
      const tokens = invocation.rawInput.trim().split(/\s+/u).filter(Boolean)
      const sub = (tokens[0] ?? 'status').toLowerCase()
      const cwd = invocation.agent.session.header.cwd

      if (sub === 'status') {
        const ov = backend.overview()
        return {
          kind: 'success',
          text: [
            'FORGE MCP Hub:',
            `  Catalogue integrations: ${ov.catalogCount}`,
            `  Connected servers: ${ov.connectedCount}`,
            `  Failed servers: ${ov.failedCount}`,
            `  Custom servers: ${ov.customCount}`,
            `  Disabled tools: ${ov.disabledToolCount}`,
          ].join('\n'),
        }
      }

      if (sub === 'list') {
        const servers = backend.connected(cwd)
        if (servers.length === 0) {
          return { kind: 'success', text: 'No MCP servers configured or connected yet. Open MCP Hub to browse or add a custom server.' }
        }
        return {
          kind: 'success',
          text: servers.map(s => `- ${s.name}: ${s.state} (${s.toolCount} tool(s), ${s.transport}${s.projectDisabled ? ', disabled in project' : ''})`).join('\n'),
        }
      }

      if (sub === 'tools') {
        const servers = backend.connected(cwd)
        const lines: string[] = []
        for (const s of servers) {
          lines.push(`${s.name} (${s.toolNames.length}): ${s.toolNames.length > 0 ? s.toolNames.join(', ') : '(none discovered)'}`)
        }
        return {
          kind: 'success',
          text: lines.length > 0 ? lines.join('\n') : 'No connected MCP tools discovered yet.',
        }
      }

      if (sub === 'connect') {
        const name = tokens[1]
        if (!name) return { kind: 'error', text: 'Usage: /mcp connect <server-name>' }
        try {
          await backend.restartServer(name)
          return { kind: 'success', text: `Requested connection/restart for MCP server "${name}".` }
        } catch (err: unknown) {
          return { kind: 'error', text: err instanceof Error ? err.message : String(err) }
        }
      }

      if (sub === 'disconnect') {
        const name = tokens[1]
        if (!name) return { kind: 'error', text: 'Usage: /mcp disconnect <server-name>' }
        const ok = backend.disconnectServer(name)
        return ok
          ? { kind: 'success', text: `Disconnected custom MCP server "${name}".` }
          : { kind: 'error', text: `Server "${name}" is not a Hub-managed custom server. Disable global/row servers in MCP settings.` }
      }

      return {
        kind: 'error',
        text: `Unknown /mcp subcommand "${sub}". Use: list, status, tools, connect <name>, disconnect <name>.`,
      }
    },
  }

  return ctx.commands.register(cmd)
}

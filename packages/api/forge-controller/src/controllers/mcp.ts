/**
 * Typert `@Remote` controller for `forgeMcp` backed strictly by the shared
 * `ctx.forgeMcpTemplates` and `ctx.mcpManager` singletons.
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  McpCredentialBindingStatus,
  McpManagedPresetStatus,
  McpServerHealthReport,
  McpServerTemplate,
} from '@deepseek-ai/dsh-forge-mcp-templates'
import type { McpManagedServerView } from '@deepseek-ai/dsh-mcp-manager'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { runForgeAction, unavailableServiceError } from '../errors.ts'
import type {
  ForgeMcpInstallTemplateRequest,
  ForgeMcpListServersRequest,
  ForgeMcpSearchTemplatesRequest,
  ForgeMcpServerRefRequest,
  ForgeMcpToggleServerRequest,
} from '../types.ts'
import { parseRequest, resolveAuthorizedProjectRoot } from '../validation.ts'

const searchTemplatesSchema = z.object({
  query: z.string().optional(),
  category: z.enum(['filesystem', 'source-control', 'database', 'web', 'browser', 'custom']).optional(),
})

const installTemplateSchema = z.object({
  projectKey: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
  templateId: z.string().min(1),
  serverName: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/).optional(),
  parameters: z.record(z.string(), z.string()).optional(),
  credentialBindings: z.record(z.string(), z.string()).optional(),
  permissionLevel: z.enum(['read-only', 'workspace-write', 'privileged']).optional(),
  allowedTools: z.array(z.string()).optional(),
  deniedTools: z.array(z.string()).optional(),
  toolLoading: z.enum(['eager', 'on-demand']).optional(),
  enabled: z.boolean().optional(),
  approved: z.boolean().optional(),
  projectRoot: z.string().min(1).optional(),
})

const toggleServerSchema = z.object({
  projectKey: z.string().min(1),
  serverName: z.string().min(1),
  enabled: z.boolean(),
})

const serverRefSchema = z.object({
  projectKey: z.string().min(1),
  serverName: z.string().min(1),
})

const listServersSchema = z.object({
  projectKey: z.string().min(1).optional(),
})

/** Remote controller exposing `forgeMcp` over the existing MCP singletons. */
export class ForgeMcpController extends TypertRemoteService {
  constructor(ctx: Context, private readonly allowedProjectRoots: readonly string[]) {
    super(ctx, 'forgeMcpController', { namespace: 'forgeMcp' })
  }

  private requireTemplates() {
    const service = this.ctx.get('forgeMcpTemplates')
    if (!service) throw unavailableServiceError('forgeMcpTemplates')
    return service
  }

  private requireManager() {
    const manager = this.ctx.get('mcpManager')
    if (!manager) throw unavailableServiceError('mcpManager')
    return manager
  }

  @Remote('listTemplates')
  listTemplates(): McpServerTemplate[] {
    return this.requireTemplates().listTemplates()
  }

  @Remote('searchTemplates')
  searchTemplates(request?: ForgeMcpSearchTemplatesRequest): McpServerTemplate[] {
    const input = request === undefined ? {} : parseRequest(searchTemplatesSchema, request, 'forgeMcp.searchTemplates')
    return this.requireTemplates().searchTemplates(input.query ?? '', input.category)
  }

  @Remote('installTemplate')
  installTemplate(request: ForgeMcpInstallTemplateRequest): Promise<McpManagedPresetStatus> {
    return runForgeAction('mcp', () => {
      const input = parseRequest(installTemplateSchema, request, 'forgeMcp.installTemplate')
      const projectRoot = input.projectRoot !== undefined
        ? resolveAuthorizedProjectRoot(input.projectRoot, this.allowedProjectRoots)
        : undefined
      return this.requireTemplates().installTemplate({
        projectKey: input.projectKey,
        templateId: input.templateId,
        ...(input.serverName !== undefined ? { serverName: input.serverName } : {}),
        ...(input.parameters !== undefined ? { parameters: input.parameters } : {}),
        ...(input.credentialBindings !== undefined ? { credentialBindings: input.credentialBindings } : {}),
        ...(input.permissionLevel !== undefined ? { permissionLevel: input.permissionLevel } : {}),
        ...(input.allowedTools !== undefined ? { allowedTools: input.allowedTools } : {}),
        ...(input.deniedTools !== undefined ? { deniedTools: input.deniedTools } : {}),
        ...(input.toolLoading !== undefined ? { toolLoading: input.toolLoading } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.approved !== undefined ? { approved: input.approved } : {}),
        ...(projectRoot !== undefined ? { projectRoot } : {}),
      })
    })
  }

  @Remote('setEnabled')
  setEnabled(request: ForgeMcpToggleServerRequest): Promise<McpManagedPresetStatus> {
    return runForgeAction('mcp', () => {
      const input = parseRequest(toggleServerSchema, request, 'forgeMcp.setEnabled')
      return this.requireTemplates().setEnabled(input.projectKey, input.serverName, input.enabled)
    })
  }

  @Remote('removeServer')
  removeServer(request: ForgeMcpServerRefRequest): Promise<{ ok: true }> {
    return runForgeAction('mcp', () => {
      const input = parseRequest(serverRefSchema, request, 'forgeMcp.removeServer')
      this.requireTemplates().removeServer(input.projectKey, input.serverName)
      return { ok: true as const }
    })
  }

  @Remote('restartServer')
  restartServer(request: ForgeMcpServerRefRequest): Promise<{ ok: true }> {
    return runForgeAction('mcp', async () => {
      const input = parseRequest(serverRefSchema, request, 'forgeMcp.restartServer')
      await this.requireTemplates().restartServer(input.projectKey, input.serverName)
      return { ok: true as const }
    })
  }

  @Remote('checkHealth')
  checkHealth(request: ForgeMcpServerRefRequest): Promise<McpServerHealthReport> {
    return runForgeAction('mcp', async () => {
      const input = parseRequest(serverRefSchema, request, 'forgeMcp.checkHealth')
      return this.requireTemplates().checkHealth(input.projectKey, input.serverName)
    })
  }

  @Remote('checkCredentials')
  checkCredentials(request: ForgeMcpServerRefRequest): Promise<McpCredentialBindingStatus[]> {
    return runForgeAction('mcp', async () => {
      const input = parseRequest(serverRefSchema, request, 'forgeMcp.checkCredentials')
      return this.requireTemplates().checkCredentials(input.projectKey, input.serverName)
    })
  }

  @Remote('listServers')
  listServers(request?: ForgeMcpListServersRequest): McpManagedPresetStatus[] {
    const input = request === undefined ? {} : parseRequest(listServersSchema, request, 'forgeMcp.listServers')
    return this.requireTemplates().listServers(input.projectKey)
  }

  @Remote('listManagerServers')
  listManagerServers(): McpManagedServerView[] {
    return this.requireManager().list()
  }
}

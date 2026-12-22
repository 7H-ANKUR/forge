/**
 * `ForgeMcpTemplatesService` (`ctx.forgeMcpTemplates`) layered directly over the
 * existing Cordis MCP manager (`ctx.mcpManager`).
 *
 * Manages templates, per-project presets, scoped credential references, secret
 * redaction, enable/disable controls, health checks, failure recovery, permission
 * gating (`tools/pre-execute`), and untrusted-output sanitization (`tools/post-execute`).
 * @module @deepseek-ai/dsh-forge-mcp-templates
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { McpManagedServerStatus, McpServerRegistration } from '@deepseek-ai/dsh-mcp-manager'
import type { PostToolDecision, PreToolDecision } from '@deepseek-ai/dsh-tools'
import { McpTemplateCatalog } from './catalog.ts'
import { ForgeMcpTemplatesError } from './error.ts'
import {
  assessInstallApproval,
  assessMcpOperationApproval,
  assertCredentialRefsScopedToProject,
  collectServerCredentialRefs,
  describeCredentialBindings,
  redactMcpSecrets,
  resolveCredentialReferences,
  sanitizeUntrustedContentBlocks,
  sanitizeUntrustedMcpOutput,
} from './security.ts'
import type {
  McpCredentialBindingStatus,
  McpHealthCheckOptions,
  McpManagedPresetStatus,
  McpProjectPreset,
  McpProjectServerConfig,
  McpServerHealthReport,
  McpServerTemplate,
  McpTemplateCategory,
  McpTemplateInstallOptions,
} from './types.ts'
import {
  interpolateTemplateString,
  scopedServerName,
  validateProjectPreset,
  validateServerConfig,
} from './validation.ts'

/** Default relative path for per-project MCP presets. */
export const PROJECT_MCP_PRESET_REL_PATH = '.forge/mcp.json'

/** Optional configuration for {@link ForgeMcpTemplatesService}. */
export interface ForgeMcpTemplatesConfig {
  /** Override preset relative path inside project roots (default `.forge/mcp.json`). */
  presetRelativePath?: string | undefined
  /** Whether to sanitize MCP tool output via `tools/post-execute` (default `true`). */
  sanitizeToolOutput?: boolean | undefined
  /** Whether to enforce permission/approval gates via `tools/pre-execute` (default `true`). */
  enforcePermissions?: boolean | undefined
  /** Optional custom templates registered at startup. */
  customTemplates?: McpServerTemplate[] | undefined
}

interface ActiveRegistration {
  projectKey: string
  serverName: string
  scopedName: string
  config: McpProjectServerConfig
  dispose: () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeMcpTemplates: ForgeMcpTemplatesService
  }
}

/**
 * Resolve a server's `McpServerRegistration` payload for `ctx.mcpManager.register()`.
 * Keeps `${credential:REF}` templates intact so `mcp-client` / `ctx.credentials` resolves
 * them per connection without leaking plaintext values into presets.
 */
function toManagerRegistration(config: McpProjectServerConfig): McpServerRegistration {
  const base: McpServerRegistration = {
    transport: config.transport,
    toolLoading: config.toolLoading,
  }
  if (config.transport === 'stdio') {
    base.command = config.command ?? ''
    base.args = [...(config.args ?? [])]
    base.env = { ...(config.env ?? {}) }
    if (config.cwd !== undefined) base.cwd = config.cwd
  } else {
    base.url = config.url ?? ''
    base.headers = { ...(config.headers ?? {}) }
  }
  if (config.startupTimeoutMs !== undefined) base.startupTimeoutMs = config.startupTimeoutMs
  if (config.toolCallTimeoutMs !== undefined) base.toolCallTimeoutMs = config.toolCallTimeoutMs
  if (config.closeTimeoutMs !== undefined) base.closeTimeoutMs = config.closeTimeoutMs
  return base
}

/** Build a `McpProjectServerConfig` from a template, parameter map, and credential bindings. */
function buildServerConfigFromTemplate(
  template: McpServerTemplate,
  options: McpTemplateInstallOptions,
): McpProjectServerConfig {
  const serverName = options.serverName ?? template.id
  const params: Record<string, string> = {}
  for (const param of template.parameters) {
    const provided = options.parameters?.[param.name]
    const value = provided !== undefined && provided.length > 0 ? provided : param.defaultValue
    if (param.required && (value === undefined || value.length === 0)) {
      throw new ForgeMcpTemplatesError(
        'INVALID_TEMPLATE',
        `Template "${template.id}" requires parameter "${param.name}"`,
      )
    }
    if (value !== undefined) {
      if (param.pattern !== undefined) {
        const re = new RegExp(param.pattern)
        if (!re.test(value)) {
          throw new ForgeMcpTemplatesError(
            'INVALID_TEMPLATE',
            `Parameter "${param.name}" for template "${template.id}" does not match ${param.pattern}`,
          )
        }
      }
      params[param.name] = value
    }
  }

  const mapCredRef = (input: string): string => {
    const bindings = options.credentialBindings
    if (!bindings) return input
    return input.replace(/\$\{credential:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_full, ref: string) => {
      const mapped = bindings[ref] ?? ref
      return `\${credential:${mapped}}`
    })
  }

  const mapRecord = (src: Readonly<Record<string, string>> | undefined): Record<string, string> => {
    const out: Record<string, string> = {}
    if (!src) return out
    for (const [k, v] of Object.entries(src)) {
      out[k] = mapCredRef(interpolateTemplateString(v, params, serverName))
    }
    return out
  }

  const credentialRefs = template.requiredCredentials.map(ref => options.credentialBindings?.[ref] ?? ref)
  const config: McpProjectServerConfig = {
    name: serverName,
    templateId: template.id,
    transport: template.transport,
    enabled: options.enabled ?? true,
    permissionLevel: options.permissionLevel ?? template.permissionLevel,
    toolLoading: options.toolLoading ?? template.toolLoading,
    ...(credentialRefs.length > 0 ? { credentialRefs } : {}),
  }

  if (template.transport === 'stdio') {
    config.command = template.command !== undefined
      ? interpolateTemplateString(template.command, params, serverName)
      : ''
    config.args = (template.args ?? []).map(arg => interpolateTemplateString(arg, params, serverName))
    config.env = mapRecord(template.env)
    if (template.cwd !== undefined) {
      config.cwd = interpolateTemplateString(template.cwd, params, serverName)
    }
  } else {
    config.url = template.url !== undefined
      ? interpolateTemplateString(template.url, params, serverName)
      : ''
    config.headers = mapRecord(template.headers)
  }

  if (template.startupTimeoutMs !== undefined) config.startupTimeoutMs = template.startupTimeoutMs
  if (template.toolCallTimeoutMs !== undefined) config.toolCallTimeoutMs = template.toolCallTimeoutMs
  if (options.allowedTools !== undefined) config.allowedTools = [...options.allowedTools]
  if (options.deniedTools !== undefined) config.deniedTools = [...options.deniedTools]

  if (options.projectRoot && config.cwd && isAbsolute(config.cwd)) {
    const rel = relative(options.projectRoot, config.cwd).replace(/\\/g, '/')
    if (rel === '..' || rel.startsWith('../')) {
      throw new ForgeMcpTemplatesError(
        'PERMISSION_DENIED',
        `Server "${serverName}": cwd "${config.cwd}" escapes project root`,
      )
    }
  }

  return config
}

/**
 * Resolve a `tools/*` public tool name (`mcp__<scopedName>__<rawTool>`) back to
 * an active managed server registration and raw tool name.
 */
function matchManagedToolCall(
  toolName: string,
  registrations: Iterable<ActiveRegistration>,
): { registration: ActiveRegistration; rawToolName: string } | undefined {
  for (const registration of registrations) {
    const prefix = `mcp__${registration.scopedName}__`
    if (toolName.startsWith(prefix)) {
      return {
        registration,
        rawToolName: toolName.slice(prefix.length),
      }
    }
  }
  return undefined
}

/**
 * Cordis service extending `ctx.mcpManager` with curated templates, per-project
 * presets, credential scoping/redaction, permission gating, health checks, and
 * graceful disposal.
 */
export class ForgeMcpTemplatesService extends Service {
  static readonly inject = [] as const

  readonly catalog: McpTemplateCatalog
  private readonly presetRelativePath: string
  private readonly presets = new Map<string, McpProjectPreset>()
  private readonly active = new Map<string, ActiveRegistration>()
  private readonly projectRoots = new Map<string, string>()
  private readonly knownSecrets = new Set<string>()
  private disposed = false

  constructor(ctx: Context, config: ForgeMcpTemplatesConfig = {}) {
    super(ctx, 'forgeMcpTemplates')
    this.catalog = new McpTemplateCatalog()
    this.presetRelativePath = config.presetRelativePath ?? PROJECT_MCP_PRESET_REL_PATH
    for (const template of config.customTemplates ?? []) {
      this.catalog.register(template)
    }

    if (config.enforcePermissions ?? true) {
      ctx.inject(['tools'], (toolCtx) => {
        const disposePre = toolCtx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
          const hit = matchManagedToolCall(exec.name, this.active.values())
          if (!hit) return next()
          const sessionCwd = exec.agent?.session.header.cwd
          const sessionProjectKey = sessionCwd ? this.projectKeyForRoot(sessionCwd) : undefined
          const assessment = assessMcpOperationApproval(
            hit.registration.config,
            hit.rawToolName,
            sessionProjectKey,
            hit.registration.projectKey,
          )
          if (assessment.decision === 'deny') {
            return { kind: 'deny', reason: assessment.reason }
          }
          if (assessment.decision === 'ask') {
            return {
              kind: 'ask',
              reason: assessment.reason,
              displayReason: assessment.displayReason,
            }
          }
          return next()
        })
        toolCtx.effect(() => disposePre, 'forge-mcp-templates.pre-execute')
      })
    }

    if (config.sanitizeToolOutput ?? true) {
      ctx.inject(['tools'], (toolCtx) => {
        const disposePost = toolCtx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
          const decision = await next()
          const hit = matchManagedToolCall(exec.name, this.active.values())
          if (!hit) return decision

          const label = `${hit.registration.projectKey}:${hit.registration.serverName}`
          if (decision.kind === 'block') {
            return {
              ...decision,
              feedback: sanitizeUntrustedContentBlocks(decision.feedback, label, this.knownSecrets),
            }
          }
          if (decision.content !== undefined) {
            return {
              kind: 'accept',
              content: sanitizeUntrustedContentBlocks(decision.content, label, this.knownSecrets),
              ...(decision.additionalContexts !== undefined ? { additionalContexts: decision.additionalContexts } : {}),
            }
          }
          if (decision.value !== undefined) {
            const rawText = typeof decision.value === 'string'
              ? decision.value
              : JSON.stringify(decision.value)
            return {
              kind: 'accept',
              value: sanitizeUntrustedMcpOutput(rawText, label, this.knownSecrets),
              ...(decision.additionalContexts !== undefined ? { additionalContexts: decision.additionalContexts } : {}),
            }
          }
          if (result.content.length > 0) {
            return {
              kind: 'accept',
              content: sanitizeUntrustedContentBlocks(result.content, label, this.knownSecrets),
              ...(decision.additionalContexts !== undefined ? { additionalContexts: decision.additionalContexts } : {}),
            }
          }
          return decision
        })
        toolCtx.effect(() => disposePost, 'forge-mcp-templates.post-execute')
      })
    }

    ctx.effect(() => () => {
      this.disposeAll()
    }, 'forge-mcp-templates.lifecycle')
  }

  /** Register a custom template in the discovery catalog. */
  registerTemplate(template: McpServerTemplate): void {
    this.catalog.register(template)
  }

  /** List all available MCP server templates. */
  listTemplates(): McpServerTemplate[] {
    return this.catalog.list()
  }

  /** Search templates by text query and optional category. */
  searchTemplates(query: string = '', category?: McpTemplateCategory): McpServerTemplate[] {
    return this.catalog.search(query, category)
  }

  /** Retrieve one template by id. */
  getTemplate(id: string): McpServerTemplate | undefined {
    return this.catalog.get(id)
  }

  /** Register or update a project preset in memory (validating schema and cross-project credential isolation). */
  setProjectPreset(preset: McpProjectPreset, projectRoot?: string): void {
    validateProjectPreset(preset)
    const foreignRefs = this.collectForeignCredentialRefs(preset.projectKey)
    for (const server of preset.servers) {
      const refs = collectServerCredentialRefs(server)
      assertCredentialRefsScopedToProject(preset.projectKey, refs, preset, foreignRefs)
    }
    const copy: McpProjectPreset = {
      version: preset.version,
      projectKey: preset.projectKey,
      ...(preset.credentialPrefix !== undefined ? { credentialPrefix: preset.credentialPrefix } : {}),
      ...(preset.allowedCredentialRefs !== undefined ? { allowedCredentialRefs: [...preset.allowedCredentialRefs] } : {}),
      servers: preset.servers.map(s => structuredClone(s)),
    }
    this.presets.set(preset.projectKey, copy)
    if (projectRoot !== undefined) {
      this.projectRoots.set(preset.projectKey, normalize(projectRoot))
    }
  }

  /** Retrieve a registered project preset, or `undefined` if absent. */
  getProjectPreset(projectKey: string): McpProjectPreset | undefined {
    const preset = this.presets.get(projectKey)
    return preset ? structuredClone(preset) : undefined
  }

  /** Load a project preset from `<projectRoot>/.forge/mcp.json` and validate it strictly. */
  async loadProjectPreset(projectRoot: string): Promise<McpProjectPreset> {
    const filePath = join(projectRoot, this.presetRelativePath)
    const raw = await readFile(filePath, 'utf8')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      throw new ForgeMcpTemplatesError(
        'INVALID_PRESET',
        `Failed to parse MCP preset JSON at "${filePath}"`,
        { cause: error },
      )
    }
    const preset = parsed as McpProjectPreset
    this.setProjectPreset(preset, projectRoot)
    return structuredClone(preset)
  }

  /** Validate and save a project preset to `<projectRoot>/.forge/mcp.json` (never writes plaintext secrets). */
  async saveProjectPreset(projectRoot: string, preset: McpProjectPreset): Promise<string> {
    this.setProjectPreset(preset, projectRoot)
    const filePath = join(projectRoot, this.presetRelativePath)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, `${JSON.stringify(preset, null, 2)}\n`, 'utf8')
    return filePath
  }

  /**
   * Install a template into a project preset and (when enabled) register it on `ctx.mcpManager`.
   * Privileged or local `stdio` installs require `options.approved === true`.
   */
  installTemplate(options: McpTemplateInstallOptions): McpManagedPresetStatus {
    const template = this.catalog.require(options.templateId)
    const serverConfig = buildServerConfigFromTemplate(template, options)
    const refs = validateServerConfig(serverConfig)

    const approval = assessInstallApproval(template, serverConfig, options.approved ?? false)
    if (approval.decision !== 'allow') {
      throw new ForgeMcpTemplatesError('APPROVAL_REQUIRED', approval.reason)
    }

    const existingPreset = this.presets.get(options.projectKey) ?? {
      version: 1 as const,
      projectKey: options.projectKey,
      servers: [],
    }
    const foreignRefs = this.collectForeignCredentialRefs(options.projectKey)
    assertCredentialRefsScopedToProject(options.projectKey, refs, existingPreset, foreignRefs)

    const nextServers = existingPreset.servers.filter(s => s.name !== serverConfig.name)
    nextServers.push(serverConfig)
    const nextPreset: McpProjectPreset = {
      ...existingPreset,
      servers: nextServers,
    }
    this.setProjectPreset(nextPreset, options.projectRoot)

    if (serverConfig.enabled) {
      this.registerOnManager(options.projectKey, serverConfig)
    } else {
      this.unregisterFromManager(options.projectKey, serverConfig.name)
    }
    return this.getServerStatus(options.projectKey, serverConfig.name)
  }

  /** Apply all enabled servers in a project preset onto `ctx.mcpManager`. */
  syncProject(projectKey: string): McpManagedPresetStatus[] {
    const preset = this.requirePreset(projectKey)
    const results: McpManagedPresetStatus[] = []
    for (const server of preset.servers) {
      if (server.enabled) {
        this.registerOnManager(projectKey, server)
      } else {
        this.unregisterFromManager(projectKey, server.name)
      }
      results.push(this.getServerStatus(projectKey, server.name))
    }
    return results
  }

  /** Enable or disable a managed server without deleting its preset configuration. */
  setEnabled(projectKey: string, serverName: string, enabled: boolean): McpManagedPresetStatus {
    const preset = this.requirePreset(projectKey)
    const server = this.requireServer(preset, serverName)
    server.enabled = enabled
    if (enabled) {
      this.registerOnManager(projectKey, server)
    } else {
      this.unregisterFromManager(projectKey, serverName)
    }
    return this.getServerStatus(projectKey, serverName)
  }

  /** Remove a server from a project preset and dispose its `ctx.mcpManager` registration. */
  removeServer(projectKey: string, serverName: string): void {
    const preset = this.requirePreset(projectKey)
    const nextServers = preset.servers.filter(s => s.name !== serverName)
    if (nextServers.length === preset.servers.length) {
      throw new ForgeMcpTemplatesError(
        'SERVER_NOT_FOUND',
        `Server "${serverName}" is not configured in project "${projectKey}"`,
      )
    }
    this.unregisterFromManager(projectKey, serverName)
    preset.servers = nextServers
  }

  /** Restart a managed server through `ctx.mcpManager.restart()` with redacted error reporting. */
  async restartServer(projectKey: string, serverName: string): Promise<void> {
    const manager = this.requireManager()
    const preset = this.requirePreset(projectKey)
    const server = this.requireServer(preset, serverName)
    const scoped = scopedServerName(projectKey, serverName)
    if (!this.active.has(scoped)) {
      if (!server.enabled) {
        throw new ForgeMcpTemplatesError(
          'CONNECTION_FAILED',
          `Cannot restart disabled server "${serverName}" in project "${projectKey}"`,
        )
      }
      this.registerOnManager(projectKey, server)
    }
    try {
      await manager.restart(scoped)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      throw new ForgeMcpTemplatesError(
        'CONNECTION_FAILED',
        `Failed to restart MCP server "${serverName}": ${redactMcpSecrets(msg, this.knownSecrets)}`,
        { cause: error },
      )
    }
  }

  /**
   * Run a non-destructive health check using `ctx.mcpManager.probe()` and report
   * redacted diagnostics alongside current manager lifecycle state.
   */
  async checkHealth(
    projectKey: string,
    serverName: string,
    options?: McpHealthCheckOptions,
  ): Promise<McpServerHealthReport> {
    const preset = this.requirePreset(projectKey)
    const server = this.requireServer(preset, serverName)
    const scoped = scopedServerName(projectKey, serverName)
    const manager = this.ctx.get('mcpManager')
    const registered = this.active.has(scoped)

    if (!manager) {
      return {
        projectKey,
        serverName,
        scopedName: scoped,
        enabled: server.enabled,
        registered,
        status: { state: 'unregistered' },
        ok: false,
        stage: 'manager',
        toolNames: [],
        truncated: false,
        error: 'ctx.mcpManager service is unavailable',
      }
    }

    const view = manager.list().find(item => item.name === scoped)
    const status: McpManagedServerStatus | { state: 'unregistered' } = view?.status ?? { state: 'unregistered' }

    if (!registered) {
      return {
        projectKey,
        serverName,
        scopedName: scoped,
        enabled: server.enabled,
        registered: false,
        status,
        ok: false,
        stage: 'manager',
        toolNames: [],
        truncated: false,
        error: server.enabled ? 'Server is not registered on ctx.mcpManager' : 'Server is disabled',
      }
    }

    try {
      const probe = await manager.probe(scoped, options)
      if (probe.ok) {
        return {
          projectKey,
          serverName,
          scopedName: scoped,
          enabled: server.enabled,
          registered: true,
          status,
          ok: true,
          ...(probe.serverInfo !== undefined ? { serverInfo: probe.serverInfo } : {}),
          toolNames: [...probe.toolNames],
          truncated: probe.truncated,
          durationMs: probe.durationMs,
          closeConfirmed: probe.closeConfirmed,
          ...(probe.cleanupError !== undefined
            ? { error: redactMcpSecrets(probe.cleanupError, this.knownSecrets) }
            : {}),
        }
      }
      return {
        projectKey,
        serverName,
        scopedName: scoped,
        enabled: server.enabled,
        registered: true,
        status,
        ok: false,
        stage: probe.stage,
        toolNames: [],
        truncated: false,
        durationMs: probe.durationMs,
        closeConfirmed: probe.closeConfirmed,
        error: redactMcpSecrets(probe.message, this.knownSecrets),
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      return {
        projectKey,
        serverName,
        scopedName: scoped,
        enabled: server.enabled,
        registered: true,
        status,
        ok: false,
        stage: 'connect',
        toolNames: [],
        truncated: false,
        error: redactMcpSecrets(msg, this.knownSecrets),
      }
    }
  }

  /** Inspect credential reference readiness for one server without exposing values. */
  async checkCredentials(projectKey: string, serverName: string): Promise<McpCredentialBindingStatus[]> {
    const preset = this.requirePreset(projectKey)
    const server = this.requireServer(preset, serverName)
    const refs = collectServerCredentialRefs(server)
    return describeCredentialBindings(this.ctx, refs)
  }

  /**
   * Resolve and track a server's credential values strictly in-memory for redaction
   * verification and preflight checks. Never returns secrets outside the returned map.
   */
  async verifyAndTrackSecrets(projectKey: string, serverName: string): Promise<Map<string, string>> {
    const preset = this.requirePreset(projectKey)
    const server = this.requireServer(preset, serverName)
    const refs = collectServerCredentialRefs(server)
    const resolved = await resolveCredentialReferences(this.ctx, refs)
    for (const secret of resolved.values()) {
      this.knownSecrets.add(secret)
    }
    return resolved
  }

  /** Redact both known tracked credentials and standard secret patterns from text. */
  redact(text: string): string {
    return redactMcpSecrets(text, this.knownSecrets)
  }

  /** List managed server statuses across one project (or all projects if omitted). */
  listServers(projectKey?: string): McpManagedPresetStatus[] {
    const keys = projectKey !== undefined ? [projectKey] : [...this.presets.keys()]
    const out: McpManagedPresetStatus[] = []
    for (const key of keys) {
      const preset = this.presets.get(key)
      if (!preset) continue
      for (const server of preset.servers) {
        out.push(this.getServerStatus(key, server.name))
      }
    }
    return out
  }

  /** Dispose all active `ctx.mcpManager` registrations owned by this service. */
  disposeAll(): void {
    this.disposed = true
    for (const entry of [...this.active.values()]) {
      try {
        entry.dispose()
      } catch {
        // Best-effort cleanup so remaining servers still dispose cleanly.
      }
    }
    this.active.clear()
    this.knownSecrets.clear()
  }

  private getServerStatus(projectKey: string, serverName: string): McpManagedPresetStatus {
    const preset = this.requirePreset(projectKey)
    const server = this.requireServer(preset, serverName)
    const scoped = scopedServerName(projectKey, serverName)
    const manager = this.ctx.get('mcpManager')
    const view = manager?.list().find(item => item.name === scoped)
    return {
      projectKey,
      serverName,
      scopedName: scoped,
      ...(server.templateId !== undefined ? { templateId: server.templateId } : {}),
      transport: server.transport,
      enabled: server.enabled,
      registered: this.active.has(scoped),
      permissionLevel: server.permissionLevel,
      status: view?.status ?? { state: 'unregistered' },
      registration: toManagerRegistration(server),
    }
  }

  private registerOnManager(projectKey: string, server: McpProjectServerConfig): void {
    if (this.disposed) {
      throw new ForgeMcpTemplatesError('MANAGER_UNAVAILABLE', 'ForgeMcpTemplatesService is disposed')
    }
    const manager = this.requireManager()
    const scoped = scopedServerName(projectKey, server.name)

    // Replace any prior registration owned by this service cleanly.
    this.unregisterFromManager(projectKey, server.name)

    const registration = toManagerRegistration(server)
    try {
      const dispose = manager.register(scoped, registration)
      this.active.set(scoped, {
        projectKey,
        serverName: server.name,
        scopedName: scoped,
        config: structuredClone(server),
        dispose,
      })
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      throw new ForgeMcpTemplatesError(
        'CONNECTION_FAILED',
        `Failed to register MCP server "${server.name}" on ctx.mcpManager: ${redactMcpSecrets(msg, this.knownSecrets)}`,
        { cause: error },
      )
    }
  }

  private unregisterFromManager(projectKey: string, serverName: string): void {
    const scoped = scopedServerName(projectKey, serverName)
    const existing = this.active.get(scoped)
    if (!existing) return
    this.active.delete(scoped)
    existing.dispose()
  }

  private collectForeignCredentialRefs(projectKey: string): Set<string> {
    const foreign = new Set<string>()
    for (const [key, preset] of this.presets) {
      if (key === projectKey) continue
      for (const ref of preset.allowedCredentialRefs ?? []) foreign.add(ref)
      for (const server of preset.servers) {
        for (const ref of collectServerCredentialRefs(server)) foreign.add(ref)
      }
    }
    return foreign
  }

  private projectKeyForRoot(cwd: string): string | undefined {
    const normalizedCwd = normalize(cwd)
    for (const [key, root] of this.projectRoots) {
      if (normalizedCwd === root || normalizedCwd.startsWith(`${root}/`) || normalizedCwd.startsWith(`${root}\\`)) {
        return key
      }
    }
    return undefined
  }

  private requireManager(): NonNullable<Context['mcpManager']> {
    const manager = this.ctx.get('mcpManager')
    if (!manager) {
      throw new ForgeMcpTemplatesError(
        'MANAGER_UNAVAILABLE',
        'ctx.mcpManager is not mounted; mount @deepseek-ai/dsh-mcp-manager before activating servers',
      )
    }
    return manager
  }

  private requirePreset(projectKey: string): McpProjectPreset {
    const preset = this.presets.get(projectKey)
    if (!preset) {
      throw new ForgeMcpTemplatesError(
        'INVALID_PRESET',
        `No MCP preset registered for project "${projectKey}"`,
      )
    }
    return preset
  }

  private requireServer(preset: McpProjectPreset, serverName: string): McpProjectServerConfig {
    const server = preset.servers.find(s => s.name === serverName)
    if (!server) {
      throw new ForgeMcpTemplatesError(
        'SERVER_NOT_FOUND',
        `Server "${serverName}" is not configured in project "${preset.projectKey}"`,
      )
    }
    return server
  }
}

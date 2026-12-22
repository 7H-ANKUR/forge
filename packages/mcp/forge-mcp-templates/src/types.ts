/**
 * Shared types for FORGE MCP Templates and Management.
 * Layered over `@deepseek-ai/dsh-mcp-manager` without adding a second MCP runtime.
 * @module @deepseek-ai/dsh-forge-mcp-templates
 */

import type { McpProbeOptions } from '@deepseek-ai/dsh-mcp-client'
import type { McpManagedServerStatus, McpServerRegistration } from '@deepseek-ai/dsh-mcp-manager'

/** Transport kinds supported by `ctx.mcpManager`. */
export type McpTransportKind = 'stdio' | 'streamable-http'

/** Permission tier assigned to a managed MCP server preset entry. */
export type McpPermissionLevel = 'read-only' | 'workspace-write' | 'privileged'

/** High-level template category used for discovery and filtering. */
export type McpTemplateCategory =
  | 'filesystem'
  | 'source-control'
  | 'database'
  | 'web'
  | 'browser'
  | 'custom'

/** Definition of one configurable parameter required or accepted by a template. */
export interface McpTemplateParameter {
  /** Parameter identifier referenced as `{{name}}` in template args, cwd, env, url, or headers. */
  readonly name: string
  /** Human-readable label. */
  readonly label: string
  /** Concise description of expected value. */
  readonly description: string
  /** Whether installation fails if this parameter is omitted and has no default. */
  readonly required: boolean
  /** Default non-secret value used when omitted. */
  readonly defaultValue?: string | undefined
  /** Whether this parameter represents a credential reference (never a plaintext secret). */
  readonly secretRef?: boolean | undefined
  /** Validation hint for non-secret values. */
  readonly pattern?: string | undefined
}

/** Curated reusable definition for installing an MCP server through `ctx.mcpManager`. */
export interface McpServerTemplate {
  /** Stable lowercase template identifier (e.g., `github`, `filesystem`). */
  readonly id: string
  /** Display name. */
  readonly displayName: string
  /** Short summary of capabilities. */
  readonly description: string
  /** Discovery category. */
  readonly category: McpTemplateCategory
  /** Search tags. */
  readonly tags: readonly string[]
  /** Transport mechanism. */
  readonly transport: McpTransportKind
  /** Default executable for `stdio` transport (may include `{{param}}` placeholders). */
  readonly command?: string | undefined
  /** Default arguments for `stdio` transport (may include `{{param}}` placeholders). */
  readonly args?: readonly string[] | undefined
  /** Default working directory for `stdio` transport. */
  readonly cwd?: string | undefined
  /** Default endpoint URL for `streamable-http` transport. */
  readonly url?: string | undefined
  /** Default environment variables (values may contain `${credential:REF}` or `{{param}}`). */
  readonly env?: Readonly<Record<string, string>> | undefined
  /** Default HTTP headers (values may contain `${credential:REF}` or `{{param}}`). */
  readonly headers?: Readonly<Record<string, string>> | undefined
  /** Default credential reference keys expected by the template (names only, never values). */
  readonly requiredCredentials: readonly string[]
  /** Configurable parameters substituted at install time. */
  readonly parameters: readonly McpTemplateParameter[]
  /** Default permission level enforced by `tools/pre-execute`. */
  readonly permissionLevel: McpPermissionLevel
  /** Tool loading mode forwarded to `ctx.mcpManager`. */
  readonly toolLoading: 'eager' | 'on-demand'
  /** Default startup timeout in milliseconds. */
  readonly startupTimeoutMs?: number | undefined
  /** Default tool-call timeout in milliseconds. */
  readonly toolCallTimeoutMs?: number | undefined
  /** All MCP server outputs are always treated as untrusted external data. */
  readonly trustedOutput: false
}

/** One persisted MCP server configuration inside a per-project preset. */
export interface McpProjectServerConfig {
  /** Logical server name unique within the project (`[a-z0-9][a-z0-9_-]*`). */
  name: string
  /** Originating template id, if installed from a template. */
  templateId?: string | undefined
  /** Transport kind. */
  transport: McpTransportKind
  /** `stdio`: executable name or path. */
  command?: string | undefined
  /** `stdio`: argument vector passed without shell interpolation. */
  args?: string[] | undefined
  /** `stdio`: child process environment (`${credential:REF}` placeholders only for secrets). */
  env?: Record<string, string> | undefined
  /** `stdio`: working directory (no `..` path traversal). */
  cwd?: string | undefined
  /** `streamable-http`: endpoint URL (`http:` or `https:`, no embedded userinfo). */
  url?: string | undefined
  /** `streamable-http`: request headers (`${credential:REF}` placeholders only for secrets). */
  headers?: Record<string, string> | undefined
  /** Whether the server should be registered on `ctx.mcpManager`. */
  enabled: boolean
  /** Permission tier enforced on tool calls. */
  permissionLevel: McpPermissionLevel
  /** Optional allowlist of raw MCP tool names. */
  allowedTools?: string[] | undefined
  /** Optional denylist of raw MCP tool names (takes precedence over allowlist). */
  deniedTools?: string[] | undefined
  /** Tool loading mode forwarded to `ctx.mcpManager`. */
  toolLoading: 'eager' | 'on-demand'
  /** Startup timeout in milliseconds. */
  startupTimeoutMs?: number | undefined
  /** Per-tool-call timeout override in milliseconds. */
  toolCallTimeoutMs?: number | undefined
  /** Cleanup timeout override in milliseconds. */
  closeTimeoutMs?: number | undefined
  /** Explicit credential reference names authorized for this server. */
  credentialRefs?: string[] | undefined
}

/** Per-project MCP preset persisted at `<projectRoot>/.forge/mcp.json`. */
export interface McpProjectPreset {
  /** Schema version for forward migration safety. */
  version: 1
  /** Stable identifier for the project (used to scope namespaces and credentials). */
  projectKey: string
  /** Optional credential reference prefix authorized for this project (e.g., `FORGE_PROJ_A_`). */
  credentialPrefix?: string | undefined
  /** Explicit credential references allowed for this project outside the prefix. */
  allowedCredentialRefs?: string[] | undefined
  /** Configured servers owned by this project. */
  servers: McpProjectServerConfig[]
}

/** Options for installing a template into a project preset and `ctx.mcpManager`. */
export interface McpTemplateInstallOptions {
  /** Project identifier (must match preset scope). */
  projectKey: string
  /** Template identifier in the catalog. */
  templateId: string
  /** Logical server name within the project (defaults to `templateId`). */
  serverName?: string | undefined
  /** Non-secret parameter values matching the template's `parameters`. */
  parameters?: Readonly<Record<string, string>> | undefined
  /** Explicit mapping of template credential ref name -> project-scoped credential ref name. */
  credentialBindings?: Readonly<Record<string, string>> | undefined
  /** Override permission level (defaults to template's level). */
  permissionLevel?: McpPermissionLevel | undefined
  /** Optional allowlist of raw MCP tool names. */
  allowedTools?: readonly string[] | undefined
  /** Optional denylist of raw MCP tool names. */
  deniedTools?: readonly string[] | undefined
  /** Override tool loading mode. */
  toolLoading?: 'eager' | 'on-demand' | undefined
  /** Whether to enable and register on `ctx.mcpManager` immediately (default `true`). */
  enabled?: boolean | undefined
  /** Caller confirmation for privileged or local-executable (`stdio`) installs. */
  approved?: boolean | undefined
  /** Optional project root directory for validating relative `cwd` and persisting presets. */
  projectRoot?: string | undefined
}

/** Approval assessment result returned before privileged operations. */
export interface McpApprovalAssessment {
  decision: 'allow' | 'ask' | 'deny'
  reason: string
  displayReason: { readonly en: string }
}

/** Redacted runtime health report for a managed server. */
export interface McpServerHealthReport {
  projectKey: string
  serverName: string
  scopedName: string
  enabled: boolean
  registered: boolean
  status: McpManagedServerStatus | { state: 'unregistered' }
  ok: boolean
  stage?: 'connect' | 'list' | 'manager' | undefined
  serverInfo?: { name: string; version: string } | undefined
  toolNames: string[]
  truncated: boolean
  durationMs?: number | undefined
  closeConfirmed?: boolean | undefined
  /** Redacted diagnostic message when unhealthy or unclosed. */
  error?: string | undefined
}

/** Summary view of one managed server inside a project preset. */
export interface McpManagedPresetStatus {
  projectKey: string
  serverName: string
  scopedName: string
  templateId?: string | undefined
  transport: McpTransportKind
  enabled: boolean
  registered: boolean
  permissionLevel: McpPermissionLevel
  status: McpManagedServerStatus | { state: 'unregistered' }
  registration?: McpServerRegistration | undefined
}

/** Options forwarded to `checkHealth()`. */
export type McpHealthCheckOptions = McpProbeOptions

/** Credential readiness status for one reference (never contains the secret value). */
export interface McpCredentialBindingStatus {
  ref: string
  configured: boolean
  source?: string | undefined
}

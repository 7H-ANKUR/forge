/**
 * Strict configuration validation for MCP server configs and per-project presets.
 * Rejects plaintext secrets, unsafe URLs, `cwd` path traversal, and invalid timeouts.
 * @module @deepseek-ai/dsh-forge-mcp-templates
 */

import { isAbsolute, normalize } from 'node:path'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import { ForgeMcpTemplatesError } from './error.ts'
import {
  collectServerCredentialRefs,
  detectPlaintextSecret,
  extractCredentialRefs,
  isSensitiveKeyName,
} from './security.ts'
import type { McpPermissionLevel, McpProjectPreset, McpProjectServerConfig } from './types.ts'

const SERVER_NAME_RE = /^[a-z0-9][a-z0-9_-]*$/
const PROJECT_KEY_RE = /^[a-z0-9][a-z0-9_-]*$/
const PERMISSION_LEVELS = new Set<McpPermissionLevel>(['read-only', 'workspace-write', 'privileged'])
const PURE_CREDENTIAL_TEMPLATE_RE = /^(?:Bearer\s+|Basic\s+)?\$\{credential:[A-Za-z_][A-Za-z0-9_]*\}$/

function validateTimeout(field: string, serverName: string, value: number | undefined): void {
  if (value === undefined) return
  if (!Number.isInteger(value) || value < 1 || value > MAX_TIMER_DELAY_MS) {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Server "${serverName}": "${field}" must be an integer between 1 and ${MAX_TIMER_DELAY_MS}`,
    )
  }
}

function validateSafeKeyValues(
  serverName: string,
  section: 'env' | 'headers',
  map: Readonly<Record<string, string>> | undefined,
): void {
  if (!map) return
  for (const [key, value] of Object.entries(map)) {
    if (!key.trim()) {
      throw new ForgeMcpTemplatesError('INVALID_PRESET', `Server "${serverName}": ${section} contains an empty key`)
    }
    // Validate `${credential:...}` syntax first.
    extractCredentialRefs(value)

    const detected = detectPlaintextSecret(value)
    if (detected !== undefined) {
      throw new ForgeMcpTemplatesError(
        'SECRET_DETECTED',
        `Server "${serverName}": ${section}.${key} contains a probable plaintext secret (${detected}) — use \${credential:REF}`,
      )
    }

    if (isSensitiveKeyName(key) && value.trim().length > 0 && !PURE_CREDENTIAL_TEMPLATE_RE.test(value.trim())) {
      throw new ForgeMcpTemplatesError(
        'SECRET_DETECTED',
        `Server "${serverName}": sensitive ${section}.${key} must use a \${credential:REF} placeholder instead of a literal value`,
      )
    }
  }
}

function validateCwd(serverName: string, cwd: string | undefined): void {
  if (!cwd) return
  if (cwd.includes('\0')) {
    throw new ForgeMcpTemplatesError('INVALID_PRESET', `Server "${serverName}": cwd must not contain NUL bytes`)
  }
  const normalized = normalize(cwd).replace(/\\/g, '/')
  if (!isAbsolute(cwd) && (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../'))) {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Server "${serverName}": relative cwd "${cwd}" must not traverse outside the project root`,
    )
  }
  if (normalized.split('/').includes('..')) {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Server "${serverName}": cwd "${cwd}" must not contain parent traversal segments ("..")`,
    )
  }
}

function validateHttpUrl(serverName: string, rawUrl: string | undefined): void {
  if (!rawUrl || !rawUrl.trim()) {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Server "${serverName}": streamable-http transport requires a non-empty url`,
    )
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Server "${serverName}": invalid endpoint URL "${rawUrl}"`,
    )
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Server "${serverName}": endpoint URL protocol must be http: or https:, got "${parsed.protocol}"`,
    )
  }
  if (parsed.username || parsed.password) {
    throw new ForgeMcpTemplatesError(
      'SECRET_DETECTED',
      `Server "${serverName}": endpoint URL must not embed credentials — use headers with \${credential:REF}`,
    )
  }
}

/** Validate a single project server configuration and return all referenced credential names. */
export function validateServerConfig(config: McpProjectServerConfig): string[] {
  if (!SERVER_NAME_RE.test(config.name)) {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Invalid server name "${config.name}" — must match ${String(SERVER_NAME_RE)}`,
    )
  }
  if (!PERMISSION_LEVELS.has(config.permissionLevel)) {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Server "${config.name}": invalid permissionLevel "${config.permissionLevel}"`,
    )
  }
  const runtimeToolLoading: string = config.toolLoading
  if (runtimeToolLoading !== 'eager' && runtimeToolLoading !== 'on-demand') {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Server "${config.name}": toolLoading must be "eager" or "on-demand"`,
    )
  }

  const runtimeTransport: string = config.transport
  if (runtimeTransport === 'stdio') {
    if (!config.command || !config.command.trim()) {
      throw new ForgeMcpTemplatesError(
        'INVALID_PRESET',
        `Server "${config.name}": stdio transport requires a non-empty command`,
      )
    }
    if (config.url && config.url.trim().length > 0) {
      throw new ForgeMcpTemplatesError(
        'INVALID_PRESET',
        `Server "${config.name}": stdio transport must not set url`,
      )
    }
    for (const arg of config.args ?? []) {
      const detected = detectPlaintextSecret(arg)
      if (detected !== undefined) {
        throw new ForgeMcpTemplatesError(
          'SECRET_DETECTED',
          `Server "${config.name}": args contain a probable plaintext secret (${detected}) — use env with \${credential:REF}`,
        )
      }
    }
    validateCwd(config.name, config.cwd)
  } else if (runtimeTransport === 'streamable-http') {
    validateHttpUrl(config.name, config.url)
    if (config.command && config.command.trim().length > 0) {
      throw new ForgeMcpTemplatesError(
        'INVALID_PRESET',
        `Server "${config.name}": streamable-http transport must not set command`,
      )
    }
  } else {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Server "${config.name}": unsupported transport "${runtimeTransport}"`,
    )
  }

  validateSafeKeyValues(config.name, 'env', config.env)
  validateSafeKeyValues(config.name, 'headers', config.headers)
  validateTimeout('startupTimeoutMs', config.name, config.startupTimeoutMs)
  validateTimeout('toolCallTimeoutMs', config.name, config.toolCallTimeoutMs)
  validateTimeout('closeTimeoutMs', config.name, config.closeTimeoutMs)

  return collectServerCredentialRefs(config)
}

/** Validate a full per-project MCP preset (schema version, unique names, and server entries). */
export function validateProjectPreset(preset: McpProjectPreset): void {
  const runtimeVersion: number = preset.version
  if (runtimeVersion !== 1) {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Unsupported MCP project preset version "${String(runtimeVersion)}" — expected 1`,
    )
  }
  if (!PROJECT_KEY_RE.test(preset.projectKey)) {
    throw new ForgeMcpTemplatesError(
      'INVALID_PRESET',
      `Invalid projectKey "${preset.projectKey}" — must match ${String(PROJECT_KEY_RE)}`,
    )
  }
  const seen = new Set<string>()
  for (const server of preset.servers) {
    if (seen.has(server.name)) {
      throw new ForgeMcpTemplatesError(
        'INVALID_PRESET',
        `Project "${preset.projectKey}" defines duplicate server name "${server.name}"`,
      )
    }
    seen.add(server.name)
    validateServerConfig(server)
  }
}

/** Build the deterministic `ctx.mcpManager` namespace key for one project server. */
export function scopedServerName(projectKey: string, serverName: string): string {
  return `${projectKey}__${serverName}`
}

/** Substitute `{{param}}` placeholders in a template string. */
export function interpolateTemplateString(
  template: string,
  params: Readonly<Record<string, string>>,
  serverName: string,
): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_full, key: string) => {
    const val = params[key]
    if (val === undefined || val.length === 0) {
      throw new ForgeMcpTemplatesError(
        'INVALID_TEMPLATE',
        `Server "${serverName}": missing required template parameter "${key}"`,
      )
    }
    return val
  })
}

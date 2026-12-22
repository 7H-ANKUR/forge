/**
 * Consistent error mapping and secret redaction for all FORGE Remote controllers.
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import { redactMcpSecrets } from '@deepseek-ai/dsh-forge-mcp-templates'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { ZodError } from 'zod'

const NOT_FOUND_CODES = new Set([
  'MEMORY_NOT_FOUND',
  'TEMPLATE_NOT_FOUND',
  'SERVER_NOT_FOUND',
  'NOT_FOUND',
])

const PERMISSION_CODES = new Set([
  'PERMISSION_DENIED',
  'APPROVAL_REQUIRED',
  'PATH_OUTSIDE_WORKSPACE',
  'SYMLINK_ESCAPE',
  'CROSS_PROJECT_CREDENTIAL',
  'SECRET_DETECTED',
])

/** Build a `forge/unavailable` RemoteError when a Cordis singleton is not mounted. */
export function unavailableServiceError(service: string): RemoteError<'forge/unavailable'> {
  return new RemoteError(
    'forge/unavailable',
    `FORGE service "${service}" is not mounted in this runtime profile.`,
    { service },
  )
}

/** Map any subsystem error into a redacted, consistently typed {@link RemoteError}. */
export function mapForgeError(subsystem: string, error: unknown): RemoteError {
  const existing = remoteErrorOf(error)
  if (existing) return existing

  if (error instanceof ZodError) {
    return new RemoteError(
      'gateway/bad-request',
      `Invalid ${subsystem} request: ${error.issues.map(i => i.message).join('; ')}`,
      { issues: error.issues },
    )
  }

  const rawMessage = error instanceof Error ? error.message : String(error)
  const message = redactMcpSecrets(rawMessage)
  const code = typeof (error as { code?: unknown } | null)?.code === 'string'
    ? (error as { code: string }).code
    : 'UNKNOWN'

  if (code === 'ABORT_ERR' || code === 'CANCELLED') {
    return new RemoteError('gateway/cancelled', `${subsystem} operation was cancelled.`, {})
  }

  if (NOT_FOUND_CODES.has(code)) {
    return new RemoteError('forge/not-found', message, { resource: subsystem, id: code })
  }

  if (PERMISSION_CODES.has(code)) {
    return new RemoteError('forge/permission-denied', message, { resource: subsystem, reason: code })
  }

  return new RemoteError('forge/rejected', message, { subsystem, code })
}

/** Execute an async or sync controller action with uniform error normalization. */
export async function runForgeAction<T>(subsystem: string, fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    throw mapForgeError(subsystem, error)
  }
}

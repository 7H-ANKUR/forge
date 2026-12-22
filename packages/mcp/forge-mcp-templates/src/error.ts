/**
 * Typed error class for FORGE MCP Templates and Management.
 * @module @deepseek-ai/dsh-forge-mcp-templates
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable machine-routable error codes emitted by {@link ForgeMcpTemplatesError}. */
export type ForgeMcpTemplatesErrorCode =
  | 'INVALID_TEMPLATE'
  | 'TEMPLATE_NOT_FOUND'
  | 'INVALID_PRESET'
  | 'MISSING_CREDENTIAL'
  | 'SECRET_DETECTED'
  | 'CROSS_PROJECT_CREDENTIAL'
  | 'MANAGER_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'APPROVAL_REQUIRED'
  | 'SERVER_NOT_FOUND'
  | 'CONNECTION_FAILED'

/** Typed error for MCP template discovery, preset validation, credential scoping, and lifecycle operations. */
export class ForgeMcpTemplatesError extends HarnessError {
  declare readonly code: ForgeMcpTemplatesErrorCode

  constructor(code: ForgeMcpTemplatesErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

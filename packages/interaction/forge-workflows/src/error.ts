/**
 * Typed error class for FORGE Phase 7.3 Native Agent Workflows.
 * @module @deepseek-ai/dsh-forge-workflows
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

export type ForgeWorkflowErrorCode =
  | 'INVALID_INPUT'
  | 'APPROVAL_DENIED'
  | 'APPROVAL_REQUIRED'
  | 'CANCELLED'
  | 'STEP_LIMIT_EXCEEDED'
  | 'UNVERIFIED_COMPLETION'
  | 'CONTRADICTION_UNRESOLVED'
  | 'BROWSER_UNAVAILABLE'
  | 'BROWSER_BLOCKED_URL'
  | 'JOB_NOT_FOUND'
  | 'PERMISSION_DENIED'
  | 'STORE_CLOSED'

export class ForgeWorkflowError extends HarnessError {
  declare readonly code: ForgeWorkflowErrorCode

  constructor(code: ForgeWorkflowErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

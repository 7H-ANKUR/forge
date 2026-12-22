/**
 * Typed error class for FORGE usage metering and INR budget failures.
 * @module @deepseek-ai/dsh-forge-usage
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable machine-routable error codes emitted by {@link ForgeUsageError}. */
export type ForgeUsageErrorCode =
  | 'INVALID_PRICING'
  | 'INVALID_FX_RATE'
  | 'INVALID_BUDGET'
  | 'INVALID_USAGE_INPUT'
  | 'SECRET_DETECTED'
  | 'BUDGET_EXCEEDED'
  | 'STORE_CLOSED'
  | 'WRITE_FAILED'

/** Typed error for pricing, currency conversion, credential safety, and budget enforcement. */
export class ForgeUsageError extends HarnessError {
  declare readonly code: ForgeUsageErrorCode

  constructor(code: ForgeUsageErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

/**
 * Typed error class for FORGE capability-aware model routing failures.
 * @module @deepseek-ai/dsh-forge-model-router
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable error codes emitted by {@link ForgeModelRouterError}. */
export type ForgeModelRouterErrorCode =
  | 'NO_CAPABLE_MODEL'
  | 'CAPABILITY_MISMATCH'
  | 'PROVIDER_UNAVAILABLE'
  | 'INVALID_ROUTER_CONFIG'

/** Typed error for capability mismatch, unavailable providers, or exhausted fallback chains. */
export class ForgeModelRouterError extends HarnessError {
  declare readonly code: ForgeModelRouterErrorCode

  constructor(code: ForgeModelRouterErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

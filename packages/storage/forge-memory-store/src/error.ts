/**
 * Error class for FORGE memory storage failures.
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable machine-routable error codes emitted by {@link ForgeMemoryStoreError}. */
export type ForgeMemoryStoreErrorCode =
  | 'INVALID_PROJECT_ROOT'
  | 'FOREIGN_DATABASE'
  | 'CORRUPT_DATABASE'
  | 'SCHEMA_VERSION_UNSUPPORTED'
  | 'STORE_CLOSED'
  | 'WRITE_FAILED'
  | 'INVALID_MEMORY_INPUT'
  | 'UNVERIFIED_MEMORY_SOURCE'
  | 'SECRET_DETECTED'
  | 'CROSS_PROJECT_REFERENCE'
  | 'MEMORY_NOT_FOUND'

/** Typed error for isolated project SQLite storage operations. */
export class ForgeMemoryStoreError extends HarnessError {
  declare readonly code: ForgeMemoryStoreErrorCode

  constructor(code: ForgeMemoryStoreErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

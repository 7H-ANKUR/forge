/**
 * Error class for FORGE Code Graph engine operations.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable machine-routable error codes emitted by {@link ForgeCodeGraphError}. */
export type ForgeCodeGraphErrorCode =
  | 'GRAMMAR_MISSING'
  | 'PARSER_INIT_FAILED'
  | 'PARSE_FAILED'
  | 'PATH_OUTSIDE_WORKSPACE'
  | 'INDEXING_CANCELLED'
  | 'WORKER_FAILED'

/** Typed error for Tree-sitter parsing, indexing, querying, and boundary enforcement. */
export class ForgeCodeGraphError extends HarnessError {
  declare readonly code: ForgeCodeGraphErrorCode

  constructor(code: ForgeCodeGraphErrorCode, message: string, options?: ErrorOptions) {
    super(message, code, options)
  }
}

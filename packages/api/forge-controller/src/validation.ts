/**
 * Zod input validation and project-boundary enforcement for FORGE Remote controllers.
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, normalize, relative, resolve } from 'node:path'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { z } from 'zod'

/** Validate an incoming Remote request with Zod, throwing `gateway/bad-request` on failure. */
export function parseRequest<Schema extends z.ZodType>(schema: Schema, input: unknown, label: string): z.infer<Schema> {
  const result = schema.safeParse(input)
  if (!result.success) {
    throw new RemoteError(
      'gateway/bad-request',
      `Invalid ${label} request: ${result.error.issues.map(i => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`,
      { issues: result.error.issues },
    )
  }
  return result.data
}

/** Canonicalize a path for safe boundary comparison (falling back to normalized `resolve`). */
export function canonicalizeDirectoryPath(inputPath: string): string {
  const resolved = resolve(inputPath)
  try {
    return normalize(realpathSync(resolved))
  } catch {
    return normalize(resolved)
  }
}

function isWithinRoot(candidate: string, allowedRoot: string): boolean {
  const rel = relative(allowedRoot, candidate).replace(/\\/g, '/')
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Validate that `projectRoot` is an existing directory without NUL bytes and lies
 * inside `allowedProjectRoots` (when an allowlist is configured).
 */
export function resolveAuthorizedProjectRoot(
  projectRoot: string,
  allowedProjectRoots: readonly string[] = [],
  options: { mustExist?: boolean } = {},
): string {
  const trimmed = projectRoot.trim()
  if (!trimmed || trimmed.includes('\0')) {
    throw new RemoteError(
      'gateway/bad-request',
      'projectRoot must be a non-empty directory path without NUL bytes.',
      {},
    )
  }

  const mustExist = options.mustExist ?? true
  const resolved = resolve(trimmed)

  if (mustExist) {
    if (!existsSync(resolved)) {
      throw new RemoteError(
        'forge/not-found',
        `Project directory does not exist: ${trimmed}`,
        { resource: 'project', id: trimmed },
      )
    }
    const stat = statSync(resolved)
    if (!stat.isDirectory()) {
      throw new RemoteError(
        'gateway/bad-request',
        `Project path is not a directory: ${trimmed}`,
        {},
      )
    }
  }

  const canonical = canonicalizeDirectoryPath(resolved)
  if (allowedProjectRoots.length > 0) {
    const allowedCanonical = allowedProjectRoots.map(canonicalizeDirectoryPath)
    if (!allowedCanonical.some(root => isWithinRoot(canonical, root))) {
      throw new RemoteError(
        'forge/permission-denied',
        `Access to project directory "${trimmed}" is outside the authorized project roots.`,
        { resource: 'project', reason: 'OUTSIDE_ALLOWED_ROOTS' },
      )
    }
  }

  return canonical
}

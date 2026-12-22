/**
 * Fail-open `tools/post-execute` hook triggering targeted staleness validation
 * whenever a tool mutates files inside a workspace.
 * @module @deepseek-ai/dsh-forge-memory
 */

import { isAbsolute, relative } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { PostToolDecision } from '@deepseek-ai/dsh-tools'

export interface PostExecuteMemoryValidator {
  onFilesChanged(rootDir: string, relativePaths: readonly string[]): Promise<void>
  onWorkspaceMutated(rootDir: string): Promise<void>
}

const MUTATING_FILE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'delete_file',
  'str_replace_editor',
  'fs_write',
  'fs_patch',
  'create_file',
  'remove_file',
  'rename_file',
])

const SHELL_TOOLS = new Set(['bash', 'pwsh', 'shell'])
const PATH_KEYS = ['path', 'file_path', 'relativePath', 'target_file', 'Path', 'old_path', 'new_path']

function extractRelativePathsFromArgs(rawArgs: unknown, rootDir: string): string[] {
  if (typeof rawArgs !== 'object' || rawArgs === null) return []
  const args = rawArgs as Record<string, unknown>
  const found: string[] = []
  for (const key of PATH_KEYS) {
    const val = args[key]
    if (typeof val !== 'string' || !val.trim()) continue
    const trimmed = val.trim()
    const rel = isAbsolute(trimmed) ? relative(rootDir, trimmed) : trimmed
    const norm = rel.replace(/\\/g, '/')
    if (!norm || norm.startsWith('..')) continue
    if (!found.includes(norm)) found.push(norm)
  }
  return found
}

/**
 * Subscribe to `tools/post-execute` waterfall. Always returns `next()` untouched
 * and runs staleness reconciliation fail-open without altering tool results.
 */
export function registerMemoryPostExecute(
  ctx: Context,
  validator: PostExecuteMemoryValidator,
): () => void {
  return ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const decision = await next()
    if (result.isError || !exec.agent) return decision

    const cwd = exec.agent.session.header.cwd
      ?? ctx.get('workingDirectory')?.host(exec.agent.session)?.cwd
    if (!cwd) return decision

    try {
      if (MUTATING_FILE_TOOLS.has(exec.name)) {
        const relPaths = extractRelativePathsFromArgs(exec.arguments, cwd)
        if (relPaths.length > 0) {
          await validator.onFilesChanged(cwd, relPaths)
        } else {
          await validator.onWorkspaceMutated(cwd)
        }
      } else if (SHELL_TOOLS.has(exec.name)) {
        await validator.onWorkspaceMutated(cwd)
      }
    } catch {
      // Fail-open: never corrupt or fail a completed tool result because of memory reconciliation.
    }
    return decision
  })
}

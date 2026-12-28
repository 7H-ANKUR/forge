/**
 * Read-only Git status and unified diff helpers for the FORGE Diffs view.
 * Never executes mutating git commands and validates relative file paths strictly.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { execFile } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { GitChangedFileDto, GitChangeKind, GitFileDiffDto, GitWorkspaceChangesDto } from './types.ts'

export type { GitChangedFileDto, GitChangeKind, GitFileDiffDto, GitWorkspaceChangesDto } from './types.ts'

const execFileAsync = promisify(execFile)
const MAX_DIFF_BYTES = 200_000
const GIT_TIMEOUT_MS = 8_000

function assertInsideWorkspace(rootDir: string, relPath: string): string {
  if (!relPath || relPath.includes('\0') || isAbsolute(relPath)) {
    throw new Error(`Invalid relative file path: "${relPath}"`)
  }
  const absRoot = resolve(rootDir)
  const target = resolve(absRoot, relPath)
  const rel = relative(absRoot, target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Path escapes workspace root: "${relPath}"`)
  }
  return rel.replaceAll('\\', '/')
}

async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', [...args], {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout
}

function parseNumStat(output: string): Map<string, { added: number; deleted: number }> {
  const stats = new Map<string, { added: number; deleted: number }>()
  for (const line of output.split(/\r?\n/u)) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    if (parts.length < 3) continue
    const added = parts[0] === '-' ? 0 : Number.parseInt(parts[0] ?? '0', 10) || 0
    const deleted = parts[1] === '-' ? 0 : Number.parseInt(parts[1] ?? '0', 10) || 0
    const file = (parts[parts.length - 1] ?? '').trim().replaceAll('\\', '/')
    if (!file) continue
    const prev = stats.get(file)
    stats.set(file, { added: (prev?.added ?? 0) + added, deleted: (prev?.deleted ?? 0) + deleted })
  }
  return stats
}

/** Inspect real Git status & line stats inside `rootDir` (read-only). */
export async function listWorkspaceGitChanges(rootDir: string): Promise<GitWorkspaceChangesDto> {
  const absRoot = resolve(rootDir)
  if (!existsSync(absRoot)) {
    return { isGitRepo: false, branch: null, files: [], error: `Workspace does not exist: ${rootDir}` }
  }
  try {
    const inside = (await runGit(absRoot, ['rev-parse', '--is-inside-work-tree'])).trim()
    if (inside !== 'true') {
      return { isGitRepo: false, branch: null, files: [], error: null }
    }
  } catch {
    return { isGitRepo: false, branch: null, files: [], error: null }
  }

  let branch: string | null = null
  try {
    const raw = (await runGit(absRoot, ['branch', '--show-current'])).trim()
    branch = raw || null
  } catch {
    branch = null
  }

  try {
    const [porcelain, unstagedStatRaw, stagedStatRaw] = await Promise.all([
      runGit(absRoot, ['status', '--porcelain=v1', '-z']),
      runGit(absRoot, ['diff', '--numstat']).catch(() => ''),
      runGit(absRoot, ['diff', '--cached', '--numstat']).catch(() => ''),
    ])

    const unstagedStats = parseNumStat(unstagedStatRaw)
    const stagedStats = parseNumStat(stagedStatRaw)
    const tokens = porcelain.split('\0').filter(Boolean)
    const files: GitChangedFileDto[] = []

    for (let i = 0; i < tokens.length; i += 1) {
      const entry = tokens[i]
      if (!entry || entry.length < 4) continue
      const x = entry[0] ?? ' '
      const y = entry[1] ?? ' '
      const pathPart = entry.slice(3).replaceAll('\\', '/')

      let kind: GitChangeKind = 'modified'
      let oldPath: string | null = null
      let staged = false
      let unstaged = false

      if (x === '?' && y === '?') {
        kind = 'untracked'
        unstaged = true
      } else {
        staged = x !== ' ' && x !== '?'
        unstaged = y !== ' ' && y !== '?'
        if (x === 'R' || y === 'R') {
          kind = 'renamed'
          const next = tokens[i + 1]
          if (next) {
            oldPath = pathPart
            i += 1
          }
        } else if (x === 'A' || y === 'A') {
          kind = 'added'
        } else if (x === 'D' || y === 'D') {
          kind = 'deleted'
        } else {
          kind = 'modified'
        }
      }

      const relPath = kind === 'renamed' && oldPath !== null ? (tokens[i] ?? pathPart).replaceAll('\\', '/') : pathPart
      const st = stagedStats.get(relPath)
      const un = unstagedStats.get(relPath)
      files.push({
        relativePath: relPath,
        oldPath,
        kind,
        staged,
        unstaged,
        addedLines: (st?.added ?? 0) + (un?.added ?? 0),
        deletedLines: (st?.deleted ?? 0) + (un?.deleted ?? 0),
      })
    }

    return { isGitRepo: true, branch, files, error: null }
  } catch (err) {
    return {
      isGitRepo: true,
      branch,
      files: [],
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

/** Read a bounded unified diff (or new untracked file preview) for one workspace-relative path. */
export async function readWorkspaceGitDiff(
  rootDir: string,
  relativePath: string,
  staged = false,
): Promise<GitFileDiffDto> {
  let safePath: string
  try {
    safePath = assertInsideWorkspace(rootDir, relativePath)
  } catch (err) {
    return {
      relativePath,
      staged,
      diff: '',
      truncated: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }

  const absRoot = resolve(rootDir)
  try {
    const args = staged
      ? ['diff', '--cached', '--no-color', '--', safePath]
      : ['diff', '--no-color', '--', safePath]
    let diff = await runGit(absRoot, args)
    if (!diff.trim() && !staged) {
      // Check if it is an untracked text file and render a synthetic unified preview.
      const absFile = resolve(absRoot, safePath)
      if (existsSync(absFile)) {
        const st = statSync(absFile)
        if (st.isFile() && st.size <= MAX_DIFF_BYTES) {
          const content = readFileSync(absFile, 'utf8')
          if (!content.includes('\0')) {
            const lines = content.split(/\r?\n/u)
            diff = [
              `diff --git a/${safePath} b/${safePath}`,
              'new file mode 100644',
              '--- /dev/null',
              `+++ b/${safePath}`,
              `@@ -0,0 +1,${String(lines.length)} @@`,
              ...lines.map(l => `+${l}`),
            ].join('\n')
          }
        }
      }
    }
    const truncated = diff.length > MAX_DIFF_BYTES
    return {
      relativePath: safePath,
      staged,
      diff: truncated ? `${diff.slice(0, MAX_DIFF_BYTES)}\n... [diff truncated]` : diff,
      truncated,
      error: null,
    }
  } catch (err) {
    return {
      relativePath: safePath,
      staged,
      diff: '',
      truncated: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

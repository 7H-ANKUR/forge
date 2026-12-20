/**
 * Canonical per-project identity computation for isolated `memory.sqlite` stores.
 *
 * Ensures symlink aliases, Windows drive casing differences, separator styles,
 * and credentials inside git remote URLs cannot collide or fragment a repository's graph.
 *
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { ForgeMemoryStoreError } from './error.ts'
import type { ProjectIdentity } from './types.ts'

/**
 * Strip credentials from a Git remote URL and canonicalize common SSH/HTTPS forms.
 * Never returns embedded usernames or tokens.
 */
export function normalizeGitRemoteUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return null

  const scpLike = /^([^@\s]+@)?([A-Za-z0-9._-]+):(.+)$/u.exec(trimmed)
  if (scpLike && !trimmed.includes('://')) {
    const host = (scpLike[2] ?? '').toLowerCase()
    const repoPath = (scpLike[3] ?? '').replace(/^\/+/, '').replace(/\.git$/i, '')
    return repoPath ? `${host}/${repoPath}` : null
  }

  try {
    const parsed = new URL(trimmed)
    const host = parsed.host.toLowerCase()
    const path = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '')
    if (!host && path) return path
    return path ? `${host}/${path}` : host || null
  } catch {
    // Non-URL local remotes still strip userinfo patterns if present before normalization.
    return trimmed.replace(/([a-z]+:\/\/)[^/@\s]+@/gi, '$1').replace(/\.git$/i, '')
  }
}

/**
 * Resolve symlinks, normalize path separators to `/`, and lowercase Windows drive letters.
 */
export function canonicalizeRootPath(rootPath: string): string {
  if (!rootPath || !rootPath.trim()) {
    throw new ForgeMemoryStoreError('INVALID_PROJECT_ROOT', 'Project root path must be a non-empty string')
  }
  const abs = resolve(rootPath)
  let real = abs
  if (existsSync(abs)) {
    try {
      real = realpathSync.native(abs)
    } catch {
      real = realpathSync(abs)
    }
  }
  let normalized = real.replace(/\\/g, '/')
  const driveMatch = /^[A-Za-z]:/u.exec(normalized)
  if (driveMatch) {
    normalized = normalized.charAt(0).toLowerCase() + normalized.slice(1)
  }
  if (normalized.length > 1 && !/^[a-z]:\/$/u.test(normalized) && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1)
  }
  return normalized
}

function parseGitConfigOrigin(canonicalRoot: string): string | null {
  const gitConfigPath = join(canonicalRoot, '.git', 'config')
  if (!existsSync(gitConfigPath)) return null
  let raw = ''
  try {
    raw = readFileSync(gitConfigPath, 'utf8')
  } catch (_readErr: unknown) {
    // Missing or unreadable .git/config falls back cleanly to path-only identity.
    return null
  }
  let inOrigin = false
  for (const line of raw.split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (trimmed.startsWith('[')) {
      inOrigin = /^\[remote\s+"origin"\]$/i.test(trimmed)
      continue
    }
    if (inOrigin) {
      const match = /^url\s*=\s*(.+)$/i.exec(trimmed)
      if (match?.[1]) return match[1].trim()
    }
  }
  return null
}

/**
 * Read normalized `origin` remote URL for a project root, or null when uninitialized/absent.
 */
export function readGitRemoteUrl(canonicalRoot: string): string | null {
  const direct = parseGitConfigOrigin(canonicalRoot)
  if (direct) return normalizeGitRemoteUrl(direct)

  try {
    const out = execFileSync('git', ['config', '--get', 'remote.origin.url'], {
      cwd: canonicalRoot,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    return normalizeGitRemoteUrl(out)
  } catch {
    // Git absent or outside a repository: path-only identity remains deterministic.
    return null
  }
}

/**
 * Read current `HEAD` commit hash if available inside the repository.
 */
export function readGitHead(canonicalRoot: string): string | null {
  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: canonicalRoot,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim()
    return out || null
  } catch {
    // Unborn repo or non-git folder has no HEAD commit yet.
    return null
  }
}

/**
 * Derive a deterministic per-project SHA-256 identity and storage path.
 */
export function computeProjectIdentity(
  rootPath: string,
  options?: {
    remoteUrl?: string | null
    storageBaseDir?: string
  },
): ProjectIdentity {
  const canonicalRoot = canonicalizeRootPath(rootPath)
  const remoteUrl = options && 'remoteUrl' in options
    ? normalizeGitRemoteUrl(options.remoteUrl)
    : readGitRemoteUrl(canonicalRoot)

  const seed = `${canonicalRoot}\n${remoteUrl ?? ''}`
  const projectId = createHash('sha256').update(seed, 'utf8').digest('hex')
  const baseDir = options?.storageBaseDir ?? join(resolveDshHome(), 'forge-memory')
  const displayName = basename(canonicalRoot) || canonicalRoot
  const dbPath = join(baseDir, 'projects', projectId, 'memory.sqlite')

  return {
    projectId,
    canonicalRoot,
    remoteUrl,
    displayName,
    dbPath,
  }
}

/**
 * Memory lifecycle engine: content-hash staleness detection, Git diff validation,
 * rename evidence migration, deleted-source invalidation, project-open reconciliation,
 * and memory deduplication/cleanup.
 * @module @deepseek-ai/dsh-forge-memory
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ProjectMemoryRepository, ProjectMemoryStore } from '@deepseek-ai/dsh-forge-memory-store'

export interface GitChangeSnapshot {
  readonly available: boolean
  readonly headCommit: string | null
  readonly modifiedPaths: Set<string>
  readonly deletedPaths: Set<string>
  readonly renames: Array<{ oldPath: string; newPath: string }>
}

export interface ReconciliationOptions {
  /** Whether to invalidate (default) or mark stale when a backed source file is deleted. */
  deletedFilePolicy?: 'invalidate' | 'stale'
  /** Reference clock in ms (defaults to `Date.now()`). */
  nowMs?: number
  /** Optional explicit git base ref/commit for diffing against working tree. */
  baseRef?: string
}

export interface ReconciliationReport {
  checkedEntries: number
  markedStale: number
  markedFresh: number
  invalidatedDeleted: number
  renamesMigrated: number
  gitDiffAvailable: boolean
  headCommit: string | null
}

export interface CleanupOptions {
  /** Prune inactive (`invalidated`, `superseded`, `expired`) rows older than this many days (default 30; 0 keeps all). */
  maxInactiveAgeDays?: number
  /** Reference clock in ms (defaults to `Date.now()`). */
  nowMs?: number
}

export interface CleanupReport {
  duplicatesMerged: number
  entriesSuperseded: number
  inactivePruned: number
  evidencePreserved: number
}

const MS_PER_DAY = 86_400_000

function isWithinCanonicalRoot(canonicalRoot: string, candidateAbs: string): boolean {
  const normRoot = canonicalRoot.replace(/\\/g, '/')
  const normTarget = candidateAbs.replace(/\\/g, '/')
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget
  if (cmpTarget === cmpRoot) return true
  const prefix = cmpRoot.endsWith('/') ? cmpRoot : `${cmpRoot}/`
  return cmpTarget.startsWith(prefix)
}

function safeResolveRepoFile(canonicalRoot: string, relativePath: string): string | null {
  const clean = relativePath.trim().replace(/\\/g, '/')
  if (!clean || clean.includes('\0')) return null
  if (clean.split('/').some(seg => seg === '..')) return null
  const joined = resolve(canonicalRoot, clean)
  if (!isWithinCanonicalRoot(canonicalRoot, joined)) return null
  if (!existsSync(joined)) return null
  try {
    const real = realpathSync.native(joined)
    if (!isWithinCanonicalRoot(canonicalRoot, real)) return null
    return real
  } catch {
    return null
  }
}

/** Compute SHA-256 hex digest of a file inside the canonical project root, or null if absent/unsafe. */
export function computeSafeFileHash(canonicalRoot: string, relativePath: string): string | null {
  const safeAbs = safeResolveRepoFile(canonicalRoot, relativePath)
  if (!safeAbs) return null
  try {
    const buf = readFileSync(safeAbs)
    return createHash('sha256').update(buf).digest('hex')
  } catch {
    return null
  }
}

function runGit(rootDir: string, args: readonly string[]): string | null {
  try {
    return execFileSync('git', [...args], {
      cwd: rootDir,
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
  } catch {
    return null
  }
}

function parseNameStatusLines(output: string, snap: {
  modifiedPaths: Set<string>
  deletedPaths: Set<string>
  renames: Array<{ oldPath: string; newPath: string }>
}): void {
  for (const rawLine of output.split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split('\t')
    const status = parts[0] ?? ''
    if (status.startsWith('R') && parts.length >= 3) {
      const oldPath = (parts[1] ?? '').replace(/\\/g, '/')
      const newPath = (parts[2] ?? '').replace(/\\/g, '/')
      if (oldPath && newPath) {
        snap.renames.push({ oldPath, newPath })
      }
      continue
    }
    const filePath = (parts[1] ?? '').replace(/\\/g, '/')
    if (!filePath) continue
    if (status === 'D') {
      snap.deletedPaths.add(filePath)
    } else if (status === 'M' || status === 'A' || status === 'T' || status.startsWith('C')) {
      snap.modifiedPaths.add(filePath)
    }
  }
}

/** Collect working-tree, staged, and commit-range changes via `git diff -M`. Fails open if Git is absent. */
export function collectGitChangeSnapshot(rootDir: string, baseRef?: string): GitChangeSnapshot {
  const modifiedPaths = new Set<string>()
  const deletedPaths = new Set<string>()
  const renames: Array<{ oldPath: string; newPath: string }> = []

  const headOut = runGit(rootDir, ['rev-parse', 'HEAD'])
  if (headOut === null) {
    return {
      available: false,
      headCommit: null,
      modifiedPaths,
      deletedPaths,
      renames,
    }
  }

  const headCommit = headOut.trim() || null
  const workDiff = runGit(rootDir, ['diff', '--name-status', '-M', ...(baseRef ? [baseRef] : ['HEAD'])])
  if (workDiff !== null) {
    parseNameStatusLines(workDiff, { modifiedPaths, deletedPaths, renames })
  }
  const stagedDiff = runGit(rootDir, ['diff', '--cached', '--name-status', '-M'])
  if (stagedDiff !== null) {
    parseNameStatusLines(stagedDiff, { modifiedPaths, deletedPaths, renames })
  }

  return {
    available: true,
    headCommit,
    modifiedPaths,
    deletedPaths,
    renames,
  }
}

function findHashRenamedPath(
  store: ProjectMemoryStore,
  oldPath: string,
  expectedHash: string,
  canonicalRoot: string,
): string | null {
  const storedFiles = store.listFiles()
  const matches: string[] = []
  for (const file of storedFiles) {
    if (file.relativePath === oldPath) continue
    if (file.contentHash.toLowerCase() === expectedHash.toLowerCase()) {
      if (safeResolveRepoFile(canonicalRoot, file.relativePath) !== null) {
        matches.push(file.relativePath)
      }
    }
  }
  return matches.length === 1 ? (matches[0] ?? null) : null
}

/**
 * Reconcile active project memories against the filesystem and Git history:
 * - detects renames via `git diff -M` or unique content hash and migrates `source_ref`
 * - invalidates (or marks stale) entries whose backed source file was deleted
 * - marks entries stale on content-hash mismatch or Git modification
 * - marks previously stale entries fresh again when hashes match cleanly
 */
export async function reconcileProjectMemories(
  store: ProjectMemoryStore,
  repository: ProjectMemoryRepository,
  rootDir: string,
  options?: ReconciliationOptions,
): Promise<ReconciliationReport> {
  const nowMs = Math.trunc(options?.nowMs ?? Date.now())
  const deletedPolicy = options?.deletedFilePolicy ?? 'invalidate'
  const canonicalRoot = existsSync(rootDir) ? realpathSync.native(resolve(rootDir)) : resolve(rootDir)
  const gitSnap = collectGitChangeSnapshot(canonicalRoot, options?.baseRef)

  const renameMap = new Map<string, string>()
  for (const ren of gitSnap.renames) {
    renameMap.set(ren.oldPath, ren.newPath)
  }

  const active = repository.listMemories({ validityStatus: 'active', limit: 200 })
  let checkedEntries = 0
  let markedStale = 0
  let markedFresh = 0
  let invalidatedDeleted = 0
  let renamesMigrated = 0

  for (const entry of active) {
    checkedEntries += 1
    const fileEvidence = entry.evidence.filter(ev => ev.sourceType === 'file')
    if (fileEvidence.length === 0) continue

    let deletedPath: string | null = null
    let staleReason: string | null = null
    let verifiedAllFresh = true

    for (const ev of fileEvidence) {
      let currentRef = ev.sourceRef
      let currentAbs = safeResolveRepoFile(canonicalRoot, currentRef)

      // 1. Rename detection (Git -M first, then unique stored content-hash fallback)
      if (!currentAbs) {
        const gitRenamed = renameMap.get(currentRef)
        if (gitRenamed && safeResolveRepoFile(canonicalRoot, gitRenamed) !== null) {
          await store.enqueueWrite((db) => {
            db.prepare('UPDATE memory_evidence SET source_ref = ? WHERE project_id = ? AND id = ?;').run(
              gitRenamed,
              store.identity.projectId,
              ev.id,
            )
          })
          currentRef = gitRenamed
          currentAbs = safeResolveRepoFile(canonicalRoot, currentRef)
          renamesMigrated += 1
        } else if (ev.expectedContentHash) {
          const hashRenamed = findHashRenamedPath(store, currentRef, ev.expectedContentHash, canonicalRoot)
          if (hashRenamed) {
            await store.enqueueWrite((db) => {
              db.prepare('UPDATE memory_evidence SET source_ref = ? WHERE project_id = ? AND id = ?;').run(
                hashRenamed,
                store.identity.projectId,
                ev.id,
              )
            })
            currentRef = hashRenamed
            currentAbs = safeResolveRepoFile(canonicalRoot, currentRef)
            renamesMigrated += 1
          }
        }
      }

      // 2. Deleted-source detection
      if (!currentAbs || gitSnap.deletedPaths.has(currentRef)) {
        deletedPath = currentRef
        verifiedAllFresh = false
        break
      }

      // 3. Content-hash comparison
      if (ev.expectedContentHash) {
        const liveHash = computeSafeFileHash(canonicalRoot, currentRef)
        if (liveHash && !liveHash.toLowerCase().startsWith(ev.expectedContentHash.toLowerCase())) {
          staleReason = `content hash changed for ${currentRef}`
          verifiedAllFresh = false
        }
      } else if (gitSnap.available && gitSnap.modifiedPaths.has(currentRef)) {
        // 4. Git diff fallback when no expected content hash was stored
        staleReason = `git diff detected changes in ${currentRef}`
        verifiedAllFresh = false
      }
    }

    if (deletedPath !== null) {
      if (deletedPolicy === 'invalidate') {
        await repository.invalidateMemory(entry.id, `evidence file deleted: ${deletedPath}`, nowMs)
        invalidatedDeleted += 1
      } else {
        await repository.markStale(entry.id, `evidence file deleted: ${deletedPath}`, nowMs)
        markedStale += 1
      }
      continue
    }

    if (staleReason !== null) {
      if (entry.stalenessState !== 'stale' || entry.staleReason !== staleReason) {
        await repository.markStale(entry.id, staleReason, nowMs)
        markedStale += 1
      }
      continue
    }

    if (verifiedAllFresh && entry.stalenessState === 'stale') {
      await repository.markFresh(entry.id, nowMs)
      markedFresh += 1
    }
  }

  return {
    checkedEntries,
    markedStale,
    markedFresh,
    invalidatedDeleted,
    renamesMigrated,
    gitDiffAvailable: gitSnap.available,
    headCommit: gitSnap.headCommit,
  }
}

/**
 * Targeted post-tool staleness check for specific workspace-relative paths.
 */
export async function validateMemoriesForPaths(
  store: ProjectMemoryStore,
  repository: ProjectMemoryRepository,
  rootDir: string,
  relativePaths: readonly string[],
  nowMs: number = Date.now(),
): Promise<{ markedStale: number; invalidatedDeleted: number }> {
  const canonicalRoot = existsSync(rootDir) ? realpathSync.native(resolve(rootDir)) : resolve(rootDir)
  let markedStale = 0
  let invalidatedDeleted = 0
  const seenMemoryIds = new Set<string>()

  for (const rawPath of relativePaths) {
    const clean = rawPath.trim().replace(/\\/g, '/')
    if (!clean) continue
    const matching = repository.listMemories({
      validityStatus: 'active',
      sourceType: 'file',
      sourceRef: clean,
      limit: 50,
    })

    const liveHash = computeSafeFileHash(canonicalRoot, clean)
    for (const entry of matching) {
      if (seenMemoryIds.has(entry.id)) continue
      seenMemoryIds.add(entry.id)

      if (liveHash === null) {
        await repository.invalidateMemory(entry.id, `evidence file deleted: ${clean}`, nowMs)
        invalidatedDeleted += 1
        continue
      }

      const ev = entry.evidence.find(e => e.sourceType === 'file' && e.sourceRef === clean)
      const hashChanged = Boolean(
        ev?.expectedContentHash && !liveHash.toLowerCase().startsWith(ev.expectedContentHash.toLowerCase()),
      )
      const reason = hashChanged
        ? `content hash changed for ${clean}`
        : `file modified by tool: ${clean}`
      await repository.markStale(entry.id, reason, nowMs)
      markedStale += 1
    }
  }
  void store
  return { markedStale, invalidatedDeleted }
}

/**
 * Deduplicate active memories sharing the same canonical fingerprint (preserving all distinct evidence
 * on the highest-confidence/newest survivor) and prune aged inactive rows.
 */
export async function cleanupAndDeduplicateMemories(
  store: ProjectMemoryStore,
  repository: ProjectMemoryRepository,
  options?: CleanupOptions,
): Promise<CleanupReport> {
  const nowMs = Math.trunc(options?.nowMs ?? Date.now())
  const maxInactiveAgeDays = options?.maxInactiveAgeDays ?? 30

  let duplicatesMerged = 0
  let entriesSuperseded = 0
  let evidencePreserved = 0

  const active = repository.listMemories({ validityStatus: 'active', limit: 200 })
  const byFingerprint = new Map<string, typeof active>()
  for (const entry of active) {
    const list = byFingerprint.get(entry.fingerprint) ?? []
    list.push(entry)
    byFingerprint.set(entry.fingerprint, list)
  }

  for (const group of byFingerprint.values()) {
    if (group.length <= 1) continue
    group.sort((a, b) => {
      if (b.confidence !== a.confidence) return b.confidence - a.confidence
      return b.updatedAt - a.updatedAt
    })
    const survivor = group[0]
    if (!survivor) continue

    const existingEvSigs = new Set(survivor.evidence.map(e => `${e.sourceType}\0${e.sourceRef}\0${e.excerpt ?? ''}`))
    for (let i = 1; i < group.length; i += 1) {
      const dup = group[i]
      if (!dup) continue
      duplicatesMerged += 1
      for (const ev of dup.evidence) {
        const sig = `${ev.sourceType}\0${ev.sourceRef}\0${ev.excerpt ?? ''}`
        if (existingEvSigs.has(sig)) continue
        await repository.addEvidence(survivor.id, {
          sourceType: ev.sourceType,
          sourceRef: ev.sourceRef,
          excerpt: ev.excerpt,
          lineStart: ev.lineStart,
          lineEnd: ev.lineEnd,
          expectedContentHash: ev.expectedContentHash,
          expectedCommit: ev.expectedCommit,
          observedAt: ev.observedAt,
          metadata: ev.metadata,
        })
        existingEvSigs.add(sig)
        evidencePreserved += 1
      }
      await store.enqueueWrite((db) => {
        db.prepare(
          "UPDATE memory_entries SET validity_status = 'superseded', superseded_by_id = ?, updated_at = ? WHERE project_id = ? AND id = ?;",
        ).run(survivor.id, nowMs, store.identity.projectId, dup.id)
      })
      entriesSuperseded += 1
    }
  }

  let inactivePruned = 0
  if (maxInactiveAgeDays > 0) {
    const cutoff = nowMs - maxInactiveAgeDays * MS_PER_DAY
    inactivePruned = await store.enqueueWrite((db) => {
      const res = db
        .prepare(
          `DELETE FROM memory_entries
           WHERE project_id = ?
             AND validity_status IN ('invalidated', 'superseded', 'expired')
             AND updated_at < ?;`,
        )
        .run(store.identity.projectId, cutoff)
      return Number(res.changes)
    })
  }

  return {
    duplicatesMerged,
    entriesSuperseded,
    inactivePruned,
    evidencePreserved,
  }
}

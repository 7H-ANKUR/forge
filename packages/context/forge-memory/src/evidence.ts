/**
 * Real filesystem & Git evidence verification and staleness detection for FORGE Memory.
 * Prevents users or agents from manufacturing verified evidence without real backing state.
 * @module @deepseek-ai/dsh-forge-memory
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import type {
  MemoryDetailRecord,
  MemoryEvidenceInput,
  MemoryValidityStatus,
  ProjectMemoryStore,
} from '@deepseek-ai/dsh-forge-memory-store'
import { redactMemorySecrets } from './secrets.ts'
import type { RememberEvidenceInputDto, StaleRecheckResultDto } from './types.ts'

const MAX_EVIDENCE_EXCERPT_CHARS = 320
const MAX_HASH_FILE_BYTES = 2 * 1024 * 1024

function normalizePosix(p: string): string {
  return p.replace(/\\/g, '/')
}

function isContainedWithinRoot(canonicalRoot: string, candidateReal: string): boolean {
  const normRoot = normalizePosix(canonicalRoot)
  const normTarget = normalizePosix(candidateReal)
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget
  if (cmpTarget === cmpRoot) return true
  const prefix = cmpRoot.endsWith('/') ? cmpRoot : `${cmpRoot}/`
  return cmpTarget.startsWith(prefix)
}

function sha256Buffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

function safeResolveRepoFile(canonicalRoot: string, rawRef: string): { absPath: string; relPath: string } | null {
  const trimmed = rawRef.trim()
  if (!trimmed) return null
  const candidate = isAbsolute(trimmed) ? resolve(trimmed) : resolve(canonicalRoot, trimmed)
  if (!existsSync(candidate)) return null
  let realCandidate = candidate
  try {
    realCandidate = realpathSync.native(candidate)
  } catch (_realErr: unknown) {
    // Unresolvable path or broken symlink cannot verify as workspace evidence.
    return null
  }
  if (!isContainedWithinRoot(canonicalRoot, realCandidate)) {
    return null
  }
  const rel = normalizePosix(relative(canonicalRoot, realCandidate))
  if (!rel || rel.startsWith('..')) return null
  return { absPath: realCandidate, relPath: rel }
}

function verifyGitCommitExists(canonicalRoot: string, commitRef: string): string | null {
  const clean = commitRef.trim()
  if (!/^[0-9a-f]{7,40}$/i.test(clean)) return null
  try {
    const out = execFileSync('git', ['rev-parse', '--verify', `${clean}^{commit}`], {
      cwd: canonicalRoot,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim()
    return /^[0-9a-f]{40}$/i.test(out) ? out : null
  } catch (_gitErr: unknown) {
    // Commit not found in local git history; cannot be marked verified.
    return null
  }
}

function readBoundedExcerpt(
  absPath: string,
  lineStart?: number | null,
  lineEnd?: number | null,
): { hash: string; excerpt: string | null } | null {
  let buf: Buffer
  try {
    buf = readFileSync(absPath)
  } catch (_readErr: unknown) {
    // Unreadable file cannot produce verified evidence.
    return null
  }
  if (buf.length > MAX_HASH_FILE_BYTES) {
    return { hash: sha256Buffer(buf), excerpt: null }
  }
  const hash = sha256Buffer(buf)
  if (typeof lineStart === 'number' && lineStart >= 1) {
    const lines = buf.toString('utf8').split(/\r?\n/u)
    const startIdx = Math.max(0, Math.trunc(lineStart) - 1)
    const endIdx = typeof lineEnd === 'number' && lineEnd >= lineStart
      ? Math.min(lines.length, Math.trunc(lineEnd))
      : Math.min(lines.length, startIdx + 6)
    const snippet = lines.slice(startIdx, endIdx).join('\n').trim()
    const clean = redactMemorySecrets(snippet)
    return {
      hash,
      excerpt: clean.length > MAX_EVIDENCE_EXCERPT_CHARS
        ? `${clean.slice(0, MAX_EVIDENCE_EXCERPT_CHARS - 3)}...`
        : clean,
    }
  }
  return { hash, excerpt: null }
}

export interface ValidatedEvidenceBundle {
  readonly evidence: MemoryEvidenceInput[]
  readonly rejectedReasons: string[]
  readonly hasVerifiedEvidence: boolean
  readonly primarySourceType: 'file' | 'commit' | 'event' | 'user'
  readonly validityStatus: MemoryValidityStatus
  readonly defaultConfidence: number
}

/**
 * Validate caller-submitted evidence strictly against the real workspace filesystem and Git repo.
 * Unresolvable paths or fake commits are NEVER marked verified.
 */
export function validateSubmittedEvidence(
  projectRoot: string,
  submitted: readonly RememberEvidenceInputDto[],
): ValidatedEvidenceBundle {
  let canonicalRoot = resolve(projectRoot)
  if (existsSync(canonicalRoot)) {
    try {
      canonicalRoot = realpathSync.native(canonicalRoot)
    } catch (_err: unknown) {
      // Fall back to resolved path when native realpath fails.
    }
  }

  const evidence: MemoryEvidenceInput[] = []
  const rejectedReasons: string[] = []
  let hasVerified = false

  for (const item of submitted) {
    const ref = item.reference.trim()
    if (!ref) {
      rejectedReasons.push('Empty evidence reference skipped.')
      continue
    }

    if (item.sourceType === 'file') {
      const resolvedFile = safeResolveRepoFile(canonicalRoot, ref)
      if (!resolvedFile) {
        rejectedReasons.push(`File evidence not found inside project root: ${ref}`)
        continue
      }
      const checked = readBoundedExcerpt(resolvedFile.absPath, item.lineStart, item.lineEnd)
      if (!checked) {
        rejectedReasons.push(`Unable to read file evidence: ${resolvedFile.relPath}`)
        continue
      }
      hasVerified = true
      evidence.push({
        sourceType: 'file',
        reference: resolvedFile.relPath,
        lineStart: item.lineStart ?? null,
        lineEnd: item.lineEnd ?? null,
        fileHash: checked.hash,
        excerpt: item.excerpt
          ? redactMemorySecrets(item.excerpt).slice(0, MAX_EVIDENCE_EXCERPT_CHARS)
          : checked.excerpt,
        verified: true,
      })
      continue
    }

    if (item.sourceType === 'commit') {
      const fullSha = verifyGitCommitExists(canonicalRoot, ref)
      if (!fullSha) {
        rejectedReasons.push(`Commit evidence not found in local git history: ${ref}`)
        continue
      }
      hasVerified = true
      evidence.push({
        sourceType: 'commit',
        reference: fullSha.slice(0, 12),
        gitCommit: fullSha,
        excerpt: item.excerpt ? redactMemorySecrets(item.excerpt).slice(0, MAX_EVIDENCE_EXCERPT_CHARS) : null,
        verified: true,
      })
      continue
    }

    if (item.sourceType === 'event') {
      evidence.push({
        sourceType: 'event',
        reference: redactMemorySecrets(ref).slice(0, 180),
        excerpt: item.excerpt ? redactMemorySecrets(item.excerpt).slice(0, MAX_EVIDENCE_EXCERPT_CHARS) : null,
        verified: true,
      })
      hasVerified = true
      continue
    }

    // User-provided note: explicitly preserved with `verified: false` (never presented as code-verified fact).
    evidence.push({
      sourceType: 'user',
      reference: redactMemorySecrets(ref).slice(0, 180),
      excerpt: item.excerpt ? redactMemorySecrets(item.excerpt).slice(0, MAX_EVIDENCE_EXCERPT_CHARS) : null,
      verified: false,
    })
  }

  const primarySourceType = evidence[0]?.sourceType ?? 'user'
  const validityStatus: MemoryValidityStatus = hasVerified ? 'valid' : 'needs_verification'
  const defaultConfidence = hasVerified ? 0.85 : 0.6

  return {
    evidence,
    rejectedReasons,
    hasVerifiedEvidence: hasVerified,
    primarySourceType,
    validityStatus,
    defaultConfidence,
  }
}

/**
 * Re-check one or all project memories against live file SHA-256 hashes and git commits.
 * Marks modified/deleted evidence stale without silently overwriting memory contents.
 */
export async function recheckMemoryFreshness(
  store: ProjectMemoryStore,
  projectRoot: string,
  targetMemoryId?: string,
): Promise<StaleRecheckResultDto> {
  let canonicalRoot = resolve(projectRoot)
  if (existsSync(canonicalRoot)) {
    try {
      canonicalRoot = realpathSync.native(canonicalRoot)
    } catch (_err: unknown) {
      // Fall back to resolved path when native realpath fails.
    }
  }

  const targets: MemoryDetailRecord[] = []
  if (targetMemoryId) {
    const single = store.getMemoryDetail(targetMemoryId)
    if (single) targets.push(single)
  } else {
    const all = store.listMemories({ limit: 200 })
    for (const mem of all) {
      const detail = store.getMemoryDetail(mem.id)
      if (detail) targets.push(detail)
    }
  }

  let validCount = 0
  let staleCount = 0
  let needsVerificationCount = 0
  const updatedMemoryIds: string[] = []

  for (const memory of targets) {
    if (memory.evidence.length === 0) {
      needsVerificationCount += 1
      if (memory.validityStatus !== 'needs_verification' && memory.validityStatus !== 'invalidated') {
        await store.setMemoryValidity(memory.id, 'needs_verification', 'No supporting evidence attached')
        updatedMemoryIds.push(memory.id)
      }
      continue
    }

    let anyStale = false
    let anyVerified = false
    let firstStaleReason: string | null = null

    for (const ev of memory.evidence) {
      if (ev.sourceType === 'file') {
        const resolvedFile = safeResolveRepoFile(canonicalRoot, ev.reference)
        if (!resolvedFile) {
          if (ev.fileHash) {
            anyStale = true
            firstStaleReason ??= `Referenced file missing or moved: ${ev.reference}`
            await store.updateEvidenceCheck(ev.id, {
              isStale: true,
              staleReason: `File missing or moved: ${ev.reference}`,
              verified: false,
            })
          } else {
            await store.updateEvidenceCheck(ev.id, {
              isStale: false,
              staleReason: null,
              verified: false,
            })
          }
          continue
        }
        const checked = readBoundedExcerpt(resolvedFile.absPath)
        if (!checked) {
          anyStale = true
          firstStaleReason ??= `Referenced file is unreadable: ${ev.reference}`
          await store.updateEvidenceCheck(ev.id, {
            isStale: true,
            staleReason: `File unreadable: ${ev.reference}`,
            verified: false,
          })
          continue
        }
        if (ev.fileHash && checked.hash !== ev.fileHash) {
          anyStale = true
          firstStaleReason ??= `File content changed since capture: ${ev.reference}`
          await store.updateEvidenceCheck(ev.id, {
            isStale: true,
            staleReason: `File content hash changed: ${ev.reference}`,
            verified: false,
          })
        } else if (ev.fileHash) {
          anyVerified = true
          await store.updateEvidenceCheck(ev.id, {
            isStale: false,
            staleReason: null,
            verified: true,
          })
        } else {
          // Evidence had no recorded hash originally; keep unverified rather than falsely valid.
          await store.updateEvidenceCheck(ev.id, {
            isStale: false,
            staleReason: null,
            verified: false,
          })
        }
      } else if (ev.sourceType === 'commit') {
        const commitRef = ev.gitCommit ?? ev.reference
        const exists = verifyGitCommitExists(canonicalRoot, commitRef)
        if (!exists) {
          if (ev.gitCommit) {
            anyStale = true
            firstStaleReason ??= `Referenced commit missing from local history: ${ev.reference}`
            await store.updateEvidenceCheck(ev.id, {
              isStale: true,
              staleReason: `Commit missing from history: ${ev.reference}`,
              verified: false,
            })
          } else {
            await store.updateEvidenceCheck(ev.id, {
              isStale: false,
              staleReason: null,
              verified: false,
            })
          }
        } else {
          anyVerified = true
          await store.updateEvidenceCheck(ev.id, {
            isStale: false,
            staleReason: null,
            verified: true,
          })
        }
      } else if (ev.verified) {
        anyVerified = true
      }
    }

    if (anyStale) {
      staleCount += 1
      await store.setMemoryValidity(memory.id, 'stale', firstStaleReason)
      updatedMemoryIds.push(memory.id)
    } else if (anyVerified) {
      validCount += 1
      await store.setMemoryValidity(memory.id, 'valid', null, Date.now())
      if (memory.validityStatus !== 'valid') updatedMemoryIds.push(memory.id)
    } else {
      needsVerificationCount += 1
      if (memory.validityStatus !== 'needs_verification' && memory.validityStatus !== 'invalidated') {
        await store.setMemoryValidity(memory.id, 'needs_verification', 'No verifiable file or commit evidence')
        updatedMemoryIds.push(memory.id)
      }
    }
  }

  return {
    checkedCount: targets.length,
    validCount,
    staleCount,
    needsVerificationCount,
    updatedMemoryIds,
  }
}

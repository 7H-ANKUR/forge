/**
 * Evidence validation, unverified-claim rejection, and duplicate fingerprinting
 * for FORGE persistent project memory.
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import { createHash } from 'node:crypto'
import { ForgeMemoryStoreError } from './error.ts'
import { assertNoSecretsInMemoryText, isSensitiveMemoryPath } from './secret-filter.ts'
import type {
  CreateMemoryEntryInput,
  MemoryCategory,
  MemoryEvidenceInput,
  MemoryEvidenceSourceType,
  MemoryOriginActor,
  MemoryProvenance,
} from './types.ts'

const VALID_CATEGORIES = new Set<MemoryCategory>(['semantic', 'decision', 'episodic'])
const VALID_SOURCE_TYPES = new Set<MemoryEvidenceSourceType>(['file', 'commit', 'event', 'user'])
const VALID_ACTORS = new Set<MemoryOriginActor>(['user', 'system', 'git', 'agent-with-evidence'])

const COMMIT_SHA_RE = /^[0-9a-f]{7,64}$/i
const WINDOWS_ABS_RE = /^[A-Za-z]:[\\/]/
const UNC_ABS_RE = /^\\\\/

const MAX_TITLE_CHARS = 240
const MAX_CONTENT_CHARS = 8000
const MAX_SUMMARY_CHARS = 1000
const MAX_EXCERPT_CHARS = 2000
const MAX_TAGS = 24

function normalizeForFingerprint(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!,;:]+$/g, '')
}

function normalizeScopeKey(scopeKey?: string): string {
  const raw = (scopeKey ?? 'project').trim().replace(/\\/g, '/')
  return raw.length > 0 ? raw.toLowerCase() : 'project'
}

/**
 * Compute deterministic SHA-256 fingerprint used to detect active duplicates
 * within the same project, category, and scope.
 */
export function computeMemoryFingerprint(
  category: MemoryCategory,
  content: string,
  scopeKey?: string,
): string {
  const seed = `${category}\0${normalizeScopeKey(scopeKey)}\0${normalizeForFingerprint(content)}`
  return createHash('sha256').update(seed, 'utf8').digest('hex')
}

function validateRelativeFileRef(sourceRef: string): string {
  const norm = sourceRef.trim().replace(/\\/g, '/')
  if (!norm || norm.includes('\0')) {
    throw new ForgeMemoryStoreError('UNVERIFIED_MEMORY_SOURCE', 'File evidence sourceRef must be a non-empty relative path')
  }
  if (norm.startsWith('/') || WINDOWS_ABS_RE.test(norm) || UNC_ABS_RE.test(sourceRef.trim())) {
    throw new ForgeMemoryStoreError('UNVERIFIED_MEMORY_SOURCE', 'File evidence sourceRef must be repository-relative, not absolute')
  }
  const segments = norm.split('/')
  if (segments.some(seg => seg === '..')) {
    throw new ForgeMemoryStoreError('UNVERIFIED_MEMORY_SOURCE', 'File evidence sourceRef must not traverse outside the project root')
  }
  if (isSensitiveMemoryPath(norm)) {
    throw new ForgeMemoryStoreError('SECRET_DETECTED', 'File evidence may not reference sensitive credential or key files')
  }
  return norm
}

function validateMetadataJson(metadata: Readonly<Record<string, unknown>> | undefined, field: string): string {
  if (!metadata) return '{}'
  const serialized = JSON.stringify(metadata)
  assertNoSecretsInMemoryText(serialized, field)
  return serialized
}

export interface NormalizedEvidence {
  sourceType: MemoryEvidenceSourceType
  sourceRef: string
  excerpt: string | null
  lineStart: number | null
  lineEnd: number | null
  expectedContentHash: string | null
  expectedCommit: string | null
  observedAt: number
  metadataJson: string
}

/** Validate and normalize one evidence record against strict source-backing rules. */
export function validateMemoryEvidence(evidence: MemoryEvidenceInput, now: number = Date.now()): NormalizedEvidence {
  const raw: unknown = evidence
  if (typeof raw !== 'object' || raw === null) {
    throw new ForgeMemoryStoreError('UNVERIFIED_MEMORY_SOURCE', 'Memory evidence entry must be an object')
  }

  const rawSourceType = evidence.sourceType as string
  if (!VALID_SOURCE_TYPES.has(rawSourceType as MemoryEvidenceSourceType)) {
    throw new ForgeMemoryStoreError(
      'UNVERIFIED_MEMORY_SOURCE',
      `Unsupported or unverified memory evidence source "${rawSourceType}". Permitted sources: file, commit, event, user`,
    )
  }

  const sourceType = evidence.sourceType
  const rawRef = typeof evidence.sourceRef === 'string' ? evidence.sourceRef.trim() : ''
  if (!rawRef) {
    throw new ForgeMemoryStoreError(
      'UNVERIFIED_MEMORY_SOURCE',
      `Evidence of type "${sourceType}" requires a non-empty sourceRef`,
    )
  }

  let normalizedRef = rawRef
  if (sourceType === 'file') {
    normalizedRef = validateRelativeFileRef(rawRef)
    assertNoSecretsInMemoryText(normalizedRef, 'evidence.sourceRef')
  } else if (sourceType === 'commit') {
    if (!COMMIT_SHA_RE.test(rawRef)) {
      throw new ForgeMemoryStoreError(
        'UNVERIFIED_MEMORY_SOURCE',
        `Commit evidence requires a valid hexadecimal Git commit SHA (7-64 chars), got "${rawRef.slice(0, 24)}"`,
      )
    }
    normalizedRef = rawRef.toLowerCase()
  } else {
    assertNoSecretsInMemoryText(normalizedRef, 'evidence.sourceRef')
  }

  const excerpt = typeof evidence.excerpt === 'string' && evidence.excerpt.trim().length > 0
    ? evidence.excerpt.trim()
    : null
  if (sourceType === 'user' && excerpt === null) {
    throw new ForgeMemoryStoreError(
      'UNVERIFIED_MEMORY_SOURCE',
      'Explicit user statement evidence requires a non-empty excerpt quoting the user instruction or fact',
    )
  }
  if (excerpt !== null) {
    if (excerpt.length > MAX_EXCERPT_CHARS) {
      throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', `Evidence excerpt exceeds ${MAX_EXCERPT_CHARS} characters`)
    }
    assertNoSecretsInMemoryText(excerpt, 'evidence.excerpt')
  }

  const lineStart = evidence.lineStart ?? null
  const lineEnd = evidence.lineEnd ?? null
  if (lineStart !== null) {
    if (!Number.isInteger(lineStart) || lineStart < 1) {
      throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'evidence.lineStart must be a positive integer')
    }
  }
  if (lineEnd !== null) {
    if (!Number.isInteger(lineEnd) || lineStart === null || lineEnd < lineStart) {
      throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'evidence.lineEnd must be an integer >= lineStart')
    }
  }

  const expectedContentHash = typeof evidence.expectedContentHash === 'string' && evidence.expectedContentHash.trim().length > 0
    ? evidence.expectedContentHash.trim().toLowerCase()
    : null
  if (expectedContentHash !== null && !COMMIT_SHA_RE.test(expectedContentHash)) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'evidence.expectedContentHash must be a hexadecimal digest')
  }

  const expectedCommit = typeof evidence.expectedCommit === 'string' && evidence.expectedCommit.trim().length > 0
    ? evidence.expectedCommit.trim().toLowerCase()
    : null
  if (expectedCommit !== null && !COMMIT_SHA_RE.test(expectedCommit)) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'evidence.expectedCommit must be a hexadecimal Git commit SHA')
  }

  const observedAt = evidence.observedAt ?? now
  if (!Number.isFinite(observedAt) || observedAt < 0) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'evidence.observedAt must be a non-negative timestamp')
  }

  const metadataJson = validateMetadataJson(evidence.metadata, 'evidence.metadata')

  return {
    sourceType,
    sourceRef: normalizedRef,
    excerpt,
    lineStart,
    lineEnd,
    expectedContentHash,
    expectedCommit,
    observedAt: Math.trunc(observedAt),
    metadataJson,
  }
}

export interface NormalizedMemoryEntryInput {
  category: MemoryCategory
  title: string
  content: string
  summary: string | null
  scopeKey: string
  fingerprint: string
  confidence: number
  tags: string[]
  tagsJson: string
  originKind: MemoryEvidenceSourceType
  provenanceJson: string
  evidence: NormalizedEvidence[]
  createdAt: number
  verifiedAt: number
}

function validateProvenance(provenance: MemoryProvenance): string {
  const raw: unknown = provenance
  if (typeof raw !== 'object' || raw === null) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'Memory provenance metadata is required')
  }
  const actor = provenance.actor as string
  if (!VALID_ACTORS.has(actor as MemoryOriginActor)) {
    throw new ForgeMemoryStoreError(
      'UNVERIFIED_MEMORY_SOURCE',
      `Invalid memory provenance actor "${actor}". Unverified model-only statements cannot be stored as facts`,
    )
  }
  if (provenance.note) {
    assertNoSecretsInMemoryText(provenance.note, 'provenance.note')
  }
  if (provenance.sessionId) {
    assertNoSecretsInMemoryText(provenance.sessionId, 'provenance.sessionId')
  }
  const sanitized: MemoryProvenance = {
    actor: provenance.actor,
    ...(provenance.sessionId !== undefined ? { sessionId: provenance.sessionId } : {}),
    ...(provenance.turn !== undefined ? { turn: provenance.turn } : {}),
    ...(provenance.toolName !== undefined ? { toolName: provenance.toolName } : {}),
    ...(provenance.note !== undefined ? { note: provenance.note } : {}),
  }
  return JSON.stringify(sanitized)
}

/**
 * Validate a complete memory write request, enforcing evidence backing, project guard,
 * bounded lengths, confidence range, and secret/high-entropy rejection.
 */
export function validateMemoryInput(
  input: CreateMemoryEntryInput,
  expectedProjectId: string,
  now: number = Date.now(),
): NormalizedMemoryEntryInput {
  if (input.projectId !== undefined && input.projectId !== expectedProjectId) {
    throw new ForgeMemoryStoreError(
      'CROSS_PROJECT_REFERENCE',
      `Memory write targeted project "${input.projectId}" on store owned by "${expectedProjectId}"`,
    )
  }

  const rawCategory = input.category as string
  if (!VALID_CATEGORIES.has(rawCategory as MemoryCategory)) {
    throw new ForgeMemoryStoreError(
      'INVALID_MEMORY_INPUT',
      `Invalid memory category "${rawCategory}". Expected: semantic, decision, episodic`,
    )
  }

  const title = typeof input.title === 'string' ? input.title.trim() : ''
  const content = typeof input.content === 'string' ? input.content.trim() : ''
  if (!title) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'Memory title must be a non-empty string')
  }
  if (title.length > MAX_TITLE_CHARS) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', `Memory title exceeds ${MAX_TITLE_CHARS} characters`)
  }
  if (!content) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'Memory content must be a non-empty string')
  }
  if (content.length > MAX_CONTENT_CHARS) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', `Memory content exceeds ${MAX_CONTENT_CHARS} characters`)
  }

  const summary = typeof input.summary === 'string' && input.summary.trim().length > 0
    ? input.summary.trim()
    : null
  if (summary !== null && summary.length > MAX_SUMMARY_CHARS) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', `Memory summary exceeds ${MAX_SUMMARY_CHARS} characters`)
  }

  assertNoSecretsInMemoryText(title, 'title')
  assertNoSecretsInMemoryText(content, 'content')
  if (summary !== null) {
    assertNoSecretsInMemoryText(summary, 'summary')
  }

  if (!Array.isArray(input.evidence) || input.evidence.length === 0) {
    throw new ForgeMemoryStoreError(
      'UNVERIFIED_MEMORY_SOURCE',
      'Refusing to store unverified memory without at least one backed evidence record (file, commit, event, or user)',
    )
  }

  const normalizedEvidence = input.evidence.map((ev: MemoryEvidenceInput) => validateMemoryEvidence(ev, now))
  const firstEvidence = normalizedEvidence[0]
  if (!firstEvidence) {
    throw new ForgeMemoryStoreError('UNVERIFIED_MEMORY_SOURCE', 'At least one evidence record is required')
  }

  const scopeKey = normalizeScopeKey(input.scopeKey)
  assertNoSecretsInMemoryText(scopeKey, 'scopeKey')

  const confidence = input.confidence ?? 0.9
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new ForgeMemoryStoreError('INVALID_MEMORY_INPUT', 'Memory confidence must be a finite number between 0 and 1')
  }

  const tags: string[] = []
  const seenTags = new Set<string>()
  for (const rawTag of input.tags ?? []) {
    const tag = rawTag.trim().toLowerCase()
    if (!tag || seenTags.has(tag)) continue
    assertNoSecretsInMemoryText(tag, 'tags')
    seenTags.add(tag)
    tags.push(tag)
    if (tags.length >= MAX_TAGS) break
  }

  const provenanceJson = validateProvenance(input.provenance)
  const createdAt = Math.trunc(input.createdAt ?? now)
  const verifiedAt = Math.trunc(input.verifiedAt ?? createdAt)

  return {
    category: input.category,
    title,
    content,
    summary,
    scopeKey,
    fingerprint: computeMemoryFingerprint(input.category, content, scopeKey),
    confidence,
    tags,
    tagsJson: JSON.stringify(tags),
    originKind: firstEvidence.sourceType,
    provenanceJson,
    evidence: normalizedEvidence,
    createdAt,
    verifiedAt,
  }
}

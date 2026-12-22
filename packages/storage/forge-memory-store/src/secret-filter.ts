/**
 * Secret-pattern, sensitive-path, and Shannon high-entropy filtering for FORGE project memory.
 * Rejects secrets before persistence so credential material never enters `memory_entries`,
 * `memory_evidence`, or FTS5 indexes. Never echoes matched secret values in findings or errors.
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import { basename } from 'node:path'
import { ForgeMemoryStoreError } from './error.ts'
import type { SecretDetectionFinding } from './types.ts'

const SENSITIVE_BASENAME_EXACT = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  'credentials.json',
  'service-account.json',
])

const SENSITIVE_EXTENSION_RE = /\.(?:pem|key|p12|pfx|kdbx|jks|keystore)$/i

const SENSITIVE_NAME_PATTERNS: readonly RegExp[] = [
  /^\.env(?:\..+)?$/i,
  /^id_rsa(?:\..+)?$/i,
  /^id_ed25519(?:\..+)?$/i,
  /^id_ecdsa(?:\..+)?$/i,
  /^id_dsa(?:\..+)?$/i,
  /(?:^|[-_.])secrets?(?:[-_.].+)?\.(?:ya?ml|json|toml|ini|conf)$/i,
  /(?:^|[-_.])credentials?(?:[-_.].+)?\.(?:ya?ml|json|toml|ini|conf)$/i,
]

interface SecretPatternRule {
  readonly name: string
  readonly regex: RegExp
}

const SECRET_PATTERN_RULES: readonly SecretPatternRule[] = [
  { name: 'private_key_block', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  {
    name: 'uri_credentials',
    regex: /\b(?:https?|postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|amqp|amqps):\/\/[^:\s/@"'`]+:[^@\s/"'`]+@/i,
  },
  {
    name: 'secret_assignment',
    regex: new RegExp(
      '\\b[A-Z0-9_]*(?:API[_-]?KEY|SECRET[_-]?KEY|ACCESS[_-]?TOKEN|AUTH[_-]?TOKEN|'
      + 'REFRESH[_-]?TOKEN|PASSWORD|PASSWD|PRIVATE[_-]?KEY|CLIENT[_-]?SECRET)[A-Z0-9_]*\\b'
      + '\\s*[:=]\\s*([\'"`])(?:(?!\\1)[^\\\\\\r\\n]|\\\\.){4,}\\1',
      'i',
    ),
  },
  { name: 'openai_style_key', regex: /\bsk-(?:proj|ant|live|test|svcacct)?[-_A-Za-z0-9]{12,}\b/ },
  { name: 'google_api_key', regex: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  { name: 'github_token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { name: 'github_pat', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: 'slack_token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'aws_access_key', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: 'bearer_token', regex: /\bBearer\s+[a-z0-9._-]{16,}\b/i },
  { name: 'jwt_token', regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/ },
]

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PURE_HEX_RE = /^[0-9a-f]{7,64}$/i
const TOKEN_CANDIDATE_RE = /[A-Za-z0-9+/=_-]{20,}/g
const FILE_EXT_PATH_RE = /\.[cm]?[jt]sx?$|\.(?:py|pyw|json|ya?ml|toml|md|rs|go|sql|css|html)$/i

/** Return true if a relative path refers to a credential or private key file. */
export function isSensitiveMemoryPath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/')
  const base = basename(normalized)
  if (!base) return false
  if (SENSITIVE_BASENAME_EXACT.has(base.toLowerCase())) return true
  if (SENSITIVE_EXTENSION_RE.test(base)) return true
  return SENSITIVE_NAME_PATTERNS.some(pattern => pattern.test(base))
}

/** Compute Shannon entropy in bits per character. */
export function computeShannonEntropy(text: string): number {
  if (!text) return 0
  const counts = new Map<string, number>()
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? ''
    counts.set(ch, (counts.get(ch) ?? 0) + 1)
  }
  let entropy = 0
  const len = text.length
  for (const count of counts.values()) {
    const p = count / len
    entropy -= p * Math.log2(p)
  }
  return entropy
}

function countCharacterClasses(token: string): number {
  let classes = 0
  if (/[a-z]/.test(token)) classes += 1
  if (/[A-Z]/.test(token)) classes += 1
  if (/[0-9]/.test(token)) classes += 1
  if (/[+/=_-]/.test(token)) classes += 1
  return classes
}

function looksLikeHighEntropySecret(token: string): boolean {
  if (token.length < 20) return false
  if (UUID_RE.test(token)) return false
  // Skip bare lowercase/snake/kebab identifier phrases with no digits or mixed entropy.
  const hasDigit = /[0-9]/.test(token)
  const hasLetter = /[A-Za-z]/.test(token)
  if (!hasDigit || !hasLetter) return false
  // Skip obvious filenames/paths or version tags.
  if (FILE_EXT_PATH_RE.test(token)) return false
  // Skip pure commit-like lowercase hex hashes unless exceptionally long (>= 48 chars).
  if (PURE_HEX_RE.test(token) && token.length < 48) return false

  const classes = countCharacterClasses(token)
  const entropy = computeShannonEntropy(token)
  if (classes >= 3 && token.length >= 20 && entropy >= 3.9) return true
  if (classes >= 2 && token.length >= 32 && entropy >= 3.6) return true
  return false
}

export interface SecretFilterOptions {
  /** Allow pure Git commit SHA hashes (for `commit` evidence `sourceRef` / `expectedCommit`). */
  allowCommitSha?: boolean
}

/**
 * Inspect text for known secret patterns and high-entropy opaque tokens.
 * Returns rule findings without ever including raw secret substrings.
 */
export function scanMemoryTextForSecrets(
  text: string,
  field: string,
  options?: SecretFilterOptions,
): SecretDetectionFinding[] {
  if (!text) return []
  const findings: SecretDetectionFinding[] = []

  for (const rule of SECRET_PATTERN_RULES) {
    if (rule.regex.test(text)) {
      findings.push({ kind: 'pattern', rule: rule.name, field })
    }
  }

  const trimmed = text.trim()
  if (options?.allowCommitSha && PURE_HEX_RE.test(trimmed) && trimmed.length <= 64) {
    return findings
  }

  TOKEN_CANDIDATE_RE.lastIndex = 0
  let match: RegExpExecArray | null = TOKEN_CANDIDATE_RE.exec(text)
  while (match !== null) {
    const candidate = match[0]
    if (looksLikeHighEntropySecret(candidate)) {
      findings.push({ kind: 'high_entropy', rule: 'shannon_entropy_token', field })
      break
    }
    match = TOKEN_CANDIDATE_RE.exec(text)
  }

  return findings
}

/** Throw `SECRET_DETECTED` without echoing secret contents when any finding is present. */
export function assertNoSecretsInMemoryText(
  text: string,
  field: string,
  options?: SecretFilterOptions,
): void {
  const findings = scanMemoryTextForSecrets(text, field, options)
  if (findings.length === 0) return
  const rules = findings.map(f => `${f.kind}:${f.rule}`).join(', ')
  throw new ForgeMemoryStoreError(
    'SECRET_DETECTED',
    `Rejected memory content in field "${field}" due to secret filter (${rules})`,
  )
}

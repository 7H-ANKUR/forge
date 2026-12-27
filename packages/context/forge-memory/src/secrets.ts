/**
 * Secret literal and high-entropy token filtering for persistent FORGE project memories.
 * Ensures credentials never enter SQLite memory records, evidence excerpts, tool results, or UI previews.
 * @module @deepseek-ai/dsh-forge-memory
 */

const TOKEN_PATTERNS: readonly RegExp[] = [
  /\bsk-(?:proj|ant|live|test|svcacct)?[-_A-Za-z0-9]{12,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bASIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[a-z0-9._-]{16,}\b/gi,
]

const PEM_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g
const URI_CREDENTIALS_RE = new RegExp(
  '\\b((?:https?|postgres(?:ql)?|mysql|mariadb|mongodb(?:\\+srv)?|redis|amqp|amqps):\\/\\/)[^:\\s/@"\'`]+:[^@\\s/"\'`]+@',
  'gi',
)
const SECRET_ASSIGNMENT_RE = new RegExp(
  '(\\b(?:[A-Z0-9_]*(?:API[_-]?KEY|SECRET[_-]?KEY|SECRET|ACCESS[_-]?TOKEN|AUTH[_-]?TOKEN|REFRESH[_-]?TOKEN|PASSWORD|PASSWD|PRIVATE[_-]?KEY|CLIENT[_-]?SECRET)[A-Z0-9_]*)\\b\\s*[:=]\\s*)([\'"`])(?:(?!\\2)[^\\\\\\r\\n]|\\\\.)+\\2',
  'gi',
)
const HIGH_ENTROPY_CANDIDATE_RE = /\b[A-Za-z0-9+/_=-]{32,}\b/g

function shannonEntropy(input: string): number {
  const counts = new Map<string, number>()
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charAt(i)
    counts.set(ch, (counts.get(ch) ?? 0) + 1)
  }
  let entropy = 0
  const len = input.length
  for (const count of counts.values()) {
    const p = count / len
    entropy -= p * Math.log2(p)
  }
  return entropy
}

function redactHighEntropy(text: string): string {
  return text.replace(HIGH_ENTROPY_CANDIDATE_RE, (candidate) => {
    // Keep normal git SHAs (strict hex) and UUIDs untouched while catching random opaque secrets.
    if (/^[0-9a-f]{40}$/i.test(candidate) || /^[0-9a-f]{64}$/i.test(candidate)) {
      return candidate
    }
    const hasMixedClasses = /[A-Z]/.test(candidate) && /[a-z]/.test(candidate) && /[0-9]/.test(candidate)
    if (hasMixedClasses && shannonEntropy(candidate) >= 4.2) {
      return '[REDACTED_SECRET]'
    }
    return candidate
  })
}

/** Scrub detectable secret literals, PEM blocks, DB credentials, and high-entropy opaque tokens. */
export function redactMemorySecrets(text: string): string {
  if (!text) return text
  let scrubbed = text.replace(PEM_BLOCK_RE, '[REDACTED_PRIVATE_KEY]')
  scrubbed = scrubbed.replace(URI_CREDENTIALS_RE, '$1[REDACTED_CREDENTIALS]@')
  scrubbed = scrubbed.replace(SECRET_ASSIGNMENT_RE, '$1$2[REDACTED_SECRET]$2')
  for (const pattern of TOKEN_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, '[REDACTED_SECRET]')
  }
  return redactHighEntropy(scrubbed)
}

/** True when `text` contains a detectable secret value before redaction. */
export function containsMemorySecret(text: string): boolean {
  return redactMemorySecrets(text) !== text
}

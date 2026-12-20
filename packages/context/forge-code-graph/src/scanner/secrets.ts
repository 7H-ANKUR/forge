/**
 * Sensitive file exclusion and in-source secret literal redaction for FORGE code graph.
 * Ensures secret tokens never enter stored signatures, relationship evidence, tool outputs, or logs.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { basename } from 'node:path'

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

/**
 * Determine whether a repository-relative path points to a credential/key file that must never be indexed.
 */
export function isSensitiveFilePath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/')
  const base = basename(normalized)
  if (!base) return false
  if (SENSITIVE_BASENAME_EXACT.has(base.toLowerCase())) return true
  if (SENSITIVE_EXTENSION_RE.test(base)) return true
  return SENSITIVE_NAME_PATTERNS.some(pattern => pattern.test(base))
}

/**
 * Scrub hardcoded API keys, tokens, PEM blocks, database URIs with passwords,
 * and secret-named literal assignments before persisting or logging text snippets.
 */
export function redactSourceSecrets(text: string): string {
  if (!text) return text
  let scrubbed = text.replace(PEM_BLOCK_RE, '[REDACTED_PRIVATE_KEY]')
  scrubbed = scrubbed.replace(URI_CREDENTIALS_RE, '$1[REDACTED_CREDENTIALS]@')
  scrubbed = scrubbed.replace(SECRET_ASSIGNMENT_RE, '$1$2[REDACTED_SECRET]$2')
  for (const pattern of TOKEN_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, '[REDACTED_SECRET]')
  }
  return scrubbed
}

/**
 * Return true if the snippet contains a detectable secret literal before redaction.
 */
export function containsSecretLiteral(text: string): boolean {
  return redactSourceSecrets(text) !== text
}

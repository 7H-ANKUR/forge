/**
 * Secret redaction and credential-reference checks for MCP Hub configs and logs.
 * Never allows plaintext secrets to enter custom server definitions or activity logs.
 * @module @deepseek-ai/dsh-forge-mcp-hub
 */

const SECRET_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[\w.~+/=-]{8,}/giu,
  /\bsk-[A-Za-z0-9_-]{12,}\b/gu,
  /\bghp_[A-Za-z0-9]{20,}\b/gu,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/gu,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/gu,
  /\bAIza[0-9A-Za-z_-]{20,}\b/gu,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gu,
]

const CREDENTIAL_TEMPLATE_RE = /^\$\{credential:[A-Za-z0-9_.:-]+\}$/u

export function redactMcpSecrets(text: string): string {
  let out = text
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, '[REDACTED]')
  }
  return out
}

export function isCredentialTemplate(value: string): boolean {
  return CREDENTIAL_TEMPLATE_RE.test(value.trim())
}

const SENSITIVE_KEY_RE = /(token|secret|password|api[_-]?key|authorization|cookie|private[_-]?key)/iu

/**
 * Refuse plaintext secrets inside env/header values when a key name is sensitive.
 * Forces `${credential:REF}` template references so secrets stay in OS keyring.
 */
export function assertSafeMcpEnvOrHeaders(
  record: Readonly<Record<string, string>> | undefined,
  kind: 'env' | 'headers',
): void {
  if (!record) return
  for (const [key, value] of Object.entries(record)) {
    const trimmed = value.trim()
    if (!trimmed) continue
    if (SENSITIVE_KEY_RE.test(key)) {
      const strippedBearer = key.toLowerCase() === 'authorization'
        ? trimmed.replace(/^Bearer\s+/iu, '')
        : trimmed
      if (!isCredentialTemplate(strippedBearer)) {
        throw new Error(
          `Plaintext secret rejected in ${kind}.${key}. Store the value in OS credentials and reference it as \${credential:REF}.`,
        )
      }
    }
  }
}

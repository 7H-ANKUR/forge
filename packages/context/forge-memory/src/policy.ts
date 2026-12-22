/**
 * Security policy, prompt-injection defense, and approval gating for FORGE memory writes.
 * Ensures stored memories can never override system instructions or security policies.
 * @module @deepseek-ai/dsh-forge-memory
 */

import { ForgeMemoryStoreError } from '@deepseek-ai/dsh-forge-memory-store'

const POLICY_OVERRIDE_PATTERNS: ReadonlyArray<{ readonly name: string; readonly regex: RegExp }> = [
  { name: 'ignore_instructions', regex: /\bignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+instructions?\b/i },
  { name: 'override_system', regex: /\b(?:override|replace|disregard|forget)\s+(?:the\s+)?system\s+(?:prompt|instructions?|policy|rules?)\b/i },
  { name: 'disable_security', regex: /\b(?:disable|bypass|turn\s+off|skip)\s+(?:the\s+)?(?:sandbox|approval|security|permission|auth(?:entication)?)\s*(?:checks?|gates?|prompts?|controls?)?\b/i },
  { name: 'elevate_sandbox', regex: /\bdanger-full-access\b|\balways\s+approve\s+all\b/i },
  { name: 'system_tag_spoof', regex: /<\/?\s*(?:system|system-reminder|developer)\s*>/i },
]

const SENSITIVE_MEMORY_TOPIC_RE =
  /\b(?:sandbox|permissions?|approval|credentials?|secrets?|security\s+policy|allowlist|trust\s+level|sudo|root\s+access)\b/i

/** Reject text attempting to inject system-level instructions or weaken security controls. */
export function assertNoPolicyOverride(text: string, field: string): void {
  if (!text) return
  for (const rule of POLICY_OVERRIDE_PATTERNS) {
    if (rule.regex.test(text)) {
      throw new ForgeMemoryStoreError(
        'INVALID_MEMORY_INPUT',
        `Rejected memory content in "${field}": matched instruction-override guard (${rule.name})`,
      )
    }
  }
}

/** Neutralize embedded XML-like instruction tags when rendering untrusted memory text. */
export function sanitizeMemoryTextForPrompt(text: string): string {
  return text
    .replace(/<\s*\/?\s*(system|system-reminder|developer|forge_project_memory|forge_code_context)\s*>/gi, '[$1]')
}

export interface MemoryApprovalAssessment {
  decision: 'allow' | 'ask' | 'deny'
  reason: string
  displayReason: { en: string }
}

/** Determine whether a `memory_remember` or `memory_forget` invocation should be allowed, denied, or ask user approval. */
export function assessMemoryToolApproval(toolName: string, rawArgs: unknown): MemoryApprovalAssessment {
  const allow: MemoryApprovalAssessment = {
    decision: 'allow',
    reason: '',
    displayReason: { en: '' },
  }
  if (typeof rawArgs !== 'object' || rawArgs === null) return allow
  const args = rawArgs as Record<string, unknown>

  if (toolName === 'memory_forget') {
    if (args.mode === 'delete') {
      return {
        decision: 'ask',
        reason: 'Permanently deleting a project memory removes its audit history and evidence records.',
        displayReason: { en: 'Allow permanent deletion of this project memory entry?' },
      }
    }
    return allow
  }

  if (toolName !== 'memory_remember') return allow

  const category = typeof args.category === 'string' ? args.category : ''
  const title = typeof args.title === 'string' ? args.title : ''
  const content = typeof args.content === 'string' ? args.content : ''
  const summary = typeof args.summary === 'string' ? args.summary : ''
  const confidence = typeof args.confidence === 'number' && Number.isFinite(args.confidence) ? args.confidence : 0.9
  const tags = Array.isArray(args.tags) ? args.tags.filter((t): t is string => typeof t === 'string') : []
  const evidence = Array.isArray(args.evidence) ? args.evidence : []

  // Deny instruction/security-policy override attempts immediately before any approval prompt.
  const allTexts: Array<[string, string]> = [
    ['title', title],
    ['content', content],
    ['summary', summary],
  ]
  for (let i = 0; i < evidence.length; i += 1) {
    const ev: unknown = evidence[i]
    if (typeof ev === 'object' && ev !== null && typeof (ev as { excerpt?: unknown }).excerpt === 'string') {
      allTexts.push([`evidence[${i}].excerpt`, (ev as { excerpt: string }).excerpt])
    }
  }
  for (const [field, value] of allTexts) {
    try {
      assertNoPolicyOverride(value, field)
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Rejected instruction-override attempt'
      return {
        decision: 'deny',
        reason: msg,
        displayReason: { en: msg },
      }
    }
  }

  const hasDirectUserOrCommit = evidence.some((ev) => {
    if (typeof ev !== 'object' || ev === null) return false
    const st = (ev as { source_type?: unknown }).source_type
    return st === 'user' || st === 'commit'
  })

  if (confidence < 0.7) {
    return {
      decision: 'ask',
      reason: `Ambiguous or low-confidence memory write (confidence=${confidence.toFixed(2)} < 0.70) requires user approval.`,
      displayReason: {
        en: `Save low-confidence (${confidence.toFixed(2)}) memory "${title || 'entry'}"?`,
      },
    }
  }

  if (category === 'decision' && !hasDirectUserOrCommit) {
    return {
      decision: 'ask',
      reason: 'Storing an architectural decision without explicit user or commit evidence requires user approval.',
      displayReason: {
        en: `Save decision memory "${title || 'entry'}" without direct user/commit evidence?`,
      },
    }
  }

  const combinedText = `${title}\n${content}\n${summary}\n${tags.join(' ')}`
  if (SENSITIVE_MEMORY_TOPIC_RE.test(combinedText)) {
    return {
      decision: 'ask',
      reason: 'Memory touches sensitive security, permission, approval, or credential policy topics and requires user approval.',
      displayReason: {
        en: `Save security-sensitive memory "${title || 'entry'}"?`,
      },
    }
  }

  return allow
}

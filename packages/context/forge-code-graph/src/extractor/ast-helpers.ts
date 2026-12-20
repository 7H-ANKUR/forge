/**
 * Shared helpers for Tree-sitter AST traversal and safe signature/evidence extraction.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { createHash } from 'node:crypto'
import type { Node } from 'web-tree-sitter'
import { redactSourceSecrets } from '../scanner/secrets.ts'

export const MAX_SIGNATURE_LENGTH = 200
export const MAX_EVIDENCE_LENGTH = 160

/** Hash normalized text using SHA-256 hex digest. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Trim whitespace, strip literal secrets, and bound length. */
export function sanitizeSnippet(raw: string, maxLen: number): string {
  const scrubbed = redactSourceSecrets(raw).replace(/\s+/g, ' ').trim()
  if (scrubbed.length <= maxLen) return scrubbed
  return `${scrubbed.slice(0, maxLen - 3)}...`
}

/** Build a single-line signature prefix up to body/block start, secret-scrubbed and length-bounded. */
export function buildNodeSignature(node: Node): string {
  const text = node.text
  const bodyIdx = text.indexOf('{')
  const firstLine = bodyIdx > 0 ? text.slice(0, bodyIdx) : text.split(/\r?\n/u)[0] ?? text
  return sanitizeSnippet(firstLine, MAX_SIGNATURE_LENGTH)
}

/** Remove wrapping single/double/backtick quotes from a string literal AST node. */
export function unquoteLiteral(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length >= 2) {
    const first = trimmed[0]
    const last = trimmed[trimmed.length - 1]
    if ((first === '\'' || first === '"' || first === '`') && last === first) {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

/** Count `ERROR` and `MISSING` syntax recovery nodes in a Tree-sitter AST. */
export function countParseErrors(root: Node): number {
  let count = 0
  const stack: Node[] = [root]
  while (stack.length > 0) {
    const cur = stack.pop()
    if (!cur) continue
    if (cur.isError || cur.isMissing) count += 1
    for (let i = 0; i < cur.childCount; i += 1) {
      const child = cur.child(i)
      if (child) stack.push(child)
    }
  }
  return count
}

/** Return non-null named children of one Tree-sitter node. */
export function namedChildrenOf(node: Node): Node[] {
  const out: Node[] = []
  for (const child of node.namedChildren) {
    if (child !== null) out.push(child)
  }
  return out
}

/** Return the `index`-th non-null named child of one Tree-sitter node, if present. */
export function namedChildAt(node: Node, index: number): Node | undefined {
  return namedChildrenOf(node)[index]
}

/** Convert Tree-sitter 0-based line to 1-based line number. */
export function oneBasedStartLine(node: Node): number {
  return node.startPosition.row + 1
}

/** Convert Tree-sitter 0-based end line to 1-based line number. */
export function oneBasedEndLine(node: Node): number {
  return Math.max(node.startPosition.row + 1, node.endPosition.row + 1)
}

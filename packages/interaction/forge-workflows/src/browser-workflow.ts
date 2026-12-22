/**
 * Native `/browser` controlled automation workflow.
 * Supports Playwright-compatible adapters, isolated browser sessions, URL safety
 * checks, console/network error capture, screenshot capture, and mandatory user
 * approval for sensitive actions. Never mocks browser execution when unavailable.
 * @module @deepseek-ai/dsh-forge-workflows
 */

import { randomUUID } from 'node:crypto'
import { ForgeWorkflowError } from './error.ts'
import type { WorkflowApprovalHandler } from './primitives.ts'
import { failClosedApprovalHandler } from './primitives.ts'

export interface BrowserConsoleMessage {
  readonly level: 'log' | 'warn' | 'error'
  readonly text: string
  readonly timestamp: number
}

export interface BrowserNetworkError {
  readonly url: string
  readonly status?: number
  readonly message: string
  readonly timestamp: number
}

export interface BrowserSessionHandle {
  readonly sessionId: string
  navigate(url: string): Promise<void>
  click(selector: string): Promise<void>
  fill(selector: string, value: string): Promise<void>
  screenshot(path?: string): Promise<string>
  textContent(selector: string): Promise<string | null>
  getConsoleErrors(): BrowserConsoleMessage[]
  getNetworkErrors(): BrowserNetworkError[]
  close(): Promise<void>
}

/** Injectable Playwright-compatible runtime provider. */
export interface BrowserAutomationAdapter {
  readonly name: string
  createIsolatedSession(sessionId: string): Promise<BrowserSessionHandle>
}

export type BrowserAction =
  | { readonly type: 'navigate'; readonly url: string }
  | { readonly type: 'click'; readonly selector: string; readonly sensitive?: boolean; readonly label?: string }
  | { readonly type: 'fill'; readonly selector: string; readonly value: string; readonly sensitive?: boolean; readonly label?: string }
  | { readonly type: 'assertText'; readonly selector: string; readonly expected: string }
  | { readonly type: 'screenshot'; readonly path?: string }

export interface BrowserWorkflowReport {
  readonly sessionId: string
  readonly adapter: string
  readonly actionsCompleted: number
  readonly screenshots: readonly string[]
  readonly consoleErrors: readonly BrowserConsoleMessage[]
  readonly networkErrors: readonly BrowserNetworkError[]
  readonly status: 'completed' | 'failed'
  readonly error?: string
}

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])
const SENSITIVE_ACTION_RE = new RegExp(
  '\\b(?:submit|pay|checkout|purchase|delete|remove|confirm|sign[- ]?in|login|log[- ]?in|password|token|secret|authorize|transfer|publish)\\b',
  'i',
)

/** Restrict browser navigation to `http:` and `https:` URLs. */
export function assertSafeBrowserUrl(rawUrl: string): string {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new ForgeWorkflowError('BROWSER_BLOCKED_URL', `Invalid URL "${rawUrl}".`)
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new ForgeWorkflowError(
      'BROWSER_BLOCKED_URL',
      `Blocked URL protocol "${parsed.protocol}" — only http: and https: are allowed.`,
    )
  }
  return parsed.toString()
}

function isSensitiveBrowserAction(action: BrowserAction): { sensitive: boolean; reason: string } {
  if (action.type === 'click') {
    if (action.sensitive || SENSITIVE_ACTION_RE.test(`${action.selector} ${action.label ?? ''}`)) {
      return { sensitive: true, reason: `Sensitive browser click on "${action.label ?? action.selector}"` }
    }
  }
  if (action.type === 'fill') {
    if (action.sensitive || SENSITIVE_ACTION_RE.test(`${action.selector} ${action.label ?? ''}`)) {
      return { sensitive: true, reason: `Sensitive input entry into "${action.label ?? action.selector}"` }
    }
  }
  return { sensitive: false, reason: '' }
}

/** Run a sequence of browser actions in an isolated session with strict approval and cleanup. */
export async function executeBrowserWorkflow(
  adapter: BrowserAutomationAdapter | undefined,
  actions: readonly BrowserAction[],
  options: {
    sessionId?: string
    approvalHandler?: WorkflowApprovalHandler
  } = {},
): Promise<BrowserWorkflowReport> {
  if (!adapter) {
    throw new ForgeWorkflowError(
      'BROWSER_UNAVAILABLE',
      'No Playwright/browser adapter is installed or registered. Install Playwright or attach a browser provider.',
    )
  }

  const sessionId = options.sessionId ?? `browser-${randomUUID()}`
  const approvalHandler = options.approvalHandler ?? failClosedApprovalHandler
  const session = await adapter.createIsolatedSession(sessionId)
  const screenshots: string[] = []
  let actionsCompleted = 0

  try {
    for (let i = 0; i < actions.length; i += 1) {
      const action = actions[i]
      if (!action) continue

      const check = isSensitiveBrowserAction(action)
      if (check.sensitive) {
        const decision = await approvalHandler({
          workflowId: sessionId,
          workflowKind: 'browser',
          stepId: `action-${i}`,
          reason: check.reason,
          sensitive: true,
        })
        if (!decision.approved) {
          return {
            sessionId,
            adapter: adapter.name,
            actionsCompleted,
            screenshots,
            consoleErrors: session.getConsoleErrors(),
            networkErrors: session.getNetworkErrors(),
            status: 'failed',
            error: decision.note ?? `Approval denied: ${check.reason}`,
          }
        }
      }

      if (action.type === 'navigate') {
        const safeUrl = assertSafeBrowserUrl(action.url)
        await session.navigate(safeUrl)
      } else if (action.type === 'click') {
        await session.click(action.selector)
      } else if (action.type === 'fill') {
        await session.fill(action.selector, action.value)
      } else if (action.type === 'assertText') {
        const actual = await session.textContent(action.selector)
        if (actual === null || !actual.includes(action.expected)) {
          return {
            sessionId,
            adapter: adapter.name,
            actionsCompleted,
            screenshots,
            consoleErrors: session.getConsoleErrors(),
            networkErrors: session.getNetworkErrors(),
            status: 'failed',
            error: `Assertion failed on "${action.selector}": expected "${action.expected}", got "${actual ?? 'null'}"`,
          }
        }
      } else {
        const shot = await session.screenshot(action.path)
        screenshots.push(shot)
      }
      actionsCompleted += 1
    }

    return {
      sessionId,
      adapter: adapter.name,
      actionsCompleted,
      screenshots,
      consoleErrors: session.getConsoleErrors(),
      networkErrors: session.getNetworkErrors(),
      status: 'completed',
    }
  } finally {
    await session.close()
  }
}

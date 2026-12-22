import { describe, expect, it } from 'vitest'
import {
  assertSafeBrowserUrl,
  executeBrowserWorkflow,
  type BrowserAutomationAdapter,
  type BrowserSessionHandle,
} from '../src/index.ts'

function createFakeAdapter(): {
  adapter: BrowserAutomationAdapter
  closed: string[]
  clicked: string[]
} {
  const closed: string[] = []
  const clicked: string[] = []
  const adapter: BrowserAutomationAdapter = {
    name: 'fake-playwright',
    createIsolatedSession: (sessionId): Promise<BrowserSessionHandle> => Promise.resolve({
      sessionId,
      navigate: () => Promise.resolve(),
      click: (sel) => {
        clicked.push(sel)
        return Promise.resolve()
      },
      fill: () => Promise.resolve(),
      screenshot: path => Promise.resolve(path ?? `/tmp/${sessionId}.png`),
      textContent: () => Promise.resolve('Dashboard Ready'),
      getConsoleErrors: () => [{ level: 'error', text: 'Unhandled warning', timestamp: 1 }],
      getNetworkErrors: () => [{ url: 'http://localhost:3000/api/fail', status: 500, message: 'HTTP 500', timestamp: 2 }],
      close: () => {
        closed.push(sessionId)
        return Promise.resolve()
      },
    }),
  }
  return { adapter, closed, clicked }
}

describe('Phase 7.3 — /browser workflow', () => {
  it('blocks unsafe URL schemes and fails clearly when no adapter is attached', async () => {
    expect(() => assertSafeBrowserUrl('file:///etc/passwd')).toThrow(/protocol/i)
    expect(() => assertSafeBrowserUrl('javascript:alert(1)')).toThrow(/protocol/i)
    expect(assertSafeBrowserUrl('http://localhost:3000/app')).toBe('http://localhost:3000/app')
    await expect(executeBrowserWorkflow(undefined, [])).rejects.toThrow(/adapter/i)
  })

  it('captures console/network errors, screenshots, enforces approval on sensitive actions, and closes session', async () => {
    const { adapter, closed, clicked } = createFakeAdapter()

    // Sensitive click blocked without explicit approval.
    const blocked = await executeBrowserWorkflow(adapter, [
      { type: 'navigate', url: 'http://localhost:3000' },
      { type: 'click', selector: '#delete-account', label: 'Delete account' },
    ], { sessionId: 'iso-1' })
    expect(blocked.status).toBe('failed')
    expect(clicked).toEqual([])
    expect(closed).toContain('iso-1')

    // Approved flow succeeds and reports console/network diagnostics & screenshots.
    const ok = await executeBrowserWorkflow(adapter, [
      { type: 'navigate', url: 'http://localhost:3000' },
      { type: 'assertText', selector: 'h1', expected: 'Dashboard Ready' },
      { type: 'screenshot', path: 'verify.png' },
      { type: 'click', selector: '#submit-form', label: 'Submit' },
    ], {
      sessionId: 'iso-2',
      approvalHandler: () => ({ approved: true }),
    })
    expect(ok.status).toBe('completed')
    expect(ok.screenshots).toEqual(['verify.png'])
    expect(ok.consoleErrors.length).toBe(1)
    expect(ok.networkErrors.length).toBe(1)
    expect(clicked).toEqual(['#submit-form'])
    expect(closed).toContain('iso-2')
  })
})

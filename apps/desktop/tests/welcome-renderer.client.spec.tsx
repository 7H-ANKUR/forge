// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountView } from '@deepseek-ai/dsh-deepseek-account/types'
import { Welcome } from '../src/client/WelcomePage.tsx'
import { resolveDesktopLocale } from '../src/locale.ts'
import type { WelcomeNotice, WelcomeProviderDraft, WelcomeSaveResult, WelcomeTestResult } from '../src/welcome-api.ts'

const html = readFileSync(join(import.meta.dirname, '../renderer/welcome.html'), 'utf8')
afterEach(cleanup)

function mount(language = 'en') {
  cleanup()
  const api = {
    takeNotice: vi.fn<() => Promise<WelcomeNotice | undefined>>().mockResolvedValue(undefined),
    analytics: vi.fn(async (_event: string, _attributes: object) => {}),
    analyticsEnabled: async () => false,
    onAccountState: vi.fn((_listener: (state: AccountView) => void) => () => {}),
    startSignIn: vi.fn(async (): Promise<AccountView> => ({ links: { usageUrl: '', topUpUrl: '' }, status: 'signed-out', attempt: null })),
    cancelSignIn: vi.fn(async (): Promise<AccountView> => ({ links: { usageUrl: '', topUpUrl: '' }, status: 'signed-out', attempt: null })),
    copySignInLink: vi.fn(async () => undefined),
    listProviders: vi.fn(async () => []),
    testProvider: vi.fn<(draft: WelcomeProviderDraft) => Promise<WelcomeTestResult>>().mockResolvedValue({
      ok: true,
      models: [{ id: 'gpt-4o', name: 'GPT-4o' }],
    }),
    saveProvider: vi.fn<(draft: WelcomeProviderDraft) => Promise<WelcomeSaveResult>>().mockResolvedValue({ ok: true }),
    saveApiKey: vi.fn<(value: string) => Promise<WelcomeSaveResult>>().mockResolvedValue({ ok: true }),
    skip: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    ...resolveDesktopLocale(language),
  }
  render(<Welcome api={api} />)
  return { api }
}

describe('FORGE desktop welcome presentation', () => {
  it('renders official FORGE welcome branding, primary Connect AI Provider CTA, and Explore FORGE action', () => {
    mount('en')
    expect(html).toContain("script-src 'self'")
    const img = document.querySelector('img.brand')
    expect(img?.getAttribute('src')).toBe('assets/forge-logo-icon.svg')
    expect(screen.getByRole('heading', { name: 'Welcome to FORGE' })).toBeTruthy()
    expect(screen.getByText('Your AI. Your Models. Your Workspace.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect AI Provider' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Explore FORGE' })).toBeTruthy()
  })

  it('allows entering the workspace directly via Explore FORGE without configuring a provider', async () => {
    const { api } = mount('en')
    fireEvent.click(screen.getByRole('button', { name: 'Explore FORGE' }))
    await vi.waitFor(() => { expect(api.skip).toHaveBeenCalledOnce() })
  })

  it('displays all 7 providers, tests connections live, and saves selected provider', async () => {
    const { api } = mount('en')
    fireEvent.click(screen.getByRole('button', { name: 'Connect AI Provider' }))

    for (const label of ['OpenAI', 'Google Gemini', 'Anthropic', 'OpenRouter', 'Groq', 'Ollama', 'Custom Endpoint']) {
      expect(screen.getByText(label)).toBeTruthy()
    }

    const keyInput = screen.getByLabelText(/API Key/u) as HTMLInputElement
    expect(keyInput.type).toBe('password')
    fireEvent.change(keyInput, { target: { value: 'sk-test-openai-key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))

    await vi.waitFor(() => {
      expect(screen.getByText('Connected — 1 models available.')).toBeTruthy()
    })
    expect(api.testProvider).toHaveBeenCalledWith({
      id: 'openai',
      api: 'openai-completions',
      baseURL: 'https://api.openai.com/v1',
      apiKey: 'sk-test-openai-key',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Save & Continue' }))
    await vi.waitFor(() => { expect(api.saveProvider).toHaveBeenCalledOnce() })
  })

  it('displays real connection errors when endpoint check fails', async () => {
    const { api } = mount('en')
    api.testProvider.mockResolvedValueOnce({ ok: false, error: 'https://api.openai.com/v1/models answered 401; check the API key' })
    fireEvent.click(screen.getByRole('button', { name: 'Connect AI Provider' }))
    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }))
    await vi.waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('401')
    })
  })
})

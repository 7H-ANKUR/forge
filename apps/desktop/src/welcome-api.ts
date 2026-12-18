/** Operations available to the isolated native welcome renderer. */

import type { AccountView, SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { ProductEventMap } from '@deepseek-ai/dsh-client-product-analytics/types'
import type { DesktopLocale } from './locale.ts'

/** Canonical providers selectable during first-launch FORGE onboarding. */
export type ForgeOnboardingProviderId =
  | 'openai'
  | 'google'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'ollama'
  | 'custom'

/** Preset metadata for one built-in FORGE onboarding provider. */
export interface ForgeOnboardingProviderSpec {
  readonly id: ForgeOnboardingProviderId
  readonly displayName: string
  readonly authLabel: string
  readonly requiresApiKey: boolean
  readonly supportsBaseUrl: boolean
  readonly defaultBaseURL: string
  readonly api: 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai'
  readonly keyRef: string
  readonly defaultModel: string
  readonly description: string
}

/** Supported providers presented on the native FORGE onboarding workflow. */
export const FORGE_ONBOARDING_PROVIDERS: readonly ForgeOnboardingProviderSpec[] = [
  {
    id: 'openai',
    displayName: 'OpenAI',
    authLabel: 'API Key',
    requiresApiKey: true,
    supportsBaseUrl: true,
    defaultBaseURL: 'https://api.openai.com/v1',
    api: 'openai-completions',
    keyRef: 'OPENAI_API_KEY',
    defaultModel: 'gpt-4o',
    description: 'GPT-4o, o3, and OpenAI reasoning models.',
  },
  {
    id: 'google',
    displayName: 'Google Gemini',
    authLabel: 'API Key',
    requiresApiKey: true,
    supportsBaseUrl: true,
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
    api: 'google-generative-ai',
    keyRef: 'GEMINI_API_KEY',
    defaultModel: 'gemini-2.5-flash',
    description: 'Gemini 2.5 Pro and Flash models.',
  },
  {
    id: 'anthropic',
    displayName: 'Anthropic',
    authLabel: 'API Key',
    requiresApiKey: true,
    supportsBaseUrl: true,
    defaultBaseURL: 'https://api.anthropic.com',
    api: 'anthropic-messages',
    keyRef: 'ANTHROPIC_API_KEY',
    defaultModel: 'claude-sonnet-4-20250514',
    description: 'Claude Sonnet and Opus models.',
  },
  {
    id: 'openrouter',
    displayName: 'OpenRouter',
    authLabel: 'API Key',
    requiresApiKey: true,
    supportsBaseUrl: true,
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    api: 'openai-completions',
    keyRef: 'OPENROUTER_API_KEY',
    defaultModel: 'openai/gpt-4o-mini',
    description: 'Unified routing across cloud and open models.',
  },
  {
    id: 'groq',
    displayName: 'Groq',
    authLabel: 'API Key',
    requiresApiKey: true,
    supportsBaseUrl: true,
    defaultBaseURL: 'https://api.groq.com/openai/v1',
    api: 'openai-completions',
    keyRef: 'GROQ_API_KEY',
    defaultModel: 'llama-3.3-70b-versatile',
    description: 'Low-latency LPU inference.',
  },
  {
    id: 'ollama',
    displayName: 'Ollama',
    authLabel: 'Local URL',
    requiresApiKey: false,
    supportsBaseUrl: true,
    defaultBaseURL: 'http://127.0.0.1:11434/v1',
    api: 'openai-completions',
    keyRef: 'OLLAMA_API_KEY',
    defaultModel: 'llama3.2',
    description: 'Local open-weights models on your machine.',
  },
  {
    id: 'custom',
    displayName: 'Custom Endpoint',
    authLabel: 'URL + Optional Key',
    requiresApiKey: false,
    supportsBaseUrl: true,
    defaultBaseURL: '',
    api: 'openai-completions',
    keyRef: 'CUSTOM_API_KEY',
    defaultModel: '',
    description: 'Any OpenAI-compatible, Anthropic, or Gemini gateway.',
  },
] as const

/** Private native welcome channels, installed only while its window exists. */
export const WELCOME_IPC = {
  saveApiKey: 'dsh-welcome:save-api-key',
  listProviders: 'dsh-welcome:list-providers',
  testProvider: 'dsh-welcome:test-provider',
  saveProvider: 'dsh-welcome:save-provider',
  analytics: 'dsh-welcome:analytics',
  analyticsEnabled: 'dsh-welcome:analytics-enabled',
  skip: 'dsh-welcome:skip',
  start: 'dsh-welcome:start',
  cancel: 'dsh-welcome:cancel',
  copyLink: 'dsh-welcome:copy-link',
  state: 'dsh-welcome:state',
  takeNotice: 'dsh-welcome:take-notice',
} as const

/** Redacted configuration status for one onboarding provider (never includes secrets). */
export interface WelcomeProviderStatus {
  readonly id: ForgeOnboardingProviderId
  readonly configured: boolean
  readonly maskedKey?: string
  readonly baseURL?: string
  readonly model?: string
}

/** Provider connection test or save request drafted in the Welcome UI. */
export interface WelcomeProviderDraft {
  readonly id: ForgeOnboardingProviderId
  readonly routeId?: string
  readonly displayName?: string
  readonly api?: 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai'
  readonly baseURL?: string
  readonly apiKey?: string
  readonly model?: string
}

/** Discovered model entry from a real connection check. */
export interface WelcomeDiscoveredModel {
  readonly id: string
  readonly name: string
}

/** Outcome of testing a provider endpoint before saving. */
export type WelcomeTestResult =
  | { readonly ok: true; readonly models: readonly WelcomeDiscoveredModel[] }
  | { readonly ok: false; readonly error: string }

/** Credential / provider write outcome with optional safe user-facing error message. */
export type WelcomeSaveResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error?: string }

/** One-time notification retained by the main process until Welcome receives it. */
export type WelcomeNotice = 'session-expired'

type WelcomeEventName = 'auth_page_view' | 'auth_page_click' | 'api_key_save_click'

/** Host-owned operations used by the welcome window. */
export interface WelcomeOperations {
  /** @param eventName - allowed welcome event. @param attributes - approved fields without credentials. */
  analytics?<K extends WelcomeEventName>(eventName: K, attributes: ProductEventMap[K]): Promise<void>
  /** @returns the Host's current effective collection policy. */
  analyticsEnabled(): Promise<boolean>
  /** @returns the pending notification, clearing it before another renderer can receive it. */
  takeNotice(): Promise<WelcomeNotice | undefined>
  /** @returns account state after starting a login attempt. */
  startSignIn(): Promise<AccountView>
  /** @param id - attempt to cancel. @returns the settled state. */
  cancelSignIn(id: SignInAttemptId): Promise<AccountView>
  /** @param id - current waiting attempt whose authorization URL is copied to the system clipboard. */
  copySignInLink(id: SignInAttemptId): Promise<void>
  /** List redacted configuration status of the supported providers. */
  listProviders?(): Promise<readonly WelcomeProviderStatus[]>
  /** Validate draft settings against the live provider endpoint and return discovered models. */
  testProvider?(draft: WelcomeProviderDraft): Promise<WelcomeTestResult>
  /** Save the validated provider configuration, store credentials securely, and enter the workspace. */
  saveProvider?(draft: WelcomeProviderDraft): Promise<WelcomeSaveResult>
  /**
   * Legacy single-provider save kept compatible with existing callers/tests.
   * @param value - validated, trimmed API key.
   */
  saveApiKey(value: string): Promise<WelcomeSaveResult>
  /**
   * Enter the workspace via Explore FORGE without requiring an AI provider.
   * @returns completion after onboarding state records local skip and workspace opens.
   */
  skip(): Promise<void>
}

/** The renderer receives localized copy, provider setup operations, and safe account snapshots. */
export type WelcomeApi = DesktopLocale & WelcomeOperations & {
  /** @param listener - safe account snapshot recipient. @returns subscription disposer. */
  onAccountState(listener: (state: AccountView) => void): () => void
}

/** Authentication and local initialization facts supplied at cold start or sign-out. */
export interface WelcomeAuthentication {
  readonly loggedIn: boolean
  readonly hasApiKey: boolean
  readonly hasConfiguredProvider?: boolean
  readonly onboardingCompleted?: boolean
}

/**
 * Decide whether startup requires the FORGE welcome window.
 * Local-first: skip when onboarding was already completed/explored, when any
 * provider is configured, or when legacy DeepSeek credentials exist.
 */
export function needsWelcome(authentication: WelcomeAuthentication): boolean {
  if (authentication.onboardingCompleted === true) return false
  if (authentication.hasConfiguredProvider === true) return false
  return !authentication.loggedIn && !authentication.hasApiKey
}

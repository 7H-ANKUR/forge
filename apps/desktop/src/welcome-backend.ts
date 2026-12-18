/** Native welcome operations using the shared Web authentication and RPC APIs. */

import type { ProductEvent } from '@deepseek-ai/dsh-client-product-analytics/types'
import { randomUUID } from 'node:crypto'
import { desktopAccountBackend, type DesktopAccountBackend } from './account-backend.ts'
import {
  FORGE_ONBOARDING_PROVIDERS,
  type WelcomeDiscoveredModel,
  type WelcomeProviderDraft,
  type WelcomeProviderStatus,
  type WelcomeSaveResult,
  type WelcomeTestResult,
} from './welcome-api.ts'

const FORGE_ONBOARDING_ACK_VERSION = 'forge-onboarding-v1'
const ROUTE_ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/** Metadata needed before the native entry or workspace becomes visible. */
export interface WelcomeState {
  readonly loggedIn: boolean
  readonly hasApiKey: boolean
  readonly hasConfiguredProvider: boolean
  readonly onboardingCompleted: boolean
  readonly writable: boolean
  readonly localePreference: string | null
  /** Effective Host theme preference; absent or invalid optional theme settings use system appearance. */
  readonly themePreference: 'light' | 'dark' | 'system'
}

/** Narrow operations available to the native welcome flow. */
export interface DesktopWelcomeBackend {
  /** @returns the current Host policy; every read observes live configuration. */
  analyticsEnabled(): Promise<boolean>
  readonly account: DesktopAccountBackend
  /** @param event - desktop-owned fields. @returns after local Host intake. */
  report(event: ProductEvent): Promise<void>
  /** @returns Configured-provider presence, onboarding completion, and shared language/theme preferences. */
  read(): Promise<WelcomeState>
  /** @returns The saved UI language without account or provider requests. */
  readLocalePreference(): Promise<string | null>
  /** List redacted configuration status of the 7 supported onboarding providers. */
  listProviders(): Promise<readonly WelcomeProviderStatus[]>
  /** Attempt a real connection/discovery check against the live provider endpoint. */
  testProvider(draft: WelcomeProviderDraft): Promise<WelcomeTestResult>
  /** Persist provider settings, store API key in OS keyring, and set as default model. */
  saveProvider(draft: WelcomeProviderDraft): Promise<WelcomeSaveResult>
  /** Persist local-first Explore FORGE onboarding completion without requiring a provider. */
  markOnboardingCompleted(): Promise<void>
  /**
   * Legacy single-provider save kept compatible with existing callers/tests.
   * @param apiKey - User-entered official provider key.
   */
  save(apiKey: string): Promise<{ ok: boolean }>
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function deriveKeyRef(routeId: string): string {
  return `${routeId.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`
}

/**
 * Connect the native HTTP client to the Desktop Host; every request sends `cookie` explicitly and uses no cookie jar.
 * @param hostUrl - URL of the running Desktop Host; only its origin is used.
 * @param cookie - Desktop-private authentication header for this owned Host.
 * @param send - HTTP client for Host requests.
 * @returns metadata reads, live connection tests, and write-only credential operations over standard RPC.
 */
export function connectDesktopWelcome(
  hostUrl: string,
  cookie: string,
  send: (input: string, init?: RequestInit) => Promise<Response> = fetch,
): DesktopWelcomeBackend {
  const origin = new URL(hostUrl).origin
  const invokeRaw = async (
    request: { namespace: string; method: string; args: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<{ ok: true; value: unknown } | { ok: false; code?: string; message: string }> => {
    const rpcId = randomUUID()
    const method = `${request.namespace}/${request.method}`
    const response = await send(new URL(`/api/${method}`, origin).href, {
      method: 'POST', redirect: 'error', ...(signal === undefined ? {} : { signal }),
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: request.args } }),
    })
    if (!response.ok) return { ok: false, message: `Desktop Host HTTP ${String(response.status)}` }
    const envelope: unknown = await response.json()
    if (!record(envelope) || envelope.type !== 'server-response' || envelope.rpcId !== rpcId
      || !record(envelope.result)) {
      return { ok: false, message: 'Desktop Host returned an invalid RPC response' }
    }
    if (envelope.result.ok !== true) {
      const err = record(envelope.result.error) ? envelope.result.error : undefined
      return {
        ok: false,
        ...(typeof err?.code === 'string' ? { code: err.code } : {}),
        message: typeof err?.message === 'string' ? err.message : 'Desktop Host RPC failed',
      }
    }
    return { ok: true, value: envelope.result.value }
  }

  const invoke = async (
    request: { namespace: string; method: string; args: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const res = await invokeRaw(request, signal)
    if (!res.ok) throw new Error('desktop welcome: Web RPC failed')
    return res.value
  }

  const account = desktopAccountBackend(origin, invoke, cookie)
  const settingsAndReference = async () => {
    const settings = await invoke({ namespace: 'settings', method: 'describe', args: {} })
    if (!record(settings) || !Array.isArray(settings.namespaces)) throw new Error('desktop welcome: missing settings namespaces')
    const official: unknown = settings.namespaces.find((item: unknown) => record(item) && item.ns === 'llm-deepseek')
    if (official === undefined) return { settings: { namespaces: settings.namespaces }, ref: undefined }
    if (!record(official) || !record(official.value) || typeof official.value.apiKeyEnv !== 'string') {
      throw new Error('desktop welcome: missing official DeepSeek credential reference')
    }
    return { settings: { namespaces: settings.namespaces }, ref: official.value.apiKeyEnv }
  }

  const localePreference = (namespaces: unknown[]): string | null => {
    const locale: unknown = namespaces.find((item: unknown) => record(item) && item.ns === 'locale')
    if (!record(locale) || !record(locale.value)
      || (locale.value.preference !== undefined && typeof locale.value.preference !== 'string')) {
      throw new Error('desktop welcome: invalid locale preference')
    }
    return locale.value.preference ?? null
  }

  const themePreference = (namespaces: unknown[]): WelcomeState['themePreference'] => {
    const theme = namespaces.find(item => record(item) && item.ns === 'ui-theme')
    if (theme === undefined) return 'dark'
    const preference = record(theme) && record(theme.value) ? theme.value.preference : undefined
    if (preference === 'light' || preference === 'dark' || preference === 'system') return preference
    console.warn('desktop appearance: invalid Host theme preference; using dark appearance')
    return 'dark'
  }

  const describeCredentials = async (refs: readonly string[]): Promise<Record<string, unknown>> => {
    const states: Record<string, unknown> = {}
    for (let offset = 0; offset < refs.length; offset += 64) {
      const chunk = refs.slice(offset, offset + 64)
      if (chunk.length === 0) continue
      const batch = await invoke({ namespace: 'credentials', method: 'describe', args: { refs: chunk } })
      if (!record(batch)) throw new Error('desktop welcome: invalid credential metadata')
      Object.assign(states, batch)
    }
    return states
  }

  const read = async (): Promise<WelcomeState> => {
    const { settings, ref } = await settingsAndReference()
    const providers = await invoke({ namespace: 'llm', method: 'listConfigurableProviders', args: {} })
    if (!Array.isArray(providers)) throw new Error('desktop welcome: invalid provider directory')
    const namespaces = settings.namespaces
    const refs = providers.flatMap((provider: unknown) => {
      if (!record(provider) || typeof provider.settingsNs !== 'string' || !Array.isArray(provider.settingsPath)) {
        throw new Error('desktop welcome: invalid provider settings address')
      }
      const namespace: unknown = namespaces.find((item: unknown) => record(item) && item.ns === provider.settingsNs)
      let value: unknown = record(namespace) ? namespace.value : undefined
      for (const key of provider.settingsPath as unknown[]) {
        if (typeof key !== 'string') throw new Error('desktop welcome: invalid provider settings path')
        value = record(value) ? value[key] : undefined
      }
      return record(value) && typeof value.apiKeyEnv === 'string' ? [value.apiKeyEnv] : []
    })
    const piAiNs = namespaces.find((item: unknown) => record(item) && item.ns === 'llm-pi-ai')
    const piAiProviders = record(piAiNs) && record(piAiNs.value) && record(piAiNs.value.providers)
      ? piAiNs.value.providers
      : undefined
    const piAiRefs = piAiProviders === undefined
      ? []
      : Object.values(piAiProviders).flatMap(entry =>
        record(entry) && typeof entry.apiKeyEnv === 'string' && entry.apiKeyEnv.length > 0 ? [entry.apiKeyEnv] : [])
    const hasCustomNoAuthProvider = piAiProviders !== undefined
      && Object.values(piAiProviders).some(entry =>
        record(entry) && typeof entry.baseURL === 'string' && entry.baseURL.length > 0 && entry.apiKeyEnv === undefined)

    const unique = [...new Set([...(ref === undefined ? [] : [ref]), ...refs, ...piAiRefs])]
    const states = await describeCredentials(unique)
    if (ref !== undefined && !record(states[ref])) throw new Error('desktop welcome: missing credential metadata')
    const hasApiKey = Object.values(states).some(value => record(value) && value.configured === true)

    const generalNs = namespaces.find((item: unknown) => record(item) && item.ns === 'ui-settings-general')
    const noticeAck = record(generalNs) && record(generalNs.value) ? generalNs.value.welcomeNoticeVersion : undefined
    const onboardingCompleted = typeof noticeAck === 'string' && noticeAck.length > 0
    const loggedIn = (await account.state()).status === 'credential-stored'
    const hasConfiguredProvider = loggedIn || hasApiKey || hasCustomNoAuthProvider

    return {
      loggedIn,
      hasApiKey,
      hasConfiguredProvider,
      onboardingCompleted,
      writable: ref !== undefined && record(states[ref]) && states[ref].writable === true,
      localePreference: localePreference(namespaces),
      themePreference: themePreference(namespaces),
    }
  }

  const listProviders = async (): Promise<readonly WelcomeProviderStatus[]> => {
    const settings = await invoke({ namespace: 'settings', method: 'describe', args: {} })
    if (!record(settings) || !Array.isArray(settings.namespaces)) return []
    const piAiNs = settings.namespaces.find((item: unknown) => record(item) && item.ns === 'llm-pi-ai')
    const providersObj = record(piAiNs) && record(piAiNs.value) && record(piAiNs.value.providers)
      ? piAiNs.value.providers
      : {}
    const refs = FORGE_ONBOARDING_PROVIDERS.map((spec) => {
      const configuredProfile = record(providersObj[spec.id]) ? providersObj[spec.id] : undefined
      const keyRef = record(configuredProfile) && typeof configuredProfile.apiKeyEnv === 'string'
        ? configuredProfile.apiKeyEnv
        : spec.keyRef
      return keyRef
    })
    const credStates = await describeCredentials([...new Set(refs)])
    return FORGE_ONBOARDING_PROVIDERS.map((spec) => {
      const rawProfile = providersObj[spec.id]
      const profile = record(rawProfile) ? rawProfile : undefined
      const keyRef = profile !== undefined && typeof profile.apiKeyEnv === 'string' ? profile.apiKeyEnv : spec.keyRef
      const credInfo = credStates[keyRef]
      const hasKey = record(credInfo) && credInfo.configured === true
      const masked = record(credInfo) && typeof credInfo.masked === 'string' ? credInfo.masked : undefined
      const baseURL = profile !== undefined && typeof profile.baseURL === 'string' ? profile.baseURL : spec.defaultBaseURL
      const modelsArr = profile !== undefined && Array.isArray(profile.models) ? profile.models : undefined
      const firstModel = modelsArr !== undefined && record(modelsArr[0]) && typeof modelsArr[0].id === 'string'
        ? modelsArr[0].id
        : undefined
      const configured = spec.requiresApiKey ? hasKey : (profile !== undefined && baseURL.length > 0)
      return {
        id: spec.id,
        configured,
        ...(masked === undefined ? {} : { maskedKey: masked }),
        ...(baseURL.length > 0 ? { baseURL } : {}),
        ...(firstModel !== undefined ? { model: firstModel } : {}),
      }
    })
  }

  const testProvider = async (draft: WelcomeProviderDraft): Promise<WelcomeTestResult> => {
    const spec = FORGE_ONBOARDING_PROVIDERS.find(p => p.id === draft.id)
    if (spec === undefined) return { ok: false, error: `Unknown provider "${String(draft.id)}".` }
    const baseURL = (draft.baseURL?.trim() ?? '') || spec.defaultBaseURL
    if (baseURL.length === 0 || !isHttpUrl(baseURL)) {
      return { ok: false, error: 'Enter a valid http:// or https:// Base URL before testing.' }
    }
    const trimmedKey = draft.apiKey?.trim() ?? ''
    if (spec.requiresApiKey && trimmedKey.length === 0) {
      return { ok: false, error: `Enter your ${spec.displayName} API key to test the connection.` }
    }
    const api = draft.api ?? spec.api
    const request: Record<string, unknown> = {
      baseURL,
      api,
      ...(trimmedKey.length > 0 ? { apiKey: trimmedKey } : {}),
    }
    const res = await invokeRaw({
      namespace: 'llm',
      method: 'discoverModels',
      args: { settingsNs: 'llm-pi-ai', request },
    }, AbortSignal.timeout(15_000))
    if (!res.ok) return { ok: false, error: res.message }
    const rawList = Array.isArray(res.value) ? res.value : []
    const models: WelcomeDiscoveredModel[] = rawList.flatMap((entry) => {
      if (!record(entry) || typeof entry.id !== 'string' || entry.id.length === 0) return []
      return [{ id: entry.id, name: typeof entry.name === 'string' && entry.name.length > 0 ? entry.name : entry.id }]
    })
    return { ok: true, models }
  }

  const markOnboardingCompleted = async (): Promise<void> => {
    try {
      await invokeRaw({
        namespace: 'settings',
        method: 'mutate',
        args: {
          ns: 'ui-settings-general',
          ops: [{ kind: 'set', path: ['welcomeNoticeVersion'], value: FORGE_ONBOARDING_ACK_VERSION }],
        },
      })
    } catch {
      // Never block entering the FORGE workspace on read-only profiles.
    }
  }

  const saveProvider = async (draft: WelcomeProviderDraft): Promise<WelcomeSaveResult> => {
    const spec = FORGE_ONBOARDING_PROVIDERS.find(p => p.id === draft.id)
    if (spec === undefined) return { ok: false, error: `Unknown provider "${String(draft.id)}".` }
    const routeId = draft.id === 'custom'
      ? (draft.routeId?.trim().toLowerCase() ?? 'custom')
      : spec.id
    if (!ROUTE_ID_PATTERN.test(routeId)) {
      return { ok: false, error: 'Provider ID must be lowercase alphanumeric/hyphens starting with a letter.' }
    }
    const baseURL = (draft.baseURL?.trim() ?? '') || spec.defaultBaseURL
    if ((draft.id === 'custom' || draft.id === 'ollama') && (baseURL.length === 0 || !isHttpUrl(baseURL))) {
      return { ok: false, error: 'Enter a valid http:// or https:// Base URL.' }
    }
    const trimmedKey = draft.apiKey?.trim() ?? ''
    if (spec.requiresApiKey && trimmedKey.length === 0) {
      return { ok: false, error: `Enter an API key for ${spec.displayName}.` }
    }
    const modelId = (draft.model?.trim() ?? '') || spec.defaultModel
    if (modelId.length === 0) {
      return { ok: false, error: 'Enter or select at least one Model ID.' }
    }
    const keyRef = spec.id === 'custom' ? deriveKeyRef(routeId) : spec.keyRef
    if (trimmedKey.length > 0) {
      const credRes = await invokeRaw({
        namespace: 'credentials',
        method: 'set',
        args: { ref: keyRef, value: trimmedKey },
      })
      if (!credRes.ok) return { ok: false, error: credRes.message }
    }
    const api = draft.api ?? spec.api
    const profileValue: Record<string, unknown> = {
      ...(draft.displayName?.trim() ? { displayName: draft.displayName.trim() } : { displayName: spec.displayName }),
      ...(baseURL.length > 0 && (baseURL !== spec.defaultBaseURL || draft.id === 'ollama' || draft.id === 'custom') ? { baseURL } : {}),
      ...(draft.id === 'ollama' || draft.id === 'custom' ? { api } : {}),
      ...(trimmedKey.length > 0 || spec.requiresApiKey ? { apiKeyEnv: keyRef } : {}),
      ...(draft.id === 'ollama' || draft.id === 'custom'
        ? { models: [{ id: modelId, name: modelId }] }
        : {}),
    }
    const writeProvider = await invokeRaw({
      namespace: 'settings',
      method: 'mutate',
      args: {
        ns: 'llm-pi-ai',
        ops: [{ kind: 'set', path: ['providers', routeId], value: profileValue }],
      },
    })
    if (!writeProvider.ok) return { ok: false, error: writeProvider.message }
    await invokeRaw({
      namespace: 'settings',
      method: 'mutate',
      args: {
        ns: 'agent-default-model',
        ops: [
          { kind: 'set', path: ['provider'], value: routeId },
          { kind: 'set', path: ['model'], value: modelId },
        ],
      },
    })
    await markOnboardingCompleted()
    return { ok: true }
  }

  return {
    account,
    read,
    listProviders,
    testProvider,
    saveProvider,
    markOnboardingCompleted,
    async analyticsEnabled() {
      const enabled = await invoke({ namespace: 'productAnalytics', method: 'enabled', args: {} }, AbortSignal.timeout(1000))
      if (typeof enabled !== 'boolean') throw new Error('desktop analytics: invalid collection policy')
      return enabled
    },
    async report(event) { await invoke({ namespace: 'productAnalytics', method: 'report', args: { event } }, AbortSignal.timeout(1000)) },
    async readLocalePreference() {
      const settings = await invoke({ namespace: 'settings', method: 'describe', args: {} })
      if (!record(settings) || !Array.isArray(settings.namespaces)) throw new Error('desktop welcome: missing settings namespaces')
      return localePreference(settings.namespaces)
    },
    async save(apiKey) {
      if (!/^[\x21-\x7e]+$/.test(apiKey)) return { ok: false }
      try {
        const { ref } = await settingsAndReference()
        if (ref === undefined) return { ok: false }
        await invoke({ namespace: 'credentials', method: 'set', args: { ref, value: apiKey } })
        await markOnboardingCompleted()
        return { ok: true }
      } catch {
        // Provider diagnostics may contain credentials; the native form owns failure copy.
        return { ok: false }
      }
    },
  }
}

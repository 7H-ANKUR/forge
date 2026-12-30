/** Native FORGE local-first welcome & multi-provider onboarding presentation. */
import { useEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import {
  FORGE_ONBOARDING_PROVIDERS,
  type ForgeOnboardingProviderId,
  type WelcomeApi,
  type WelcomeDiscoveredModel,
  type WelcomeProviderStatus,
} from '../welcome-api.ts'

type Page = 'welcome' | 'providers'

interface BannerState {
  kind: 'error' | 'success'
  text: string
}

/**
 * Render the FORGE first-launch welcome flow with official FORGE branding,
 * local-first workspace exploration ("Explore FORGE"), and real provider
 * connection testing across all 7 initial providers.
 */
export function Welcome({ api }: { api: WelcomeApi }) {
  const { messages: m } = api
  const [page, setPage] = useState<Page>('welcome')
  const [statuses, setStatuses] = useState<readonly WelcomeProviderStatus[]>([])
  const [selectedId, setSelectedId] = useState<ForgeOnboardingProviderId>('openai')
  const [routeId, setRouteId] = useState('custom-openai')
  const [displayName] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [baseURL, setBaseURL] = useState('https://api.openai.com/v1')
  const [protocol, setProtocol] = useState<'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai'>('openai-completions')
  const [modelId, setModelId] = useState('gpt-4o')
  const [discoveredModels, setDiscoveredModels] = useState<readonly WelcomeDiscoveredModel[]>([])
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [banner, setBanner] = useState<BannerState | null>(null)
  const mounted = useRef(true)
  const keyInputRef = useRef<HTMLInputElement>(null)

  const selectedSpec = FORGE_ONBOARDING_PROVIDERS.find(p => p.id === selectedId) ?? FORGE_ONBOARDING_PROVIDERS[0]
  const selectedStatus = statuses.find(s => s.id === selectedId)

  useEffect(() => {
    mounted.current = true
    document.documentElement.lang = api.id
    document.title = m.welcomeTitle
    void api.listProviders?.().then((items) => {
      if (mounted.current) setStatuses(items)
    }).catch(() => undefined)
    return () => { mounted.current = false }
  }, [api, m.welcomeTitle])

  function chooseProvider(id: ForgeOnboardingProviderId) {
    const spec = FORGE_ONBOARDING_PROVIDERS.find(p => p.id === id)
    if (spec === undefined) return
    const status = statuses.find(s => s.id === id)
    setSelectedId(id)
    setBaseURL(status?.baseURL ?? spec.defaultBaseURL)
    setProtocol(spec.api)
    setModelId(status?.model ?? spec.defaultModel)
    setApiKey('')
    setDiscoveredModels([])
    setBanner(null)
  }

  async function exploreForge() {
    if (saving || testing) return
    setSaving(true)
    setBanner(null)
    try {
      await api.skip()
    } catch {
      if (mounted.current) setBanner({ kind: 'error', text: m.welcomeContinueFailed })
    } finally {
      if (mounted.current) setSaving(false)
    }
  }

  async function handleTestConnection() {
    if (testing || saving || api.testProvider === undefined) return
    setTesting(true)
    setBanner(null)
    try {
      const result = await api.testProvider({
        id: selectedId,
        ...(selectedId === 'custom' ? { routeId } : {}),
        api: protocol,
        baseURL,
        apiKey,
      })
      if (!mounted.current) return
      if (!result.ok) {
        setBanner({ kind: 'error', text: result.error })
        return
      }
      setDiscoveredModels(result.models)
      const firstModel = result.models[0]
      if (firstModel !== undefined && (!modelId.trim() || result.models.every(item => item.id !== modelId.trim()))) {
        setModelId(firstModel.id)
      }
      setBanner({
        kind: 'success',
        text: result.models.length > 0
          ? `Connected — ${String(result.models.length)} models available.`
          : 'Connected to endpoint. Enter a Model ID below.',
      })
    } catch {
      if (mounted.current) setBanner({ kind: 'error', text: 'Connection check failed.' })
    } finally {
      if (mounted.current) setTesting(false)
    }
  }

  async function handleSaveProvider(event: SyntheticEvent) {
    event.preventDefault()
    if (saving || testing) return
    setSaving(true)
    setBanner(null)
    try {
      if (api.saveProvider !== undefined) {
        const trimmedDisplayName = displayName.trim()
        const res = await api.saveProvider({
          id: selectedId,
          ...(selectedId === 'custom'
            ? { routeId, ...(trimmedDisplayName.length > 0 ? { displayName: trimmedDisplayName } : {}) }
            : {}),
          api: protocol,
          baseURL,
          apiKey,
          model: modelId,
        })
        if (!mounted.current) return
        if (!res.ok) {
          setBanner({ kind: 'error', text: res.error ?? m.welcomeKeyFailed })
          return
        }
        setApiKey('')
      } else {
        const trimmed = apiKey.trim()
        if (trimmed === '') {
          setBanner({ kind: 'error', text: m.welcomeKeyBlank })
          return
        }
        const legacy = await api.saveApiKey(trimmed)
        if (!mounted.current) return
        if (!legacy.ok) {
          setBanner({ kind: 'error', text: m.welcomeKeyFailed })
          return
        }
        setApiKey('')
      }
    } catch {
      if (mounted.current) setBanner({ kind: 'error', text: m.welcomeKeyFailed })
    } finally {
      if (mounted.current) setSaving(false)
    }
  }

  const busy = testing || saving

  return (
    <>
      <header className="titlebar" aria-label="Onboarding progress">
        <div className="step-tabs" role="tablist" aria-label="Onboarding step">
          <button
            type="button"
            role="tab"
            aria-selected={page === 'welcome'}
            className="step-tab"
            data-active={page === 'welcome' ? 'true' : 'false'}
            disabled={busy}
            onClick={() => { setPage('welcome'); setBanner(null) }}
          >
            1. Welcome
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={page === 'providers'}
            className="step-tab"
            data-active={page === 'providers' ? 'true' : 'false'}
            disabled={busy}
            onClick={() => { setPage('providers'); setBanner(null) }}
          >
            2. Connect Provider
          </button>
        </div>
      </header>
      <main className="welcome" aria-labelledby={page === 'welcome' ? 'welcome-heading' : 'providers-heading'}>
        <div className="brand-tile" data-compact={page === 'providers' ? 'true' : 'false'}>
          <img className="brand" src="assets/forge-logo-icon.svg" alt={m.welcomeBrand} width="80" height="80" />
        </div>

        {page === 'welcome' ? (
          <>
            <div id="tagline" className="tagline">
              <h1 id="welcome-heading">Welcome to FORGE</h1>
              <p className="supporting">Your AI. Your Models. Your Workspace.</p>
              <p id="welcome-description" className="description">
                Connect your preferred AI provider and build with the models you choose. No vendor lock-in. Your workspace stays yours.
              </p>
            </div>
            <div id="entry-actions" className="actions">
              <button
                id="connect-provider"
                className="primary"
                type="button"
                disabled={busy}
                onClick={() => { setPage('providers'); setBanner(null); setTimeout(() => keyInputRef.current?.focus(), 0) }}
              >
                Connect AI Provider
              </button>
              <button
                id="explore-forge"
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() => { void exploreForge() }}
              >
                Explore FORGE
              </button>
            </div>
            <div className="reassurance-card" role="note">
              <span className="reassurance-icon" aria-hidden="true">✓</span>
              <span>Files, Terminal, Skills, and Memory work immediately without an account.</span>
            </div>
          </>
        ) : (
          <form id="provider-form" className="provider-panel" noValidate onSubmit={(e) => { void handleSaveProvider(e) }}>
            <h1 id="providers-heading" className="visually-hidden">Connect AI Provider</h1>
            <div className="provider-grid" role="radiogroup" aria-label="AI Providers">
              {FORGE_ONBOARDING_PROVIDERS.map((spec) => {
                const st = statuses.find(s => s.id === spec.id)
                return (
                  <button
                    key={spec.id}
                    type="button"
                    className="provider-card"
                    data-provider={spec.id}
                    data-selected={selectedId === spec.id ? 'true' : 'false'}
                    onClick={() => { chooseProvider(spec.id) }}
                  >
                    <div className="provider-card-header">
                      <span className="provider-card-title">{spec.displayName}</span>
                      {st?.configured
                        ? <span className="provider-badge">Configured</span>
                        : <span className="provider-card-meta">{spec.authLabel}</span>}
                    </div>
                    <span className="provider-card-meta">{spec.description}</span>
                  </button>
                )
              })}
            </div>

            <div className="form-grid">
              {selectedId === 'custom' && (
                <div className="field-row">
                  <div className="field">
                    <label htmlFor="custom-route">Provider ID</label>
                    <input id="custom-route" value={routeId} disabled={busy}
                      onChange={(e) => { setRouteId(e.target.value) }} placeholder="e.g. my-gateway" />
                  </div>
                  <div className="field">
                    <label htmlFor="custom-protocol">API Protocol</label>
                    <select id="custom-protocol" value={protocol} disabled={busy}
                      onChange={(e) => { setProtocol(e.target.value as typeof protocol) }}>
                      <option value="openai-completions">OpenAI Completions</option>
                      <option value="openai-responses">OpenAI Responses</option>
                      <option value="anthropic-messages">Anthropic Messages</option>
                      <option value="google-generative-ai">Google Gemini</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="field-row">
                <div className="field">
                  <label htmlFor="provider-key">
                    API Key {selectedSpec?.requiresApiKey === false ? '(Optional)' : ''}
                  </label>
                  <input
                    ref={keyInputRef}
                    id="provider-key"
                    type="password"
                    autoComplete="new-password"
                    spellCheck={false}
                    disabled={busy}
                    value={apiKey}
                    placeholder={selectedStatus?.maskedKey ?? (selectedSpec?.requiresApiKey === false ? 'Optional for local endpoint' : 'Paste API key')}
                    onChange={(e) => { setApiKey(e.target.value); setBanner(null) }}
                  />
                </div>
                <div className="field">
                  <label htmlFor="provider-url">Base URL</label>
                  <input
                    id="provider-url"
                    type="url"
                    spellCheck={false}
                    disabled={busy}
                    value={baseURL}
                    placeholder={selectedSpec?.defaultBaseURL || 'https://api.example.com/v1'}
                    onChange={(e) => { setBaseURL(e.target.value); setBanner(null) }}
                  />
                </div>
              </div>

              <div className="field-row">
                <div className="field">
                  <label htmlFor="provider-model">Default Model ID</label>
                  {discoveredModels.length > 0 ? (
                    <select id="provider-model" value={modelId} disabled={busy}
                      onChange={(e) => { setModelId(e.target.value) }}>
                      {discoveredModels.map(item => (
                        <option key={item.id} value={item.id}>{item.name || item.id}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id="provider-model"
                      value={modelId}
                      disabled={busy}
                      placeholder={selectedSpec?.defaultModel || 'Enter model id'}
                      onChange={(e) => { setModelId(e.target.value) }}
                    />
                  )}
                </div>
                <div className="field" style={{ justifyContent: 'flex-end' }}>
                  <button
                    id="test-connection"
                    className="secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => { void handleTestConnection() }}
                  >
                    {testing ? 'Testing…' : 'Test Connection'}
                  </button>
                </div>
              </div>

              {banner !== null && (
                <p id="provider-status" className="status-banner" data-kind={banner.kind} role={banner.kind === 'error' ? 'alert' : 'status'}>
                  {banner.text}
                </p>
              )}
            </div>

            <div className="footer-actions">
              <button
                id="back-to-welcome"
                className="ghost-link"
                type="button"
                disabled={busy}
                onClick={() => { setPage('welcome'); setBanner(null) }}
              >
                Back
              </button>
              <div className="actions-row" style={{ width: 'auto' }}>
                <button
                  id="explore-later"
                  className="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => { void exploreForge() }}
                >
                  Explore FORGE
                </button>
                <button
                  id="save-provider"
                  className="primary"
                  type="submit"
                  disabled={busy}
                >
                  {saving ? 'Saving…' : 'Save & Continue'}
                </button>
              </div>
            </div>
          </form>
        )}
      </main>
      <footer className="welcome-footer">
        <span>Local-first runtime · No cloud signup required</span>
        <span>FORGE Desktop</span>
      </footer>
    </>
  )
}

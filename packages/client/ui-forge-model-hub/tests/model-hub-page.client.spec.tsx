// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en } from '../src/client/locales.ts'
import { ModelHubPage } from '../src/client/ModelHubPage.tsx'
import { ForgeModelHubController } from '../src/client/store.ts'

afterEach(() => { cleanup() })

function makeMockRemote() {
  return {
    overview: vi.fn(async () => ({
      ok: true as const,
      value: {
        activeProviders: ['openai'],
        availableModelCount: 2,
        cloudCatalogCount: 13,
        localRuntimeCount: 5,
        routing: {
          mode: 'manual' as const,
          defaultModel: { provider: 'openai', model: 'gpt-4o-mini' },
          lockedModel: null,
          localOnly: false,
          allowCloudFallback: true,
          autoFallback: true,
          fallbackChain: [],
          taskRules: {},
          updatedAt: 1,
        },
        budgetStatus: {
          dailySpentInr: 12.5,
          monthlySpentInr: 120.0,
          dailyPct: 12.5,
          monthlyPct: null,
          level: 'ok' as const,
          actionAtLimit: 'warn' as const,
        },
        usageSummary: {
          usdToInrRate: 84,
          fxSource: 'user-configured',
          totalRequests: 5,
          failedRequests: 0,
          localRequests: 1,
          missingUsageRequests: 0,
          dailyInr: 12.5,
          monthlyInr: 120.0,
          totalInputTokens: 1000,
          totalOutputTokens: 400,
          byProvider: [],
          byModel: [{ key: 'openai/gpt-4o-mini', requests: 4, inputTokens: 900, outputTokens: 350, costInr: 12.5, isLocal: false, missingUsageCount: 0 }],
          recent: [],
        },
        lastDecision: null,
        profileCount: 7,
      },
    })),
    providers: vi.fn(async () => ({
      ok: true as const,
      value: [{
        id: 'openai',
        displayName: 'OpenAI',
        apiFormat: 'openai-completions' as const,
        defaultBaseURL: 'https://api.openai.com/v1',
        keyEnvHint: 'OPENAI_API_KEY',
        requiresApiKey: true,
        docsUrl: 'https://platform.openai.com/docs',
        isLocal: false,
        supportsDiscovery: true,
        description: 'OpenAI models',
      }],
    })),
    localRuntimes: vi.fn(async () => ({
      ok: true as const,
      value: [{
        kind: 'ollama' as const,
        displayName: 'Ollama',
        defaultEndpoint: 'http://127.0.0.1:11434',
        discoveryPath: '/api/tags',
        supportsPull: true,
        supportsDelete: true,
        description: 'Local Ollama runner',
      }],
    })),
    discoverLocal: vi.fn(async () => ({
      ok: true as const,
      value: {
        runtime: 'ollama' as const,
        endpoint: 'http://127.0.0.1:11434',
        reachable: true,
        insecureHttpWarning: false,
        latencyMs: 14,
        models: [{ id: 'qwen2.5-coder:7b', name: 'qwen2.5-coder:7b', runtime: 'ollama' as const, endpoint: 'http://127.0.0.1:11434', contextWindow: null, sizeBytes: null, capabilitySource: 'unknown' as const }],
        error: null,
        checkedAt: 1,
      },
    })),
    listProfiles: vi.fn(async () => ({
      ok: true as const,
      value: [{
        id: 'profile:daily',
        name: 'Daily Coding',
        description: 'Coding profile',
        primary: { provider: 'openai', model: 'gpt-4o-mini' },
        fallback: null,
        routingMode: 'auto' as const,
        temperature: 0.2,
        requireTools: true,
        maxDailyBudgetInr: null,
        updatedAt: 1,
      }],
    })),
    getUsageSummary: vi.fn(async () => ({
      ok: true as const,
      value: {
        usdToInrRate: 84,
        fxSource: 'user-configured',
        totalRequests: 5,
        failedRequests: 0,
        localRequests: 1,
        missingUsageRequests: 0,
        dailyInr: 12.5,
        monthlyInr: 120.0,
        totalInputTokens: 1000,
        totalOutputTokens: 400,
        byProvider: [],
        byModel: [{ key: 'openai/gpt-4o-mini', requests: 4, inputTokens: 900, outputTokens: 350, costInr: 12.5, isLocal: false, missingUsageCount: 0 }],
        recent: [],
      },
    })),
    getBudgets: vi.fn(async () => ({
      ok: true as const,
      value: {
        dailyLimitInr: 100,
        monthlyLimitInr: 1000,
        projectLimitInr: null,
        sessionLimitInr: null,
        warnThresholdPct: 80,
        hardThresholdPct: 100,
        actionAtLimit: 'warn' as const,
        usdToInrRate: 84,
        fxSource: 'user-configured',
        updatedAt: 1,
      },
    })),
    updateRouting: vi.fn(async (patch: Record<string, unknown>) => ({
      ok: true as const,
      value: {
        mode: 'local_first' as const,
        defaultModel: null,
        lockedModel: null,
        localOnly: Boolean(patch['localOnly']),
        allowCloudFallback: true,
        autoFallback: true,
        fallbackChain: [],
        taskRules: {},
        updatedAt: 2,
      },
    })),
    routePreview: vi.fn(async () => ({
      ok: true as const,
      value: {
        requestedProvider: 'openai',
        requestedModel: 'gpt-4o-mini',
        selectedProvider: 'ollama',
        selectedModel: 'qwen2.5-coder:7b',
        mode: 'local_first' as const,
        taskClass: 'debug' as const,
        reason: 'Local-first selected ollama',
        fallbackUsed: false,
        fallbackFrom: null,
        blockedByBudget: false,
        blockedByLocalOnly: false,
        timestamp: 2,
      },
    })),
    updateBudgets: vi.fn(async (patch: Record<string, unknown>) => ({
      ok: true as const,
      value: {
        dailyLimitInr: Number(patch['dailyLimitInr']),
        monthlyLimitInr: 1000,
        projectLimitInr: null,
        sessionLimitInr: null,
        warnThresholdPct: 80,
        hardThresholdPct: 100,
        actionAtLimit: 'block_cloud' as const,
        usdToInrRate: 84,
        fxSource: 'user-configured',
        updatedAt: 2,
      },
    })),
    deleteProfile: vi.fn(async () => ({ ok: true as const, value: true })),
  }
}

describe('ui-forge-model-hub', () => {
  it('renders overview, discovers local Ollama models, saves routing policy, and saves INR budgets', async () => {
    const remote = makeMockRemote()
    const ctx = Object.assign(new Context(), { remote: { forgeModelHub: remote } })
    const controller = new ForgeModelHubController(ctx)
    const snapshot = bindSnapshotSelector(controller.store)
    render(<ModelHubPage controller={controller} useSnapshot={snapshot} t={makeTranslate(en)} />)

    expect(await screen.findByText('₹12.50')).toBeTruthy()

    // Local discovery
    fireEvent.click(screen.getByRole('tab', { name: 'Local Models' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Discover models' }))
    expect(await screen.findByText('qwen2.5-coder:7b')).toBeTruthy()

    // Routing save
    fireEvent.click(screen.getByRole('tab', { name: 'Routing' }))
    fireEvent.change(await screen.findByLabelText(en.modeLabel), { target: { value: 'local_first' } })
    fireEvent.click(screen.getByRole('button', { name: en.saveRouting }))
    await waitFor(() => {
      expect(remote.updateRouting).toHaveBeenCalledWith(expect.objectContaining({ mode: 'local_first' }))
    })
    expect(await screen.findByText(en.routingSaved)).toBeTruthy()

    // Budget save
    fireEvent.click(screen.getByRole('tab', { name: 'Usage & Budgets' }))
    fireEvent.change(await screen.findByLabelText(en.dailyLimitLabel), { target: { value: '250' } })
    fireEvent.click(screen.getByRole('button', { name: en.saveBudgets }))
    await waitFor(() => {
      expect(remote.updateBudgets).toHaveBeenCalledWith(expect.objectContaining({ dailyLimitInr: 250 }))
    })
  })
})

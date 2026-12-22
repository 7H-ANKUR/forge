import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  CodeGraphPanelStore,
  McpPanelStore,
  MemoryPanelStore,
  UsagePanelStore,
} from '../src/client/stores.ts'
import type { ForgeRemoteNamespaces } from '../src/client/remote-types.ts'

describe('FORGE Phase 7.2 — Desktop/Web UI Panels', () => {
  it('uses only existing theme CSS variables with zero hardcoded hex or rgb colors', () => {
    const cssPath = resolve(import.meta.dirname, '../src/client/ForgePanels.module.css')
    const css = readFileSync(cssPath, 'utf8')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/\brgba?\s*\(/)
    expect(css).toContain('var(--dsw-alias-label-primary)')
    expect(css).toContain('var(--dsw-alias-state-business-primary)')
  })

  it('drives CodeGraphPanelStore: architecture, symbols, deps, impact, index jobs, cancel', async () => {
    const remote: ForgeRemoteNamespaces = {
      forgeCodeGraph: {
        startIndex: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: {
            jobId: 'job-1',
            projectId: 'p1',
            projectRoot: '/repo',
            status: 'running' as const,
            phase: 'scanning-and-indexing',
            forceFullReindex: false,
          },
        })),
        cancelIndex: vi.fn(() => Promise.resolve({ ok: true as const, value: { jobId: 'job-1', cancelled: true } })),
        listJobs: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: [{
            jobId: 'job-1',
            projectId: 'p1',
            projectRoot: '/repo',
            status: 'running' as const,
            phase: 'scanning-and-indexing',
            forceFullReindex: false,
          }],
        })),
        architectureSummary: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: { fileCount: 12, symbolCount: 48, relationshipCount: 30 },
        })),
        findSymbols: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: [{
            id: 's1',
            name: 'buildGraph',
            qualifiedName: 'graph.buildGraph',
            symbolType: 'function',
            relativePath: 'src/graph.ts',
            startLine: 10,
            isExported: true,
          }],
        })),
        queryDeps: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: {
            target: 'graph.buildGraph',
            dependencies: [{ nodeId: 'n1', label: 'store.ts', relativePath: 'src/store.ts', relationshipType: 'IMPORTS', edgeOrigin: 'EXTRACTED' }],
            externalModules: ['node:sqlite'],
            truncated: false,
          },
        })),
        queryImpact: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: {
            target: 'graph.buildGraph',
            affectedFiles: ['src/app.ts'],
            affectedTests: ['tests/graph.spec.ts'],
            truncated: false,
          },
        })),
      },
    }

    const store = new CodeGraphPanelStore(() => remote, '/repo')
    await store.load()
    expect(store.store.getSnapshot().architecture?.symbolCount).toBe(48)
    expect(store.store.getSnapshot().symbols[0]?.name).toBe('buildGraph')

    await store.inspectTarget('graph.buildGraph')
    expect(store.store.getSnapshot().impact?.affectedTests).toEqual(['tests/graph.spec.ts'])

    await store.startIndex(false)
    expect(store.store.getSnapshot().notice).toContain('job-1')
    await store.cancelJob('job-1')
    expect(store.store.getSnapshot().notice).toContain('Cancelled job job-1')
  })

  it('drives MemoryPanelStore: search, stale filter, reconcile, and forget', async () => {
    const forget = vi.fn(() => Promise.resolve({ ok: true as const, value: { changed: true } }))
    const remote: ForgeRemoteNamespaces = {
      forgeMemory: {
        stats: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: {
            projectId: 'p1',
            fileCount: 5,
            symbolCount: 20,
            relationshipCount: 10,
            memory: { totalEntries: 2, activeEntries: 1, staleEntries: 1, invalidatedEntries: 0 },
          },
        })),
        search: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: {
            items: [{
              id: 'm1',
              category: 'decision' as const,
              title: 'Use WAL mode',
              content: 'WAL enables concurrency.',
              summary: null,
              confidence: 0.95,
              validityStatus: 'stale',
              updatedAt: 1,
              evidence: [{ sourceType: 'file', sourceRef: 'src/store.ts', excerpt: 'PRAGMA journal_mode=WAL' }],
            }],
          },
        })),
        forget,
        reconcile: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: { checkedEntries: 2, invalidatedDeleted: 1, renamesMigrated: 0 },
        })),
        cleanup: vi.fn(() => Promise.resolve({ ok: true as const, value: { duplicatesMerged: 0, inactivePruned: 0 } })),
      },
    }

    const store = new MemoryPanelStore(() => remote, '/repo')
    store.setCategory('decision')
    await store.load()
    expect(store.store.getSnapshot().stats?.memory.staleEntries).toBe(1)
    expect(store.store.getSnapshot().items[0]?.evidence[0]?.sourceRef).toBe('src/store.ts')

    await store.reconcile()
    expect(store.store.getSnapshot().notice).toContain('1 invalidated')

    await store.forget('m1', 'invalidate')
    expect(forget).toHaveBeenCalledTimes(1)
  })

  it('drives UsagePanelStore: tokens, INR costs, budget thresholds, and saving budgets', async () => {
    const setBudgets = vi.fn(() => Promise.resolve({ ok: true as const, value: { ok: true as const } }))
    const remote: ForgeRemoteNamespaces = {
      forgeUsage: {
        usageSummary: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: {
            totalRequests: 3,
            promptTokens: 1000,
            completionTokens: 500,
            totalTokens: 1500,
            measuredCostInr: 4.5,
            estimatedCostInr: 1.5,
            totalCostInr: 6,
          },
        })),
        usageLog: vi.fn(() => Promise.resolve({ ok: true as const, value: [] })),
        checkBudget: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: {
            blocked: false,
            statuses: [{ scope: 'daily', scopeKey: '2026-12-22', spentInr: 85, limitInr: 100, ratio: 0.85, state: 'warning_80' as const }],
          },
        })),
        setBudgets,
      },
    }

    const store = new UsagePanelStore(() => remote)
    await store.load()
    expect(store.store.getSnapshot().summary?.totalCostInr).toBe(6)
    expect(store.store.getSnapshot().budgetCheck?.statuses[0]?.state).toBe('warning_80')

    store.setDailyLimitInput('250')
    store.setProjectLimitInput('1000')
    await store.saveBudgets()
    expect(setBudgets).toHaveBeenCalledWith({
      dailyLimitInr: 250,
      projectLimitInr: 1000,
      enforceHardLimit: true,
    })
  })

  it('drives McpPanelStore: templates, install, enable/disable, health, remove', async () => {
    const remote: ForgeRemoteNamespaces = {
      forgeMcp: {
        listTemplates: vi.fn(() => Promise.resolve({ ok: true as const, value: [] })),
        searchTemplates: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: [{
            id: 'github',
            displayName: 'GitHub MCP',
            description: 'GitHub API',
            category: 'source-control',
            transport: 'streamable-http' as const,
            permissionLevel: 'workspace-write' as const,
            requiredCredentials: ['GITHUB_TOKEN'],
          }],
        })),
        listServers: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: [{
            projectKey: 'default',
            serverName: 'github',
            scopedName: 'default__github',
            transport: 'streamable-http' as const,
            enabled: true,
            registered: true,
            permissionLevel: 'workspace-write' as const,
            status: { state: 'connected' },
          }],
        })),
        installTemplate: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: {
            projectKey: 'default',
            serverName: 'github',
            scopedName: 'default__github',
            transport: 'streamable-http' as const,
            enabled: true,
            registered: true,
            permissionLevel: 'workspace-write' as const,
            status: { state: 'connected' },
          },
        })),
        setEnabled: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: {
            projectKey: 'default',
            serverName: 'github',
            scopedName: 'default__github',
            transport: 'streamable-http' as const,
            enabled: false,
            registered: false,
            permissionLevel: 'workspace-write' as const,
            status: { state: 'disabled' },
          },
        })),
        restartServer: vi.fn(() => Promise.resolve({ ok: true as const, value: { ok: true as const } })),
        checkHealth: vi.fn(() => Promise.resolve({
          ok: true as const,
          value: { ok: true, toolNames: ['search_code'] },
        })),
        removeServer: vi.fn(() => Promise.resolve({ ok: true as const, value: { ok: true as const } })),
      },
    }

    const store = new McpPanelStore(() => remote, '/repo')
    await store.load()
    expect(store.store.getSnapshot().templates[0]?.id).toBe('github')
    await store.checkHealth('default', 'github')
    expect(store.store.getSnapshot().healthByKey.default__github?.ok).toBe(true)
    await store.toggleServer('default', 'github', false)
    expect(store.store.getSnapshot().notice).toContain('Disabled github')
    await store.removeServer('default', 'github')
    expect(store.store.getSnapshot().notice).toContain('Removed github')
  })
})

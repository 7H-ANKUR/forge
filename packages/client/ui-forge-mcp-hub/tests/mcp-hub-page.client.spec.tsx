// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en } from '../src/client/locales.ts'
import { McpHubPage } from '../src/client/McpHubPage.tsx'
import { ForgeMcpHubController } from '../src/client/store.ts'

afterEach(() => { cleanup() })

function makeMockRemote() {
  return {
    overview: vi.fn(async () => ({
      ok: true as const,
      value: { catalogCount: 1, connectedCount: 1, failedCount: 0, customCount: 1, disabledToolCount: 0, recentActivity: [] },
    })),
    catalogue: vi.fn(async () => ({
      ok: true as const,
      value: [{
        id: 'curated:github',
        serverName: 'github',
        displayName: 'GitHub',
        description: 'Inspect PRs and issues.',
        category: 'source_control' as const,
        publisher: 'GitHub / MCP',
        docsUrl: 'https://github.com/modelcontextprotocol/servers',
        installMethod: 'npx -y @modelcontextprotocol/server-github',
        transport: 'stdio' as const,
        authType: 'access_token' as const,
        authGuide: 'Use GITHUB_TOKEN',
        requiredConfigFields: ['GITHUB_TOKEN'],
        defaultCommand: 'npx',
        defaultArgs: ['-y', '@modelcontextprotocol/server-github'],
        trustLevel: 'verified' as const,
        source: 'curated' as const,
        listingState: 'available' as const,
        supportsTools: true,
        supportsResources: true,
        supportsPrompts: false,
      }],
    })),
    connected: vi.fn(async () => ({
      ok: true as const,
      value: [{
        name: 'custom-http',
        configured: false,
        state: 'connected',
        attempt: null,
        lastError: null,
        transport: 'streamable-http' as const,
        toolCount: 2,
        toolNames: ['search', 'delete_item'],
        projectDisabled: false,
        scope: 'custom' as const,
      }],
    })),
    listToolPermissions: vi.fn(async () => ({
      ok: true as const,
      value: [{
        serverName: 'custom-http',
        toolName: 'delete_item',
        enabled: true,
        riskLevel: 'destructive' as const,
        requireApproval: true,
        updatedAt: 1,
      }],
    })),
    activity: vi.fn(async () => ({
      ok: true as const,
      value: [{ id: 'a1', serverName: 'custom-http', action: 'connect' as const, summary: 'Connected custom-http', level: 'info' as const, timestamp: 1700000000000 }],
    })),
    refreshRegistry: vi.fn(async () => ({
      ok: true as const,
      value: { sourceUrl: 'https://registry.modelcontextprotocol.io', ok: true, importedCount: 10, rejectedCount: 1, error: null, refreshedAt: 1 },
    })),
    addCustomServer: vi.fn(async (input: { serverName: string }) => ({
      ok: true as const,
      value: {
        serverName: input.serverName,
        description: '',
        transport: 'stdio' as const,
        command: 'npx',
        args: [],
        cwd: null,
        url: null,
        envKeys: [],
        headerKeys: [],
        startupTimeoutMs: 30000,
        approvedLocalCommand: true,
        enabled: true,
        updatedAt: 1,
      },
    })),
    probeServer: vi.fn(async () => ({ ok: true as const, value: { ok: true, toolCount: 2, error: null } })),
    restartServer: vi.fn(async () => ({ ok: true as const, value: undefined })),
    disconnectServer: vi.fn(async () => ({ ok: true as const, value: true })),
    removeCustomServer: vi.fn(async () => ({ ok: true as const, value: true })),
    setToolPermission: vi.fn(async () => ({
      ok: true as const,
      value: { serverName: 'custom-http', toolName: 'delete_item', enabled: false, riskLevel: 'destructive' as const, requireApproval: true, updatedAt: 2 },
    })),
  }
}

describe('ui-forge-mcp-hub', () => {
  it('renders Discover catalogue, configures a custom stdio server, checks Connected probe, and toggles Permissions', async () => {
    const remote = makeMockRemote()
    const ctx = Object.assign(new Context(), { remote: { forgeMcpHub: remote } })
    const controller = new ForgeMcpHubController(ctx)
    const snapshot = bindSnapshotSelector(controller.store)
    render(<McpHubPage controller={controller} useSnapshot={snapshot} t={makeTranslate(en)} />)

    expect(await screen.findByText('GitHub')).toBeTruthy()
    expect(screen.getByText('Verified by FORGE')).toBeTruthy()

    // Configure from catalog opens Custom Server pre-filled
    fireEvent.click(screen.getByRole('button', { name: en.configureConnect }))
    expect(await screen.findByText(en.customTitle)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: en.addServerBtn }))
    await waitFor(() => {
      expect(remote.addCustomServer).toHaveBeenCalledWith(expect.objectContaining({
        serverName: 'github',
        approvedLocalCommand: true,
      }))
    })

    // Connected probe
    expect(await screen.findByText('custom-http')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.testConnection }))
    await waitFor(() => {
      expect(remote.probeServer).toHaveBeenCalledWith('custom-http')
    })

    // Permissions toggle
    fireEvent.click(screen.getByRole('tab', { name: 'Permissions' }))
    fireEvent.click(await screen.findByRole('switch', { name: `delete_item ${en.toolEnabled}` }))
    await waitFor(() => {
      expect(remote.setToolPermission).toHaveBeenCalledWith(expect.objectContaining({
        serverName: 'custom-http',
        toolName: 'delete_item',
        enabled: false,
      }))
    })
  })
})

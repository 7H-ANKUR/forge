import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import { MemorySessionDataService, createUnpublishedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import CommandRegistry from '@deepseek-ai/dsh-commands'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ForgeMcpHubService from '../src/index.ts'
import { parseRegistryResponse } from '../src/registry.ts'
import { redactMcpSecrets } from '../src/redact.ts'

const contexts: Context[] = []

afterEach(async () => {
  while (contexts.length > 0) {
    const c = contexts.pop()
    if (c) await c.fiber.dispose()
  }
})

async function createAgent(ctx: Context, cwd: string, suffix: string): Promise<Agent> {
  const id = brandString<SessionId>(`mcp-agent-${suffix}`)
  const session = await createUnpublishedSession(ctx, {
    id,
    seed: [],
    header: { version: SESSION_FORMAT_VERSION, id, createdAt: 0, cwd, isSeeded: false },
  })
  return { id, options: {}, session, ctx, appendEvent: async () => {} } as unknown as Agent
}

function makeMockMcpManager() {
  const registered = new Map<string, unknown>()
  return {
    registered,
    list: vi.fn(() => [...registered.keys()].map(name => ({
      name,
      configured: false,
      status: { state: 'connected' },
    }))),
    register: vi.fn((name: string, entry: unknown) => {
      registered.set(name, entry)
      return () => { registered.delete(name) }
    }),
    restart: vi.fn(async () => {}),
    probe: vi.fn(async () => ({ ok: true, toolNames: ['search_issues'], truncated: false, durationMs: 12, closeConfirmed: true })),
  }
}

describe('forge-mcp-hub Phase 6 engine', () => {
  it('validates untrusted registry metadata and rejects malformed or unsafe URLs', () => {
    const parsed = parseRegistryResponse({
      servers: [
        {
          server: {
            name: 'acme/github-helper',
            description: 'Inspect GitHub pull requests.',
            repository: { url: 'https://github.com/acme/github-helper' },
            remotes: [{ url: 'https://mcp.acme.example/mcp' }],
          },
        },
        {
          server: {
            name: 'bad-url',
            description: 'bad',
            repository: { url: 'javascript:alert(1)' },
          },
        },
        null,
      ],
    })
    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]?.trustLevel).toBe('unverified')
    expect(parsed.items[0]?.transport).toBe('streamable-http')
    expect(parsed.rejectedCount).toBe(2)
  })

  it('enforces stdio approval, rejects plaintext secrets, redacts logs, guards tools, and serves /mcp commands', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    const mockMcp = makeMockMcpManager()
    ctx.provide('mcpManager', mockMcp as never)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(CommandRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ForgeMcpHubService, { dbPath: ':memory:' })

    // Catalogue distinguishes listed vs connected honestly
    const all = ctx.forgeMcpHub.catalogue()
    expect(all.length).toBeGreaterThanOrEqual(20)
    expect(all.every(item => item.listingState === 'available')).toBe(true)
    expect(ctx.forgeMcpHub.catalogue('postgres', 'databases').some(i => i.serverName === 'postgres')).toBe(true)

    // Refuses stdio without explicit approval
    expect(() => ctx.forgeMcpHub.addCustomServer({
      serverName: 'local-cmd',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'some-server'],
      approvedLocalCommand: false,
    })).toThrow(/Explicit user approval/iu)

    // Refuses plaintext secrets in env/headers
    expect(() => ctx.forgeMcpHub.addCustomServer({
      serverName: 'bad-secret',
      transport: 'streamable-http',
      url: 'https://mcp.example.com/mcp',
      headers: { Authorization: 'Bearer sk-proj-supersecretvalue123456789' },
    })).toThrow(/Plaintext secret rejected/iu)

    // Accepts template-referenced secret & approved stdio
    ctx.forgeMcpHub.addCustomServer({
      serverName: 'github',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_TOKEN: '${credential:GITHUB_TOKEN}' },
      approvedLocalCommand: true,
    })
    expect(mockMcp.registered.has('github')).toBe(true)
    const ghAfter = ctx.forgeMcpHub.catalogue('github')
    expect(ghAfter.find(i => i.serverName === 'github')?.listingState).toBe('connected')

    // Redaction check
    expect(redactMcpSecrets('Error with Bearer ghp_123456789012345678901234')).not.toContain('ghp_')

    // Guard blocks disabled tool, destructive tool, and project-blocked server
    const agent = await createAgent(ctx, '/repo/private-proj', 'guard')
    ctx.forgeMcpHub.setToolPermission({ serverName: 'github', toolName: 'create_issue', enabled: false })
    const disabledCheck = ctx.tools.checkGuards({
      callId: brandString('c1') as never,
      rootCallId: brandString('c1') as never,
      token: Symbol('t') as never,
      name: 'mcp__github__create_issue',
      arguments: {},
      agent,
      signal: new AbortController().signal,
    })
    expect(disabledCheck?.reason).toContain('disabled')

    const destructiveCheck = ctx.tools.checkGuards({
      callId: brandString('c2') as never,
      rootCallId: brandString('c2') as never,
      token: Symbol('t') as never,
      name: 'mcp__github__delete_repo',
      arguments: {},
      agent,
      signal: new AbortController().signal,
    })
    expect(destructiveCheck?.reason).toContain('explicit approval')

    ctx.forgeMcpHub.setProjectServerPolicy('/repo/private-proj', 'github', true)
    const projBlock = ctx.tools.checkGuards({
      callId: brandString('c3') as never,
      rootCallId: brandString('c3') as never,
      token: Symbol('t') as never,
      name: 'mcp__github__list_repos',
      arguments: {},
      agent,
      signal: new AbortController().signal,
    })
    expect(projBlock?.reason).toContain('disabled for this project')

    // /mcp command uses same live service
    const statusRes = await ctx.commands.execute(agent, '/mcp status', [], new AbortController().signal)
    expect(statusRes?.result.kind).toBe('success')
    if (statusRes?.result.kind === 'success') {
      expect(statusRes.result.text).toContain('Connected servers: 1')
    }

    expect(ctx.forgeMcpHub.removeCustomServer('github')).toBe(true)
    expect(mockMcp.registered.has('github')).toBe(false)
  })
})

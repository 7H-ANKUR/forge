import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import { MemorySessionDataService, createUnpublishedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import CommandRegistry from '@deepseek-ai/dsh-commands'
import LlmRuntime, { LlmError, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it } from 'vitest'
import ForgeModelHubService from '../src/index.ts'
import { discoverLocalModels } from '../src/local.ts'
import { decideRoute } from '../src/router.ts'
import { ModelHubStore } from '../src/store.ts'

const servers: Server[] = []
const contexts: Context[] = []
const tempDirs: string[] = []

afterEach(async () => {
  while (contexts.length > 0) {
    const c = contexts.pop()
    if (c) await c.fiber.dispose()
  }
  while (servers.length > 0) {
    const s = servers.pop()
    if (s) await new Promise<void>((resolve) => { s.close(() => { resolve() }) })
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()
    if (d) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

function startHttpJson(handler: (url: string) => unknown): Promise<string> {
  return new Promise((resolve) => {
    const srv = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(handler(req.url ?? '/')))
    })
    servers.push(srv)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0
      resolve(`http://127.0.0.1:${port}`)
    })
  })
}

async function createAgent(ctx: Context, suffix: string): Promise<Agent> {
  const id = brandString<SessionId>(`mh-agent-${suffix}`)
  const session = await createUnpublishedSession(ctx, {
    id,
    seed: [],
    header: { version: SESSION_FORMAT_VERSION, id, createdAt: 0, cwd: process.cwd(), isSeeded: false },
  })
  return { id, options: {}, session, ctx, appendEvent: async () => {} } as unknown as Agent
}

describe('forge-model-hub Phase 6 engine', () => {
  it('discovers models from Ollama and OpenAI-compatible local endpoints and warns on non-loopback HTTP', async () => {
    const ollamaUrl = await startHttpJson((url) => {
      if (url === '/api/tags') {
        return { models: [{ name: 'qwen2.5-coder:7b', size: 4_700_000_000 }] }
      }
      return {}
    })
    const lmUrl = await startHttpJson((url) => {
      if (url === '/v1/models') {
        return { data: [{ id: 'llama-3.2-3b-instruct', context_length: 32768 }] }
      }
      return {}
    })

    const ollamaRes = await discoverLocalModels('ollama', ollamaUrl)
    expect(ollamaRes.reachable).toBe(true)
    expect(ollamaRes.insecureHttpWarning).toBe(false)
    expect(ollamaRes.models[0]?.id).toBe('qwen2.5-coder:7b')
    expect(ollamaRes.models[0]?.sizeBytes).toBe(4_700_000_000)

    const lmRes = await discoverLocalModels('lmstudio', lmUrl)
    expect(lmRes.reachable).toBe(true)
    expect(lmRes.models[0]?.id).toBe('llama-3.2-3b-instruct')
    expect(lmRes.models[0]?.contextWindow).toBe(32768)

    const unreachable = await discoverLocalModels('vllm', 'http://192.0.2.1:9999', 400)
    expect(unreachable.reachable).toBe(false)
    expect(unreachable.insecureHttpWarning).toBe(true)
    expect(unreachable.error).toBeTruthy()
  })

  it('routes across manual, auto, budget, local_first, lockedModel, localOnly, and INR budget enforcement', () => {
    const store = new ModelHubStore(':memory:')
    store.updatePricing({ provider: 'openai', model: 'gpt-4o', inputPerMillionUsd: 5, outputPerMillionUsd: 15, source: 'test' })
    store.updatePricing({ provider: 'openai', model: 'gpt-4o-mini', inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6, source: 'test' })
    store.upsertCapability({
      provider: 'ollama',
      model: 'qwen-no-vision',
      isLocal: true,
      chat: true,
      streaming: true,
      toolCalling: true,
      structuredOutput: null,
      vision: false,
      longContext: null,
      reasoning: null,
      embeddings: null,
      contextWindow: 32768,
      maxOutputTokens: null,
      source: 'forge_tested',
    })

    // Manual keeps requested
    const manual = decideRoute(store, { provider: 'openai', model: 'gpt-4o' }, {
      messages: [{ role: 'user', id: 'm1' as never, source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }],
    })
    expect(manual.selectedModel).toBe('gpt-4o')

    // Budget picks cheapest eligible
    store.updateRouting({
      mode: 'budget',
      fallbackChain: [{ provider: 'openai', model: 'gpt-4o-mini' }],
    })
    const budget = decideRoute(store, { provider: 'openai', model: 'gpt-4o' }, {
      messages: [{ role: 'user', id: 'm2' as never, source: { kind: 'user' }, content: [{ type: 'text', text: 'summarize' }] }],
    })
    expect(budget.selectedModel).toBe('gpt-4o-mini')

    // Local-first picks local model when capable, skips non-vision local model for image requests
    store.updateRouting({
      mode: 'local_first',
      allowCloudFallback: true,
      fallbackChain: [{ provider: 'ollama', model: 'qwen-no-vision' }],
    })
    const localText = decideRoute(store, { provider: 'openai', model: 'gpt-4o' }, {
      messages: [{ role: 'user', id: 'm3' as never, source: { kind: 'user' }, content: [{ type: 'text', text: 'fix bug' }] }],
    })
    expect(localText.selectedProvider).toBe('ollama')

    const visionReq = decideRoute(store, { provider: 'openai', model: 'gpt-4o' }, {
      messages: [{
        role: 'user',
        id: 'm4' as never,
        source: { kind: 'user' },
        content: [{ type: 'image', attachment: { id: 'img-1' } as never }],
      }],
    })
    expect(visionReq.selectedProvider).toBe('openai')

    // Local-only blocks cloud when no capable local model exists
    store.updateRouting({ localOnly: true, allowCloudFallback: false })
    const blockedLocalOnly = decideRoute(store, { provider: 'openai', model: 'gpt-4o' }, {
      messages: [{
        role: 'user',
        id: 'm5' as never,
        source: { kind: 'user' },
        content: [{ type: 'image', attachment: { id: 'img-2' } as never }],
      }],
    })
    expect(blockedLocalOnly.blockedByLocalOnly).toBe(true)

    // Locked model overrides mode
    store.updateRouting({ localOnly: false, lockedModel: { provider: 'anthropic', model: 'claude-sonnet-4' } })
    const locked = decideRoute(store, { provider: 'openai', model: 'gpt-4o' }, {
      messages: [{ role: 'user', id: 'm6' as never, source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }],
    })
    expect(locked.selectedProvider).toBe('anthropic')

    // Hard INR budget blocks cloud calls
    store.updateRouting({ lockedModel: null, mode: 'manual', fallbackChain: [] })
    store.updateBudgets({ dailyLimitInr: 10, usdToInrRate: 84, actionAtLimit: 'block_cloud' })
    store.recordUsage({
      provider: 'openai',
      model: 'gpt-4o',
      inputTokens: 100_000,
      outputTokens: 100_000,
      cachedTokens: null,
      reasoningTokens: null,
      durationMs: 120,
      success: true,
      routingMode: 'manual',
    })
    const blockedBudget = decideRoute(store, { provider: 'openai', model: 'gpt-4o' }, {
      messages: [{ role: 'user', id: 'm7' as never, source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }],
    })
    expect(blockedBudget.blockedByBudget).toBe(true)
    store.close()
  })

  it('performs pre-chunk fallback on retryable failure, records INR usage, persists across restart, and handles commands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-mh-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'model-hub.sqlite')

    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(CommandRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(ForgeModelHubService, { dbPath })

    ctx.forgeModelHub.updateRouting({
      mode: 'auto',
      autoFallback: true,
      fallbackChain: [{ provider: 'ollama', model: 'llama3.2' }],
    })

    // Intercept at adapter level by wrapping ctx.on('llm/stream') after Hub:
    // fail primary before emitting chunks, succeed on fallback with usage!
    let calls = 0
    ctx.on('llm/stream', (options: GenerateOptions) => {
      calls += 1
      return (async function* (): AsyncIterable<StreamChunk> {
        if (options.provider === 'openai') {
          throw new LlmError('Rate limited', 'RATE_LIMIT', { status: 429 })
        }
        yield { type: 'text-delta', index: 0, text: 'hello from local fallback' }
        yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 30 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    })

    const collected: StreamChunk[] = []
    for await (const chunk of ctx.llm.stream({
      provider: 'openai',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', id: 'u1' as never, source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }],
    })) {
      collected.push(chunk)
    }

    expect(calls).toBe(2)
    expect(collected.some(c => c.type === 'text-delta' && c.text.includes('local fallback'))).toBe(true)
    expect(ctx.forgeModelHub.lastDecision()?.fallbackUsed).toBe(true)
    expect(ctx.forgeModelHub.getUsageSummary().localRequests).toBe(1)

    const agent = await createAgent(ctx, 'cmd')
    const res = await ctx.commands.execute(agent, '/routing local_first', [], new AbortController().signal)
    expect(res?.result.kind).toBe('success')

    // Persist across full restart
    await ctx.fiber.dispose()
    const ctx2 = new Context()
    contexts.push(ctx2)
    await ctx2.plugin(LlmRuntime)
    await ctx2.plugin(CommandRegistry)
    await ctx2.plugin(ForgeModelHubService, { dbPath })
    expect(ctx2.forgeModelHub.getRouting().mode).toBe('local_first')
    expect(ctx2.forgeModelHub.getUsageSummary().totalRequests).toBeGreaterThanOrEqual(2)
    expect(ctx2.forgeModelHub.listProfiles().length).toBeGreaterThanOrEqual(7)
  })
})

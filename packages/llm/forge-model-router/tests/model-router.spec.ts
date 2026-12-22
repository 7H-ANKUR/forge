import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, {
  LlmAdapter,
  createUserMessage,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmResolvedModelInfo,
  type StreamChunk,
  type ToolCallId,
} from '@deepseek-ai/dsh-llm'
import { type SessionId } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime, { defineTool } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import ForgeModelRouterService, {
  ForgeModelRouterError,
  SUPPORTED_PROVIDER_FAMILIES,
  classifyTaskPrompt,
  inferProviderKind,
} from '../src/index.ts'

const contextsToDispose: Context[] = []

afterEach(async () => {
  while (contextsToDispose.length > 0) {
    const ctx = contextsToDispose.pop()
    if (ctx) await ctx.fiber.dispose()
  }
})

function makeTextChunks(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function makeToolCallChunks(rawCallId: string, name: string, args: object): StreamChunk[] {
  const callId = brandString<ToolCallId>(rawCallId)
  const argumentsJson = JSON.stringify(args)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: callId, name, argumentsDelta: argumentsJson },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name, arguments: argumentsJson } },
    { type: 'usage', usage: { inputTokens: 10, outputTokens: 6 } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

class FakeProviderAdapter extends LlmAdapter {
  readonly calls: GenerateOptions[] = []

  constructor(
    private readonly catalog: readonly LlmModelInfo[],
    private readonly resolvedByModel: Readonly<Record<string, LlmResolvedModelInfo>>,
    private readonly scripts: StreamChunk[][],
  ) {
    super()
  }

  override listModels(_provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve(this.catalog)
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve(this.resolvedByModel[model] ?? { provider, id: model, name: model })
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options)
    const chunks = this.scripts.shift()
    if (!chunks) throw new Error(`Script exhausted for ${options.provider}/${options.model}`)
    for (const chunk of chunks) yield chunk
  }
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolveDone) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        resolveDone()
      }
    })
  })
}

async function createRouterContext(): Promise<Context> {
  const ctx = new Context()
  contextsToDispose.push(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(ForgeModelRouterService, {
    baseCooldownMs: 10_000,
    maxCooldownMs: 60_000,
    authCooldownMs: 120_000,
  })
  return ctx
}

describe('FORGE Phase 6A — Capability-Aware Model Router', () => {
  it('classifies all eight task classes and supports all eight provider families without hardcoded pricing', () => {
    expect(classifyTaskPrompt('Debug the failing login test stack trace')).toBe('debugging')
    expect(classifyTaskPrompt('Review this pull request diff for code smells')).toBe('code_review')
    expect(classifyTaskPrompt('Prove algorithmic complexity and formal trade-offs')).toBe('complex_reasoning')
    expect(classifyTaskPrompt('Create an architecture roadmap and migration plan')).toBe('planning')
    expect(classifyTaskPrompt('Write JSDoc and README documentation guide')).toBe('documentation')
    expect(classifyTaskPrompt('Research and benchmark alternative parsers')).toBe('research')
    expect(classifyTaskPrompt('Run command to compile and execute tests')).toBe('tool_execution')
    expect(classifyTaskPrompt('Implement a new parser helper function')).toBe('code_generation')

    const kinds = ['openai', 'gemini', 'anthropic', 'openrouter', 'groq', 'ollama', 'xai', 'custom'] as const
    for (const kind of kinds) {
      expect(SUPPORTED_PROVIDER_FAMILIES[kind].kind).toBe(kind)
      // Verify protocol metadata carries zero hardcoded pricing fields
      expect('pricePerMillion' in SUPPORTED_PROVIDER_FAMILIES[kind]).toBe(false)
    }

    expect(inferProviderKind('openai')).toBe('openai')
    expect(inferProviderKind('google-gemini')).toBe('gemini')
    expect(inferProviderKind('anthropic')).toBe('anthropic')
    expect(inferProviderKind('openrouter')).toBe('openrouter')
    expect(inferProviderKind('groq')).toBe('groq')
    expect(inferProviderKind('ollama-local')).toBe('ollama')
    expect(inferProviderKind('xai')).toBe('xai')
    expect(inferProviderKind('my-vllm-gateway')).toBe('custom')
  })

  it('syncs dynamic model capabilities from ctx.llm while preserving explicit overrides', async () => {
    const ctx = await createRouterContext()
    const adapter = new FakeProviderAdapter(
      [
        {
          provider: 'gemini',
          id: 'gemini-vision',
          name: 'Gemini Vision',
          inputModalities: ['text', 'image'],
        },
        {
          provider: 'gemini',
          id: 'gemini-text',
          name: 'Gemini Text',
          inputModalities: ['text'],
        },
      ],
      {
        'gemini-vision': {
          provider: 'gemini',
          id: 'gemini-vision',
          name: 'Gemini Vision',
          inputModalities: ['text', 'image'],
          context: { contextWindow: 1_000_000 },
          defaultMaxTokens: 8192,
        },
        'gemini-text': {
          provider: 'gemini',
          id: 'gemini-text',
          name: 'Gemini Text',
          inputModalities: ['text'],
          context: { contextWindow: 128_000 },
          defaultMaxTokens: 4096,
        },
      },
      [],
    )
    ctx.llm.registerAdapter(['gemini'], adapter)

    // Register explicit override before sync: sync must preserve explicit toolCalling override
    ctx.forgeModelRouter.registerModel({
      provider: 'gemini',
      model: 'gemini-vision',
      source: 'override',
      capabilities: { toolCalling: true, structuredOutput: true },
    })

    const count = await ctx.forgeModelRouter.syncDiscoveredModels(['gemini'])
    expect(count).toBe(2)

    const vis = ctx.forgeModelRouter.registry.get('gemini', 'gemini-vision')
    expect(vis?.capabilities.vision).toBe(true)
    expect(vis?.capabilities.toolCalling).toBe(true)
    expect(vis?.capabilities.structuredOutput).toBe(true)
    expect(vis?.capabilities.contextWindow).toBe(1_000_000)

    const txt = ctx.forgeModelRouter.registry.get('gemini', 'gemini-text')
    expect(txt?.capabilities.vision).toBe(false)
    expect(txt?.capabilities.toolCalling).toBe('unknown')
    expect(txt?.capabilities.contextWindow).toBe(128_000)
  })

  it('never silently falls back to an incapable model and strictly honors explicit user/project overrides', async () => {
    const ctx = await createRouterContext()
    const r = ctx.forgeModelRouter

    // Higher-priority model lacks toolCalling
    r.registerModel({
      provider: 'groq',
      model: 'fast-no-tools',
      priority: 1,
      capabilities: {
        toolCalling: false,
        structuredOutput: true,
        vision: false,
        reasoning: false,
        contextWindow: 32_000,
      },
    })
    // Primary capable model
    r.registerModel({
      provider: 'anthropic',
      model: 'primary-coder',
      priority: 10,
      capabilities: {
        toolCalling: true,
        structuredOutput: true,
        vision: true,
        reasoning: true,
        contextWindow: 200_000,
      },
    })
    // Fallback capable model
    r.registerModel({
      provider: 'openai',
      model: 'fallback-coder',
      priority: 20,
      capabilities: {
        toolCalling: true,
        structuredOutput: true,
        vision: false,
        reasoning: true,
        contextWindow: 128_000,
      },
    })
    // Local Ollama model (local-only, no vision, no tools)
    r.registerModel({
      provider: 'ollama',
      model: 'local-docs',
      priority: 5,
      capabilities: {
        toolCalling: false,
        structuredOutput: false,
        vision: false,
        reasoning: false,
        contextWindow: 16_000,
        localOnly: true,
      },
    })

    // 1. Explicit user model lacking required vision MUST throw CAPABILITY_MISMATCH (no silent swap)
    expect(() =>
      r.route({
        prompt: 'Inspect screenshot UI bug',
        hasImages: true,
        hasTools: true,
        explicitUserModel: { provider: 'openai', model: 'fallback-coder' },
      }),
    ).toThrow(ForgeModelRouterError)

    // 2. Explicit user model that IS capable MUST be honored even if lower priority
    const explicitOk = r.route({
      prompt: 'Implement auth helper',
      hasTools: true,
      explicitUserModel: { provider: 'openai', model: 'fallback-coder' },
    })
    expect(explicitOk.selected).toEqual({ provider: 'openai', model: 'fallback-coder' })
    expect(explicitOk.reason).toBe('explicit_user_model')

    // 3. Project override takes precedence over default routing
    r.setProjectOverride({
      projectKey: 'proj-alpha',
      taskOverrides: {
        documentation: { provider: 'ollama', model: 'local-docs' },
      },
    })
    const docDecision = r.route({
      prompt: 'Write README guide for API',
      projectKey: 'proj-alpha',
    })
    expect(docDecision.selected).toEqual({ provider: 'ollama', model: 'local-docs' })
    expect(docDecision.reason).toBe('project_override')

    // 4. Primary tool-calling model fails with RATE_LIMIT -> MUST skip fast-no-tools and pick fallback-coder!
    const now = 1_760_000_000_000
    const primaryDecision = r.route({
      prompt: 'Debug login error',
      hasTools: true,
      nowMs: now,
    })
    expect(primaryDecision.selected).toEqual({ provider: 'anthropic', model: 'primary-coder' })

    const fallbackDecision = r.selectFallbackAfterError(primaryDecision, 'RATE_LIMIT', { nowMs: now })
    expect(fallbackDecision.selected).toEqual({ provider: 'openai', model: 'fallback-coder' })
    expect(fallbackDecision.reason).toBe('capability_fallback')
    expect(fallbackDecision.rejected.some(x => x.route.model === 'fast-no-tools')).toBe(true)

    // 5. Fallback also fails with QUOTA -> MUST throw NO_CAPABLE_MODEL (never drop toolCalling!)
    expect(() =>
      r.selectFallbackAfterError(fallbackDecision, 'QUOTA', { nowMs: now }),
    ).toThrow(/No available model satisfies/)

    // 6. Auth error puts provider into long unavailable cooldown until reset
    r.recordProviderFailure('custom-gw', 'AUTH', now)
    expect(r.health.isAvailable('custom-gw', now + 60_000)).toBe(false)
    r.recordProviderSuccess('custom-gw', now + 61_000)
    expect(r.health.isAvailable('custom-gw', now + 61_000)).toBe(true)

    // 7. Large context requirement rejects small-window models
    r.health.reset('anthropic')
    r.health.reset('openai')
    const bigCtx = r.route({
      prompt: 'Summarize entire codebase docs',
      estimatedInputTokens: 150_000,
      hasTools: false,
      nowMs: now + 500_000,
    })
    expect(bigCtx.selected).toEqual({ provider: 'anthropic', model: 'primary-coder' })
  })

  it('executes real AgentLoop tool calls through routed primary and capability-verified fallback adapters', async () => {
    const ctx = new Context()
    contextsToDispose.push(ctx)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt, { personaPrefix: 'You are FORGE.' })
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(AgentLoop, {})
    await ctx.plugin(ForgeModelRouterService, { baseCooldownMs: 10_000 })

    let toolInvocations = 0
    ctx.tools.register(defineTool({
      name: 'lookup_version',
      description: 'Return current version label',
      parameters: { pkg: { type: 'string', description: 'Package name', required: true } },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { version: { type: 'string', required: true } },
        },
        render: (_a, v) => [{ type: 'text', text: `version=${v.version}` }],
      },
      execute(args) {
        toolInvocations += 1
        return Promise.resolve({ version: `${args.pkg}@1.0.0` })
      },
    }))

    const primaryAdapter = new FakeProviderAdapter(
      [],
      {},
      [
        makeToolCallChunks('tc-1', 'lookup_version', { pkg: 'forge' }),
        makeTextChunks('Primary answered forge@1.0.0.'),
      ],
    )
    const fallbackAdapter = new FakeProviderAdapter(
      [],
      {},
      [
        makeToolCallChunks('tc-2', 'lookup_version', { pkg: 'router' }),
        makeTextChunks('Fallback answered router@1.0.0.'),
      ],
    )
    ctx.llm.registerAdapter(['openrouter'], primaryAdapter)
    ctx.llm.registerAdapter(['xai'], fallbackAdapter)

    ctx.forgeModelRouter.registerModel({
      provider: 'openrouter',
      model: 'primary-tools',
      priority: 1,
      capabilities: { toolCalling: true, structuredOutput: true, contextWindow: 128_000 },
    })
    ctx.forgeModelRouter.registerModel({
      provider: 'xai',
      model: 'fallback-tools',
      priority: 2,
      capabilities: { toolCalling: true, structuredOutput: true, contextWindow: 128_000 },
    })
    ctx.forgeModelRouter.registerModel({
      provider: 'groq',
      model: 'cheap-text-only',
      priority: 0,
      capabilities: { toolCalling: false, structuredOutput: false, contextWindow: 32_000 },
    })

    // Route #1 -> primary-tools executes a real tool call
    const d1 = ctx.forgeModelRouter.route({ prompt: 'Call tool lookup_version for forge', hasTools: true })
    expect(d1.selected).toEqual({ provider: 'openrouter', model: 'primary-tools' })

    const agent1 = await ctx.agentLoop.create(
      brandString<SessionId>('router-replay-1'),
      { provider: d1.selected.provider, model: d1.selected.model },
    )
    const idle1 = waitForIdle(ctx, agent1)
    agent1.followup(createUserMessage({
      content: [{ type: 'text', text: 'Look up forge version.' }],
      source: { kind: 'user' },
    }))
    await idle1
    expect(primaryAdapter.calls).toHaveLength(2)
    expect(toolInvocations).toBe(1)

    // Route #2 -> simulate RATE_LIMIT on primary; must pick xai/fallback-tools (NOT groq/cheap-text-only)
    const d2 = ctx.forgeModelRouter.selectFallbackAfterError(d1, 'RATE_LIMIT')
    expect(d2.selected).toEqual({ provider: 'xai', model: 'fallback-tools' })

    const agent2 = await ctx.agentLoop.create(
      brandString<SessionId>('router-replay-2'),
      { provider: d2.selected.provider, model: d2.selected.model },
    )
    const idle2 = waitForIdle(ctx, agent2)
    agent2.followup(createUserMessage({
      content: [{ type: 'text', text: 'Look up router version.' }],
      source: { kind: 'user' },
    }))
    await idle2
    expect(fallbackAdapter.calls).toHaveLength(2)
    expect(toolInvocations).toBe(2)
  }, 15_000)
})

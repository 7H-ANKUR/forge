/**
 * Configurable multi-provider model capability registry synced dynamically with `ctx.llm`.
 * Stores protocol metadata only — never hardcodes outdated model pricing or frozen model versions.
 * @module @deepseek-ai/dsh-forge-model-router
 */

import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import type {
  CapabilityFlag,
  ForgeProviderKind,
  ModelCapabilities,
  ModelCapabilityEntry,
  ProviderFamilyDescriptor,
  RegisterModelCapabilityInput,
  TaskRequirements,
} from './types.ts'

/** Protocol metadata for the eight supported FORGE provider families (no hardcoded pricing). */
export const SUPPORTED_PROVIDER_FAMILIES: Readonly<Record<ForgeProviderKind, ProviderFamilyDescriptor>> = {
  openai: {
    kind: 'openai',
    displayName: 'OpenAI',
    defaultProtocol: 'openai-responses',
    requiresApiKey: true,
    localByDefault: false,
  },
  gemini: {
    kind: 'gemini',
    displayName: 'Google Gemini',
    defaultProtocol: 'google-generative-ai',
    requiresApiKey: true,
    localByDefault: false,
  },
  anthropic: {
    kind: 'anthropic',
    displayName: 'Anthropic',
    defaultProtocol: 'anthropic-messages',
    requiresApiKey: true,
    localByDefault: false,
  },
  openrouter: {
    kind: 'openrouter',
    displayName: 'OpenRouter',
    defaultProtocol: 'openai-completions',
    requiresApiKey: true,
    localByDefault: false,
  },
  groq: {
    kind: 'groq',
    displayName: 'Groq',
    defaultProtocol: 'openai-completions',
    requiresApiKey: true,
    localByDefault: false,
  },
  ollama: {
    kind: 'ollama',
    displayName: 'Ollama',
    defaultProtocol: 'openai-completions',
    requiresApiKey: false,
    localByDefault: true,
  },
  xai: {
    kind: 'xai',
    displayName: 'xAI',
    defaultProtocol: 'openai-completions',
    requiresApiKey: true,
    localByDefault: false,
  },
  custom: {
    kind: 'custom',
    displayName: 'Custom OpenAI-Compatible',
    defaultProtocol: 'openai-completions',
    requiresApiKey: false,
    localByDefault: false,
  },
}

/** Infer provider family kind from a configured route id without hardcoding model IDs. */
export function inferProviderKind(providerId: string): ForgeProviderKind {
  const lower = providerId.toLowerCase()
  if (lower.includes('openai')) return 'openai'
  if (lower.includes('gemini') || lower.includes('google')) return 'gemini'
  if (lower.includes('anthropic') || lower.includes('claude')) return 'anthropic'
  if (lower.includes('openrouter')) return 'openrouter'
  if (lower.includes('groq')) return 'groq'
  if (lower.includes('ollama') || lower.includes('local')) return 'ollama'
  if (lower === 'xai' || lower.startsWith('xai-') || lower.includes('grok')) return 'xai'
  return 'custom'
}

function defaultCapabilitiesForKind(kind: ForgeProviderKind): ModelCapabilities {
  return {
    toolCalling: 'unknown',
    structuredOutput: 'unknown',
    vision: 'unknown',
    reasoning: 'unknown',
    streaming: true,
    contextWindow: null,
    maxOutputTokens: null,
    localOnly: SUPPORTED_PROVIDER_FAMILIES[kind].localByDefault,
  }
}

function routeKey(provider: string, model: string): string {
  return `${provider.toLowerCase()}\0${model}`
}

function checkFlag(
  label: string,
  actual: CapabilityFlag,
  required: boolean,
  allowUnknown: boolean,
  reasons: string[],
): void {
  if (!required) return
  if (actual === true) return
  if (actual === 'unknown' && allowUnknown) return
  reasons.push(actual === 'unknown' ? `${label} capability unknown` : `${label} not supported`)
}

/** Check whether a model entry satisfies every required capability. */
export function evaluateCapabilityCompatibility(
  entry: ModelCapabilityEntry,
  requirements: TaskRequirements,
  allowUnknown = false,
): { compatible: boolean; reasons: string[] } {
  const reasons: string[] = []
  if (!entry.enabled) {
    reasons.push('model disabled')
  }
  const caps = entry.capabilities
  checkFlag('toolCalling', caps.toolCalling, requirements.requiresTools, allowUnknown, reasons)
  checkFlag('structuredOutput', caps.structuredOutput, requirements.requiresStructuredOutput, allowUnknown, reasons)
  checkFlag('vision', caps.vision, requirements.requiresVision, allowUnknown, reasons)
  checkFlag('reasoning', caps.reasoning, requirements.requiresReasoning, allowUnknown, reasons)

  if (requirements.localOnly && !caps.localOnly) {
    reasons.push('route is not localOnly')
  }
  if (requirements.minContextTokens > 0) {
    if (caps.contextWindow === null) {
      if (!allowUnknown) {
        reasons.push(`contextWindow unknown (need >= ${requirements.minContextTokens})`)
      }
    } else if (caps.contextWindow < requirements.minContextTokens) {
      reasons.push(`contextWindow ${caps.contextWindow} < required ${requirements.minContextTokens}`)
    }
  }
  return { compatible: reasons.length === 0, reasons }
}

/** Mutable capability registry merging configured metadata, live discovery, and explicit overrides. */
export class ModelCapabilityRegistry {
  private readonly entries = new Map<string, ModelCapabilityEntry>()

  register(input: RegisterModelCapabilityInput): ModelCapabilityEntry {
    const providerKind = input.providerKind ?? inferProviderKind(input.provider)
    const defaults = defaultCapabilitiesForKind(providerKind)
    const key = routeKey(input.provider, input.model)
    const existing = this.entries.get(key)

    // Explicit overrides keep precedence over discovered metadata.
    const mergedCaps: ModelCapabilities = {
      toolCalling: input.capabilities?.toolCalling ?? existing?.capabilities.toolCalling ?? defaults.toolCalling,
      structuredOutput: input.capabilities?.structuredOutput ?? existing?.capabilities.structuredOutput ?? defaults.structuredOutput,
      vision: input.capabilities?.vision ?? existing?.capabilities.vision ?? defaults.vision,
      reasoning: input.capabilities?.reasoning ?? existing?.capabilities.reasoning ?? defaults.reasoning,
      streaming: input.capabilities?.streaming ?? existing?.capabilities.streaming ?? defaults.streaming,
      contextWindow: input.capabilities?.contextWindow ?? existing?.capabilities.contextWindow ?? defaults.contextWindow,
      maxOutputTokens: input.capabilities?.maxOutputTokens ?? existing?.capabilities.maxOutputTokens ?? defaults.maxOutputTokens,
      localOnly: input.capabilities?.localOnly ?? existing?.capabilities.localOnly ?? defaults.localOnly,
    }

    const entry: ModelCapabilityEntry = {
      provider: input.provider,
      model: input.model,
      providerKind,
      displayName: input.displayName ?? existing?.displayName ?? input.model,
      capabilities: mergedCaps,
      enabled: input.enabled ?? existing?.enabled ?? true,
      priority: input.priority ?? existing?.priority ?? 100,
      source: input.source ?? existing?.source ?? 'config',
      tags: input.tags ? [...input.tags] : (existing?.tags ?? []),
    }
    this.entries.set(key, entry)
    return entry
  }

  get(provider: string, model: string): ModelCapabilityEntry | undefined {
    return this.entries.get(routeKey(provider, model))
  }

  list(filter?: { provider?: string; providerKind?: ForgeProviderKind; enabledOnly?: boolean }): ModelCapabilityEntry[] {
    const out: ModelCapabilityEntry[] = []
    for (const entry of this.entries.values()) {
      if (filter?.provider && entry.provider.toLowerCase() !== filter.provider.toLowerCase()) continue
      if (filter?.providerKind && entry.providerKind !== filter.providerKind) continue
      if (filter?.enabledOnly && !entry.enabled) continue
      out.push(entry)
    }
    out.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority
      const pCmp = a.provider.localeCompare(b.provider)
      return pCmp !== 0 ? pCmp : a.model.localeCompare(b.model)
    })
    return out
  }

  remove(provider: string, model: string): boolean {
    return this.entries.delete(routeKey(provider, model))
  }

  /**
   * Synchronize live model metadata from `ctx.llm` (`listModels` + `resolveModelInfo`).
   * Preserves explicit `'override'` / `'config'` capability flags instead of clobbering them.
   */
  async syncFromLlmRuntime(llm: LlmRuntime, providerIds?: readonly string[]): Promise<number> {
    const providers = providerIds ?? llm.listProviders().map(p => p.id)
    let synced = 0
    for (const provider of providers) {
      let models
      try {
        models = await llm.listModels(provider)
      } catch {
        continue
      }
      const kind = inferProviderKind(provider)
      for (const info of models) {
        let resolved
        try {
          resolved = await llm.resolveModelInfo(provider, info.id)
        } catch {
          resolved = undefined
        }
        const existing = this.get(provider, info.id)
        const modalities = resolved?.inputModalities ?? info.inputModalities
        const discoveredVision: CapabilityFlag = modalities
          ? modalities.includes('image')
          : 'unknown'
        const discoveredReasoning: CapabilityFlag = resolved?.reasoning
          ? resolved.reasoning.efforts.length > 0
          : 'unknown'
        const discoveredContext = resolved?.context?.contextWindow ?? null
        const discoveredMaxOut = resolved?.defaultMaxTokens ?? null
        const preserveExplicit = existing?.source === 'override' || existing?.source === 'config'

        this.register({
          provider,
          model: info.id,
          providerKind: kind,
          displayName: info.name || info.id,
          source: preserveExplicit ? existing.source : 'discovered',
          capabilities: {
            toolCalling: preserveExplicit ? existing.capabilities.toolCalling : 'unknown',
            structuredOutput: preserveExplicit ? existing.capabilities.structuredOutput : 'unknown',
            vision: preserveExplicit && existing.capabilities.vision !== 'unknown'
              ? existing.capabilities.vision
              : discoveredVision,
            reasoning: preserveExplicit && existing.capabilities.reasoning !== 'unknown'
              ? existing.capabilities.reasoning
              : discoveredReasoning,
            contextWindow: preserveExplicit && existing.capabilities.contextWindow !== null
              ? existing.capabilities.contextWindow
              : discoveredContext,
            maxOutputTokens: preserveExplicit && existing.capabilities.maxOutputTokens !== null
              ? existing.capabilities.maxOutputTokens
              : discoveredMaxOut,
            localOnly: preserveExplicit
              ? existing.capabilities.localOnly
              : SUPPORTED_PROVIDER_FAMILIES[kind].localByDefault,
          },
        })
        synced += 1
      }
    }
    return synced
  }
}

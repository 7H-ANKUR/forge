/**
 * Intelligent model router integrating with `ctx.llm`'s `llm/stream` waterfall.
 * Respects locked models, local-only privacy policies, capability matching,
 * INR budget enforcement, and safe pre-chunk fallback failover.
 * @module @deepseek-ai/dsh-forge-model-hub
 */

import { LlmError, type GenerateOptions, type StreamChunk, type TokenUsage } from '@deepseek-ai/dsh-llm'
import { isLocalProviderId } from './providers.ts'
import type { ModelHubStore } from './store.ts'
import type {
  ModelCapabilityDto,
  ModelRefDto,
  ModelRoutingConfigDto,
  ModelTaskClass,
  RoutingDecisionDto,
} from './types.ts'

export function classifyTaskFromRequest(options: Pick<GenerateOptions, 'messages' | 'tools' | 'system'>): {
  taskClass: ModelTaskClass
  requiresVision: boolean
  requiresTools: boolean
  estimatedInputChars: number
} {
  let requiresVision = false
  let chars = options.system?.length ?? 0
  let lastUserText = ''

  for (const msg of options.messages) {
    if (typeof msg.content === 'string') {
      const textContent: string = msg.content
      chars += textContent.length
      if (msg.role === 'user') lastUserText = textContent
      continue
    }
    for (const block of msg.content) {
      if (block.type === 'image') requiresVision = true
      if (block.type === 'text') {
        chars += block.text.length
        if (msg.role === 'user') lastUserText = block.text
      }
    }
  }

  const requiresTools = Array.isArray(options.tools) && options.tools.length > 0
  const lower = lastUserText.toLowerCase()

  let taskClass: ModelTaskClass = 'routine'
  if (requiresVision) taskClass = 'vision'
  else if (chars > 60_000) taskClass = 'long_context'
  else if (/\b(debug|bug|error|stack trace|crash|fix.*fail|broken|regression)\b/u.test(lower)) taskClass = 'debug'
  else if (/\b(plan|architect|design|roadmap|strategy|trade-?off)\b/u.test(lower)) taskClass = 'planning'
  else if (/\b(explain|how does|walkthrough|summarize)\b/u.test(lower)) taskClass = 'code_explain'
  else if (requiresTools) taskClass = 'tools'
  else if (lastUserText.length < 140) taskClass = 'simple'

  return { taskClass, requiresVision, requiresTools, estimatedInputChars: chars }
}

function capMatches(
  ref: ModelRefDto,
  caps: readonly ModelCapabilityDto[],
  needs: { requiresVision: boolean; requiresTools: boolean },
): boolean {
  const rec = caps.find(c => c.provider === ref.provider && c.model === ref.model)
  if (!rec) return true
  if (needs.requiresVision && rec.vision === false) return false
  if (needs.requiresTools && rec.toolCalling === false) return false
  return true
}

function modelCostScore(store: ModelHubStore, ref: ModelRefDto): number {
  if (isLocalProviderId(ref.provider)) return 0
  const price = store.getPricing(ref.provider, ref.model)
  if (!price) return Number.POSITIVE_INFINITY
  return price.inputPerMillionUsd + price.outputPerMillionUsd
}

export function decideRoute(
  store: ModelHubStore,
  requested: ModelRefDto,
  options: Pick<GenerateOptions, 'messages' | 'tools' | 'system'>,
): RoutingDecisionDto {
  const routing: ModelRoutingConfigDto = store.getRouting()
  const budgetStatus = store.getBudgetStatus()
  const caps = store.listCapabilities()
  const signals = classifyTaskFromRequest(options)

  const base: Omit<RoutingDecisionDto, 'selectedProvider' | 'selectedModel' | 'reason' | 'blockedByBudget' | 'blockedByLocalOnly'> = {
    requestedProvider: requested.provider,
    requestedModel: requested.model,
    mode: routing.mode,
    taskClass: signals.taskClass,
    fallbackUsed: false,
    fallbackFrom: null,
    timestamp: Date.now(),
  }

  // 1. User-locked model wins unless localOnly forbids it.
  if (routing.lockedModel !== null) {
    if (routing.localOnly && !isLocalProviderId(routing.lockedModel.provider)) {
      return {
        ...base,
        selectedProvider: routing.lockedModel.provider,
        selectedModel: routing.lockedModel.model,
        reason: 'Blocked: local-only policy conflicts with locked cloud model.',
        blockedByBudget: false,
        blockedByLocalOnly: true,
      }
    }
    return {
      ...base,
      selectedProvider: routing.lockedModel.provider,
      selectedModel: routing.lockedModel.model,
      reason: `User locked model ${routing.lockedModel.provider}/${routing.lockedModel.model}.`,
      blockedByBudget: false,
      blockedByLocalOnly: false,
    }
  }

  let selected: ModelRefDto = { ...requested }
  const reasons: string[] = []

  // 2. Determine candidate based on routing mode.
  if (routing.mode === 'manual') {
    reasons.push('Manual mode: using requested model.')
  } else if (routing.mode === 'local_first') {
    const localCandidate = [
      requested,
      ...routing.fallbackChain,
      ...(routing.defaultModel ? [routing.defaultModel] : []),
    ].find(c => isLocalProviderId(c.provider) && capMatches(c, caps, signals))
    if (localCandidate) {
      selected = localCandidate
      reasons.push(`Local-first mode: selected local model ${selected.provider}/${selected.model}.`)
    } else if (routing.localOnly || !routing.allowCloudFallback) {
      return {
        ...base,
        selectedProvider: requested.provider,
        selectedModel: requested.model,
        reason: 'Blocked: no eligible local model available and cloud fallback is disabled.',
        blockedByBudget: false,
        blockedByLocalOnly: true,
      }
    } else {
      reasons.push('Local-first mode: no eligible local model; cloud fallback permitted.')
    }
  } else if (routing.mode === 'budget') {
    const pool = [requested, ...routing.fallbackChain, ...(routing.defaultModel ? [routing.defaultModel] : [])]
      .filter(c => (!routing.localOnly || isLocalProviderId(c.provider)) && capMatches(c, caps, signals))
    pool.sort((a, b) => modelCostScore(store, a) - modelCostScore(store, b))
    if (pool[0]) {
      selected = pool[0]
      reasons.push(`Budget mode: selected lowest-cost eligible model ${selected.provider}/${selected.model}.`)
    }
  } else {
    const taskTarget = routing.taskRules[signals.taskClass]
    if (taskTarget && capMatches(taskTarget, caps, signals) && (!routing.localOnly || isLocalProviderId(taskTarget.provider))) {
      selected = taskTarget
      reasons.push(`Task rule (${signals.taskClass}): selected ${selected.provider}/${selected.model}.`)
    } else if (routing.defaultModel && capMatches(routing.defaultModel, caps, signals)) {
      selected = routing.defaultModel
      reasons.push(`Routing mode (${routing.mode}): selected default ${selected.provider}/${selected.model}.`)
    } else {
      reasons.push(`Routing mode (${routing.mode}): kept requested ${selected.provider}/${selected.model}.`)
    }
  }

  // 3. Enforce local-only privacy boundary.
  if (routing.localOnly && !isLocalProviderId(selected.provider)) {
    const localFallback = routing.fallbackChain.find(c => isLocalProviderId(c.provider) && capMatches(c, caps, signals))
    if (localFallback) {
      selected = localFallback
      reasons.push(`Local-only policy redirected to ${selected.provider}/${selected.model}.`)
    } else {
      return {
        ...base,
        selectedProvider: selected.provider,
        selectedModel: selected.model,
        reason: 'Blocked: local-only policy forbids sending requests to cloud providers.',
        blockedByBudget: false,
        blockedByLocalOnly: true,
      }
    }
  }

  // 4. Enforce INR budget policy at hard threshold.
  if (!isLocalProviderId(selected.provider) && budgetStatus.level === 'limit') {
    if (budgetStatus.actionAtLimit === 'block_cloud') {
      return {
        ...base,
        selectedProvider: selected.provider,
        selectedModel: selected.model,
        reason: `Blocked: INR budget limit reached (₹${budgetStatus.dailySpentInr.toFixed(2)} today).`,
        blockedByBudget: true,
        blockedByLocalOnly: false,
      }
    }
    if (budgetStatus.actionAtLimit === 'prefer_local') {
      const localAlt = routing.fallbackChain.find(c => isLocalProviderId(c.provider) && capMatches(c, caps, signals))
      if (localAlt) {
        selected = localAlt
        reasons.push(`Budget limit reached: switched to local ${selected.provider}/${selected.model}.`)
      } else {
        return {
          ...base,
          selectedProvider: selected.provider,
          selectedModel: selected.model,
          reason: 'Blocked: budget limit reached and no local model is configured in fallback chain.',
          blockedByBudget: true,
          blockedByLocalOnly: false,
        }
      }
    } else if (budgetStatus.actionAtLimit === 'switch_budget') {
      const cheaper = [...routing.fallbackChain]
        .filter(c => (!routing.localOnly || isLocalProviderId(c.provider)) && capMatches(c, caps, signals))
        .sort((a, b) => modelCostScore(store, a) - modelCostScore(store, b))[0]
      if (cheaper && modelCostScore(store, cheaper) < modelCostScore(store, selected)) {
        selected = cheaper
        reasons.push(`Budget limit reached: switched to budget fallback ${selected.provider}/${selected.model}.`)
      } else {
        reasons.push('Budget limit reached (no cheaper eligible fallback found).')
      }
    } else {
      reasons.push(`Warning: INR budget limit reached (₹${budgetStatus.dailySpentInr.toFixed(2)} today).`)
    }
  }

  return {
    ...base,
    selectedProvider: selected.provider,
    selectedModel: selected.model,
    reason: reasons.join(' '),
    blockedByBudget: false,
    blockedByLocalOnly: false,
  }
}

const RETRYABLE_CODES = new Set(['RATE_LIMIT', 'NETWORK', 'TIMEOUT', 'UNAVAILABLE', 'OVERLOADED', 'NO_ADAPTER'])

export function isFallbackEligibleError(err: unknown): boolean {
  if (err instanceof LlmError) {
    return RETRYABLE_CODES.has(err.code)
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()
  return (
    msg.includes('rate limit')
    || msg.includes('429')
    || msg.includes('503')
    || msg.includes('quota')
    || msg.includes('unavailable')
    || msg.includes('timeout')
    || msg.includes('econnrefused')
  )
}

export async function* runWithRouter(params: {
  store: ModelHubStore
  options: GenerateOptions
  invokeTarget: (nextOptions: GenerateOptions) => AsyncIterable<StreamChunk>
  onDecision: (decision: RoutingDecisionDto) => void
  onChanged: () => void
}): AsyncIterable<StreamChunk> {
  const { store, options, invokeTarget, onDecision, onChanged } = params
  const requested: ModelRefDto = { provider: options.provider, model: options.model }
  const initialDecision = decideRoute(store, requested, options)
  onDecision(initialDecision)

  if (initialDecision.blockedByLocalOnly) {
    throw new LlmError(initialDecision.reason, 'INVALID_CONFIG')
  }
  if (initialDecision.blockedByBudget) {
    throw new LlmError(initialDecision.reason, 'QUOTA')
  }

  const routing = store.getRouting()
  const candidates: ModelRefDto[] = [{ provider: initialDecision.selectedProvider, model: initialDecision.selectedModel }]

  const primaryCandidate = candidates[0]
  if (routing.autoFallback && routing.lockedModel === null && primaryCandidate !== undefined) {
    for (const fb of routing.fallbackChain) {
      if (fb.provider === primaryCandidate.provider && fb.model === primaryCandidate.model) continue
      if (routing.localOnly && !isLocalProviderId(fb.provider)) continue
      if (!routing.allowCloudFallback && routing.mode === 'local_first' && !isLocalProviderId(fb.provider)) continue
      candidates.push(fb)
    }
  }

  let lastError: unknown = null
  for (let i = 0; i < candidates.length; i++) {
    const target = candidates[i]
    if (!target) continue
    const isFallback = i > 0
    const started = Date.now()
    let usage: TokenUsage | null = null
    let emittedAny = false

    const nextOptions: GenerateOptions =
      target.provider === options.provider && target.model === options.model
        ? options
        : { ...options, provider: target.provider, model: target.model }

    try {
      for await (const chunk of invokeTarget(nextOptions)) {
        emittedAny = true
        if (chunk.type === 'usage') {
          usage = chunk.usage
        }
        yield chunk
      }

      if (isFallback) {
        onDecision({
          ...initialDecision,
          selectedProvider: target.provider,
          selectedModel: target.model,
          fallbackUsed: true,
          fallbackFrom: candidates[0] ?? null,
          reason: `Fallback succeeded on ${target.provider}/${target.model} after primary failure.`,
          timestamp: Date.now(),
        })
      }

      store.recordUsage({
        provider: target.provider,
        model: target.model,
        inputTokens: usage?.inputTokens ?? null,
        outputTokens: usage?.outputTokens ?? null,
        cachedTokens: usage?.cacheReadTokens ?? null,
        reasoningTokens: usage?.reasoningTokens ?? null,
        durationMs: Date.now() - started,
        success: true,
        routingMode: routing.mode,
        fallbackFrom: isFallback && candidates[0] ? `${candidates[0].provider}/${candidates[0].model}` : null,
      })
      onChanged()
      return
    } catch (err: unknown) {
      lastError = err
      const errCode = err instanceof LlmError ? err.code : 'ERROR'
      store.recordUsage({
        provider: target.provider,
        model: target.model,
        inputTokens: usage?.inputTokens ?? null,
        outputTokens: usage?.outputTokens ?? null,
        cachedTokens: usage?.cacheReadTokens ?? null,
        reasoningTokens: usage?.reasoningTokens ?? null,
        durationMs: Date.now() - started,
        success: false,
        errorCode: errCode,
        routingMode: routing.mode,
        fallbackFrom: isFallback && candidates[0] ? `${candidates[0].provider}/${candidates[0].model}` : null,
      })
      onChanged()

      // Safety rule: never switch models after streaming chunks have already started.
      if (emittedAny || i === candidates.length - 1 || !isFallbackEligibleError(err)) {
        throw err
      }
    }
  }

  if (lastError instanceof Error) throw lastError
  throw new LlmError(typeof lastError === 'string' && lastError.length > 0 ? lastError : 'No eligible model available in routing chain.', 'NO_ADAPTER')
}

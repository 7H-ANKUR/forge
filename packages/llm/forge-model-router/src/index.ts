/**
 * FORGE Capability-Aware Model Router Cordis service (`ctx.forgeModelRouter`).
 *
 * Layers deterministic task classification, dynamic `ctx.llm` model capability discovery,
 * provider health cooldowns, project-level overrides, and non-degrading fallback selection
 * on top of the existing `ctx.llm` / `dsh-llm-pi-ai` provider abstraction.
 *
 * @module @deepseek-ai/dsh-forge-model-router
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-llm'
import {
  ModelCapabilityRegistry,
  SUPPORTED_PROVIDER_FAMILIES,
  evaluateCapabilityCompatibility,
  inferProviderKind,
} from './capability-registry.ts'
import { ForgeModelRouterError, type ForgeModelRouterErrorCode } from './error.ts'
import { ProviderHealthTracker } from './health.ts'
import { ForgeModelRouter } from './router.ts'
import { classifyTaskPrompt, deriveTaskRequirements } from './task-classifier.ts'
import type {
  ForgeTaskClass,
  ModelCapabilityEntry,
  ProjectModelOverride,
  ProviderHealthState,
  RegisterModelCapabilityInput,
  RouteSelectionDecision,
  RouteSelectionRequest,
  RouteTarget,
  RoutingPreferences,
} from './types.ts'

export type * from './types.ts'
export { ForgeModelRouterError, type ForgeModelRouterErrorCode }
export {
  ModelCapabilityRegistry,
  SUPPORTED_PROVIDER_FAMILIES,
  evaluateCapabilityCompatibility,
  inferProviderKind,
}
export { ProviderHealthTracker }
export { ForgeModelRouter }
export { classifyTaskPrompt, deriveTaskRequirements }

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeModelRouter: ForgeModelRouterService
  }
}

/** Plugin configuration for `forge-model-router`. */
export interface Config {
  /** Base cooldown (ms) after a transient provider error (default 15s). */
  baseCooldownMs?: number
  /** Maximum cooldown (ms) for repeated transient errors (default 5m). */
  maxCooldownMs?: number
  /** Cooldown (ms) after auth/credential errors (default 10m). */
  authCooldownMs?: number
  /** Automatically allow unknown capabilities when selecting routes (default false). */
  allowUnknownCapabilities?: boolean
  /** Prefer local-only models when capabilities and health are equal (default false). */
  preferLocal?: boolean
  /** Optional initial user routing preferences. */
  preferences?: RoutingPreferences
}

const ForgeModelRouterConfig: z<Config> = z.object({
  baseCooldownMs: z.number().default(15_000),
  maxCooldownMs: z.number().default(300_000),
  authCooldownMs: z.number().default(600_000),
  allowUnknownCapabilities: z.boolean().default(false),
  preferLocal: z.boolean().default(false),
})

/** Cordis service providing capability-aware multi-model routing over `ctx.llm`. */
export class ForgeModelRouterService extends Service {
  static readonly inject = ['llm'] as const

  static readonly Config = ForgeModelRouterConfig

  readonly registry: ModelCapabilityRegistry
  readonly health: ProviderHealthTracker
  readonly router: ForgeModelRouter

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeModelRouter')
    this.registry = new ModelCapabilityRegistry()
    this.health = new ProviderHealthTracker({
      baseCooldownMs: config.baseCooldownMs,
      maxCooldownMs: config.maxCooldownMs,
      authCooldownMs: config.authCooldownMs,
    })
    this.router = new ForgeModelRouter(this.registry, this.health, {
      ...config.preferences,
      allowUnknownCapabilities: config.allowUnknownCapabilities ?? config.preferences?.allowUnknownCapabilities ?? false,
      preferLocal: config.preferLocal ?? config.preferences?.preferLocal ?? false,
    })
  }

  /** Register or update a model's capability metadata (no hardcoded pricing). */
  registerModel(input: RegisterModelCapabilityInput): ModelCapabilityEntry {
    return this.registry.register(input)
  }

  /** Dynamically discover and merge model metadata from active `ctx.llm` adapters. */
  async syncDiscoveredModels(providerIds?: readonly string[]): Promise<number> {
    return this.registry.syncFromLlmRuntime(this.ctx.llm, providerIds)
  }

  /** Classify a prompt into one of the eight deterministic task classes. */
  classifyTask(prompt: string, options?: { hasTools?: boolean }): ForgeTaskClass {
    return classifyTaskPrompt(prompt, options)
  }

  /** Select a healthy, capability-compatible provider/model route. */
  route(request: RouteSelectionRequest): RouteSelectionDecision {
    return this.router.route(request)
  }

  /** Record a failure and select a strictly capability-compatible fallback model. */
  selectFallbackAfterError(
    previous: RouteSelectionDecision,
    failureCode: string,
    options?: {
      excludeRoutes?: readonly RouteTarget[]
      preferences?: RoutingPreferences
      nowMs?: number
    },
  ): RouteSelectionDecision {
    return this.router.selectFallbackAfterError(previous, failureCode, options)
  }

  /** Configure a project-scoped model override. */
  setProjectOverride(override: ProjectModelOverride): void {
    this.router.setProjectOverride(override)
  }

  /** Record a successful inference call for provider health tracking. */
  recordProviderSuccess(provider: string, nowMs?: number): ProviderHealthState {
    return this.health.recordSuccess(provider, nowMs)
  }

  /** Record a failed inference call with upstream `LlmError` code for cooldowns. */
  recordProviderFailure(provider: string, failureCode: string, nowMs?: number): ProviderHealthState {
    return this.health.recordFailure(provider, failureCode, nowMs)
  }

  /** Inspect current health state for one or all tracked providers. */
  getProviderHealth(provider?: string, nowMs?: number): ProviderHealthState[] {
    if (provider) return [this.health.getState(provider, nowMs)]
    return this.health.listAll(nowMs)
  }

  /** List registered model capability entries. */
  listModels(): ModelCapabilityEntry[] {
    return this.registry.list()
  }
}

export default ForgeModelRouterService

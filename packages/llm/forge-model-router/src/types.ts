/**
 * Pure type contracts for FORGE Phase 6A Capability-Aware Model Router.
 * @module @deepseek-ai/dsh-forge-model-router
 */

/** Supported configurable provider families (via `dsh-llm-pi-ai` and `ctx.llm`). */
export type ForgeProviderKind =
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'openrouter'
  | 'groq'
  | 'ollama'
  | 'xai'
  | 'custom'

/** Deterministic task classes recognized by the router. */
export type ForgeTaskClass =
  | 'code_generation'
  | 'debugging'
  | 'code_review'
  | 'planning'
  | 'research'
  | 'documentation'
  | 'tool_execution'
  | 'complex_reasoning'

/** Concrete provider + model target route. */
export interface RouteTarget {
  readonly provider: string
  readonly model: string
}

/** Tri-state capability flag avoiding silent false assumptions for undiscovered metadata. */
export type CapabilityFlag = boolean | 'unknown'

/** Runtime capabilities for a single configured/discovered model route (zero hardcoded pricing). */
export interface ModelCapabilities {
  toolCalling: CapabilityFlag
  structuredOutput: CapabilityFlag
  vision: CapabilityFlag
  reasoning: CapabilityFlag
  streaming: boolean
  contextWindow: number | null
  maxOutputTokens: number | null
  localOnly: boolean
}

/** Registered model entry combining user config, live discovery, and explicit overrides. */
export interface ModelCapabilityEntry {
  readonly provider: string
  readonly model: string
  readonly providerKind: ForgeProviderKind
  readonly displayName: string
  readonly capabilities: ModelCapabilities
  readonly enabled: boolean
  /** Lower values are preferred when capabilities and health are equal. */
  readonly priority: number
  readonly source: 'config' | 'discovered' | 'override'
  readonly tags: readonly string[]
}

/** Input shape for registering or overriding a provider/model capability entry. */
export interface RegisterModelCapabilityInput {
  provider: string
  model: string
  providerKind?: ForgeProviderKind
  displayName?: string
  capabilities?: Partial<ModelCapabilities>
  enabled?: boolean
  priority?: number
  source?: 'config' | 'discovered' | 'override'
  tags?: readonly string[]
}

/** Provider family descriptor (protocol metadata only; no hardcoded pricing or model versions). */
export interface ProviderFamilyDescriptor {
  readonly kind: ForgeProviderKind
  readonly displayName: string
  readonly defaultProtocol: 'openai-completions' | 'openai-responses' | 'anthropic-messages' | 'google-generative-ai'
  readonly requiresApiKey: boolean
  readonly localByDefault: boolean
}

/** Required capabilities computed for one routing decision. */
export interface TaskRequirements {
  readonly taskClass: ForgeTaskClass
  readonly requiresTools: boolean
  readonly requiresStructuredOutput: boolean
  readonly requiresVision: boolean
  readonly requiresReasoning: boolean
  readonly minContextTokens: number
  readonly localOnly: boolean
}

/** User-defined routing preferences. */
export interface RoutingPreferences {
  readonly preferredModelsByTask?: Partial<Record<ForgeTaskClass, readonly RouteTarget[]>>
  readonly fallbackChain?: readonly RouteTarget[]
  readonly preferLocal?: boolean
  /** When false (default), `'unknown'` capability flags fail closed on required capabilities. */
  readonly allowUnknownCapabilities?: boolean
  readonly defaultRoute?: RouteTarget
}

/** Project-level model override applied strictly inside one project scope. */
export interface ProjectModelOverride {
  readonly projectKey: string
  readonly defaultRoute?: RouteTarget
  readonly lockExplicitModel?: boolean
  readonly taskOverrides?: Partial<Record<ForgeTaskClass, RouteTarget>>
}

/** Live provider availability state tracked from request successes/failures. */
export interface ProviderHealthState {
  readonly provider: string
  readonly status: 'healthy' | 'degraded' | 'unavailable' | 'unknown'
  readonly consecutiveFailures: number
  readonly lastFailureCode: string | null
  readonly lastFailureAt: number | null
  readonly lastSuccessAt: number | null
  readonly cooldownUntil: number | null
}

/** Request payload evaluated by the capability-aware router. */
export interface RouteSelectionRequest {
  readonly prompt: string
  readonly taskClass?: ForgeTaskClass
  /** Explicit user-selected model route (never silently replaced with an incapable model). */
  readonly explicitUserModel?: RouteTarget
  /** Project key for applying project-level model overrides. */
  readonly projectKey?: string
  readonly projectOverride?: ProjectModelOverride
  readonly hasTools?: boolean
  readonly hasImages?: boolean
  readonly expectsStructuredOutput?: boolean
  readonly estimatedInputTokens?: number
  readonly requiredCapabilities?: Partial<TaskRequirements>
  readonly preferences?: RoutingPreferences
  /** Optional routes excluded from selection (e.g. already-failed attempts). */
  readonly excludeRoutes?: readonly RouteTarget[]
  readonly nowMs?: number
}

/** Diagnostic record explaining why a candidate route was rejected. */
export interface RejectedRouteCandidate {
  readonly route: RouteTarget
  readonly reasons: readonly string[]
}

/** Routing outcome explaining chosen target, capabilities, and compatible fallback list. */
export interface RouteSelectionDecision {
  readonly selected: RouteTarget
  readonly reason:
    | 'explicit_user_model'
    | 'project_override'
    | 'user_preference'
    | 'capability_match'
    | 'capability_fallback'
  readonly taskClass: ForgeTaskClass
  readonly requirements: TaskRequirements
  readonly capabilities: ModelCapabilities
  readonly healthStatus: ProviderHealthState['status']
  readonly fallbacks: readonly RouteTarget[]
  readonly rejected: readonly RejectedRouteCandidate[]
}

/**
 * Capability-aware multi-model router enforcing strict non-degrading fallback selection
 * and respecting explicit user-selected models and project-level overrides.
 * @module @deepseek-ai/dsh-forge-model-router
 */

import { evaluateCapabilityCompatibility, type ModelCapabilityRegistry } from './capability-registry.ts'
import { ForgeModelRouterError } from './error.ts'
import type { ProviderHealthTracker } from './health.ts'
import { deriveTaskRequirements } from './task-classifier.ts'
import type {
  ModelCapabilityEntry,
  ProjectModelOverride,
  RejectedRouteCandidate,
  RouteSelectionDecision,
  RouteSelectionRequest,
  RouteTarget,
  RoutingPreferences,
  TaskRequirements,
} from './types.ts'

function targetKey(target: RouteTarget): string {
  return `${target.provider.toLowerCase()}\0${target.model}`
}

function healthRank(status: string): number {
  if (status === 'healthy') return 0
  if (status === 'unknown') return 1
  if (status === 'degraded') return 2
  return 3
}

/** Deterministic capability-aware model router with zero silent downgrades. */
export class ForgeModelRouter {
  private readonly projectOverrides = new Map<string, ProjectModelOverride>()

  constructor(
    private readonly registry: ModelCapabilityRegistry,
    private readonly health: ProviderHealthTracker,
    private defaultPreferences: RoutingPreferences = {},
  ) {}

  setDefaultPreferences(preferences: RoutingPreferences): void {
    this.defaultPreferences = preferences
  }

  setProjectOverride(override: ProjectModelOverride): void {
    this.projectOverrides.set(override.projectKey.trim().toLowerCase(), override)
  }

  getProjectOverride(projectKey: string): ProjectModelOverride | undefined {
    return this.projectOverrides.get(projectKey.trim().toLowerCase())
  }

  clearProjectOverride(projectKey: string): boolean {
    return this.projectOverrides.delete(projectKey.trim().toLowerCase())
  }

  private evaluateCandidate(
    entry: ModelCapabilityEntry,
    requirements: TaskRequirements,
    allowUnknown: boolean,
    excluded: ReadonlySet<string>,
    nowMs: number,
  ): { ok: boolean; reasons: string[]; healthStatus: ReturnType<ProviderHealthTracker['getState']>['status'] } {
    const reasons: string[] = []
    if (excluded.has(targetKey({ provider: entry.provider, model: entry.model }))) {
      reasons.push('excluded by prior attempt')
    }
    const compat = evaluateCapabilityCompatibility(entry, requirements, allowUnknown)
    if (!compat.compatible) {
      reasons.push(...compat.reasons)
    }
    const hState = this.health.getState(entry.provider, nowMs)
    if (!this.health.isAvailable(entry.provider, nowMs)) {
      reasons.push(`provider unavailable (${hState.lastFailureCode ?? 'cooldown'})`)
    }
    return {
      ok: reasons.length === 0,
      reasons,
      healthStatus: hState.status,
    }
  }

  private buildCompatibleFallbacks(
    selected: RouteTarget,
    requirements: TaskRequirements,
    preferences: RoutingPreferences,
    excluded: ReadonlySet<string>,
    nowMs: number,
  ): { fallbacks: RouteTarget[]; rejected: RejectedRouteCandidate[] } {
    const allowUnknown = preferences.allowUnknownCapabilities ?? false
    const preferLocal = preferences.preferLocal ?? false
    const selectedKey = targetKey(selected)

    const fallbacks: RouteTarget[] = []
    const rejected: RejectedRouteCandidate[] = []
    const seen = new Set<string>([selectedKey])

    const orderedCandidates: ModelCapabilityEntry[] = []
    for (const prefTarget of [
      ...(preferences.preferredModelsByTask?.[requirements.taskClass] ?? []),
      ...(preferences.fallbackChain ?? []),
    ]) {
      const entry = this.registry.get(prefTarget.provider, prefTarget.model)
      if (entry && !seen.has(targetKey(prefTarget))) {
        orderedCandidates.push(entry)
        seen.add(targetKey(prefTarget))
      }
    }

    const rest = this.registry.list({ enabledOnly: false }).filter(e => !seen.has(targetKey(e)))
    rest.sort((a, b) => {
      if (preferLocal && a.capabilities.localOnly !== b.capabilities.localOnly) {
        return a.capabilities.localOnly ? -1 : 1
      }
      const ha = healthRank(this.health.getState(a.provider, nowMs).status)
      const hb = healthRank(this.health.getState(b.provider, nowMs).status)
      if (ha !== hb) return ha - hb
      if (a.priority !== b.priority) return a.priority - b.priority
      const pCmp = a.provider.localeCompare(b.provider)
      return pCmp !== 0 ? pCmp : a.model.localeCompare(b.model)
    })
    orderedCandidates.push(...rest)

    for (const candidate of orderedCandidates) {
      const check = this.evaluateCandidate(candidate, requirements, allowUnknown, excluded, nowMs)
      const route: RouteTarget = { provider: candidate.provider, model: candidate.model }
      if (check.ok) {
        fallbacks.push(route)
      } else {
        rejected.push({ route, reasons: check.reasons })
      }
    }

    return { fallbacks, rejected }
  }

  /**
   * Select the best provider/model route satisfying all task requirements.
   * Respects explicit user selection and project overrides; never silently downgrades capabilities.
   */
  route(request: RouteSelectionRequest): RouteSelectionDecision {
    const nowMs = request.nowMs ?? Date.now()
    const preferences: RoutingPreferences = {
      ...this.defaultPreferences,
      ...request.preferences,
      preferredModelsByTask: {
        ...this.defaultPreferences.preferredModelsByTask,
        ...request.preferences?.preferredModelsByTask,
      },
    }
    const allowUnknown = preferences.allowUnknownCapabilities ?? false
    const requirements = deriveTaskRequirements(request)
    const excluded = new Set((request.excludeRoutes ?? []).map(targetKey))
    const rejected: RejectedRouteCandidate[] = []

    const tryPickExplicit = (
      target: RouteTarget,
      reason: 'explicit_user_model' | 'project_override',
      strictLock: boolean,
    ): RouteSelectionDecision | null => {
      const entry = this.registry.get(target.provider, target.model)
      if (!entry) {
        if (strictLock) {
          throw new ForgeModelRouterError(
            'CAPABILITY_MISMATCH',
            `Explicit model "${target.provider}/${target.model}" is not registered in the capability registry`,
          )
        }
        rejected.push({ route: target, reasons: ['not registered'] })
        return null
      }
      const compat = evaluateCapabilityCompatibility(entry, requirements, allowUnknown)
      if (!compat.compatible) {
        throw new ForgeModelRouterError(
          'CAPABILITY_MISMATCH',
          `Selected model "${target.provider}/${target.model}" cannot satisfy task "${requirements.taskClass}": `
          + compat.reasons.join('; '),
        )
      }
      const hState = this.health.getState(entry.provider, nowMs)
      if (excluded.has(targetKey(target)) || !this.health.isAvailable(entry.provider, nowMs)) {
        if (strictLock) {
          throw new ForgeModelRouterError(
            'PROVIDER_UNAVAILABLE',
            `Locked model "${target.provider}/${target.model}" is unavailable (${hState.lastFailureCode ?? 'cooldown'})`,
          )
        }
        rejected.push({ route: target, reasons: [`provider unavailable (${hState.lastFailureCode ?? 'cooldown'})`] })
        return null
      }
      const { fallbacks, rejected: fbRejected } = this.buildCompatibleFallbacks(
        target,
        requirements,
        preferences,
        excluded,
        nowMs,
      )
      return {
        selected: { provider: entry.provider, model: entry.model },
        reason,
        taskClass: requirements.taskClass,
        requirements,
        capabilities: entry.capabilities,
        healthStatus: hState.status,
        fallbacks,
        rejected: [...rejected, ...fbRejected],
      }
    }

    // 1. Explicit user model takes absolute precedence.
    if (request.explicitUserModel) {
      const picked = tryPickExplicit(request.explicitUserModel, 'explicit_user_model', true)
      if (picked) return picked
    }

    // 2. Project-level model override takes second precedence.
    const projOverride = request.projectOverride
      ?? (request.projectKey ? this.getProjectOverride(request.projectKey) : undefined)
    if (projOverride) {
      const taskRoute = projOverride.taskOverrides?.[requirements.taskClass] ?? projOverride.defaultRoute
      if (taskRoute) {
        const picked = tryPickExplicit(taskRoute, 'project_override', Boolean(projOverride.lockExplicitModel))
        if (picked) return picked
      }
    }

    // 3. User-defined per-task preferred models.
    const tried = new Set<string>()
    const tryList = (
      targets: readonly RouteTarget[],
      reason: 'user_preference' | 'capability_fallback',
    ): RouteSelectionDecision | null => {
      for (const target of targets) {
        const key = targetKey(target)
        if (tried.has(key)) continue
        tried.add(key)
        const entry = this.registry.get(target.provider, target.model)
        if (!entry) {
          rejected.push({ route: target, reasons: ['not registered'] })
          continue
        }
        const check = this.evaluateCandidate(entry, requirements, allowUnknown, excluded, nowMs)
        if (!check.ok) {
          rejected.push({ route: target, reasons: check.reasons })
          continue
        }
        const { fallbacks, rejected: fbRejected } = this.buildCompatibleFallbacks(
          target,
          requirements,
          preferences,
          excluded,
          nowMs,
        )
        return {
          selected: { provider: entry.provider, model: entry.model },
          reason,
          taskClass: requirements.taskClass,
          requirements,
          capabilities: entry.capabilities,
          healthStatus: check.healthStatus,
          fallbacks,
          rejected: [...rejected, ...fbRejected],
        }
      }
      return null
    }

    const taskPrefs = preferences.preferredModelsByTask?.[requirements.taskClass] ?? []
    const pickedPref = tryList(taskPrefs, 'user_preference')
    if (pickedPref) return pickedPref

    if (preferences.defaultRoute) {
      const pickedDefault = tryList([preferences.defaultRoute], 'user_preference')
      if (pickedDefault) return pickedDefault
    }

    // 4. Configured fallback chain.
    const pickedChain = tryList(preferences.fallbackChain ?? [], 'capability_fallback')
    if (pickedChain) return pickedChain

    // 5. Any remaining registered healthy, capability-compatible model.
    const preferLocal = preferences.preferLocal ?? false
    const remaining = this.registry.list({ enabledOnly: false })
      .filter(e => !tried.has(targetKey(e)))
      .sort((a, b) => {
        if (preferLocal && a.capabilities.localOnly !== b.capabilities.localOnly) {
          return a.capabilities.localOnly ? -1 : 1
        }
        const ha = healthRank(this.health.getState(a.provider, nowMs).status)
        const hb = healthRank(this.health.getState(b.provider, nowMs).status)
        if (ha !== hb) return ha - hb
        if (a.priority !== b.priority) return a.priority - b.priority
        const pCmp = a.provider.localeCompare(b.provider)
        return pCmp !== 0 ? pCmp : a.model.localeCompare(b.model)
      })

    for (const candidate of remaining) {
      const check = this.evaluateCandidate(candidate, requirements, allowUnknown, excluded, nowMs)
      const route: RouteTarget = { provider: candidate.provider, model: candidate.model }
      if (!check.ok) {
        rejected.push({ route, reasons: check.reasons })
        continue
      }
      const { fallbacks, rejected: fbRejected } = this.buildCompatibleFallbacks(
        route,
        requirements,
        preferences,
        excluded,
        nowMs,
      )
      return {
        selected: route,
        reason: excluded.size > 0 ? 'capability_fallback' : 'capability_match',
        taskClass: requirements.taskClass,
        requirements,
        capabilities: candidate.capabilities,
        healthStatus: check.healthStatus,
        fallbacks,
        rejected: [...rejected, ...fbRejected],
      }
    }

    const summary = rejected.map(r => `${r.route.provider}/${r.route.model}: ${r.reasons.join(', ')}`).join(' | ')
    throw new ForgeModelRouterError(
      'NO_CAPABLE_MODEL',
      `No available model satisfies task "${requirements.taskClass}" requirements`
      + (summary ? ` (rejected: ${summary})` : ' (no models registered)'),
    )
  }

  /**
   * Record a provider failure and select a strictly capability-compatible fallback model.
   * Never drops required capabilities (`toolCalling`, `structuredOutput`, `vision`, `reasoning`, `contextWindow`).
   */
  selectFallbackAfterError(
    previous: RouteSelectionDecision,
    failureCode: string,
    options?: {
      excludeRoutes?: readonly RouteTarget[]
      preferences?: RoutingPreferences
      nowMs?: number
    },
  ): RouteSelectionDecision {
    const nowMs = options?.nowMs ?? Date.now()
    this.health.recordFailure(previous.selected.provider, failureCode, nowMs)
    const excluded: RouteTarget[] = [
      ...(options?.excludeRoutes ?? []),
      previous.selected,
    ]
    return this.route({
      prompt: '',
      taskClass: previous.taskClass,
      requiredCapabilities: previous.requirements,
      preferences: {
        ...this.defaultPreferences,
        ...options?.preferences,
      },
      excludeRoutes: excluded,
      nowMs,
    })
  }
}

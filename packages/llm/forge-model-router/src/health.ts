/**
 * Provider health and availability tracker aligned with upstream `LlmError` failure codes.
 * @module @deepseek-ai/dsh-forge-model-router
 */

import type { ProviderHealthState } from './types.ts'

const AUTH_FAILURE_CODES = new Set([
  'AUTH',
  'INVALID_CREDENTIAL',
  'MISSING_CREDENTIAL',
  'ACCOUNT_SIGN_IN_REQUIRED',
  'ACCOUNT_TOKEN_INVALID',
])

const TRANSIENT_COOLDOWN_CODES = new Set([
  'RATE_LIMIT',
  'QUOTA',
  'ACCOUNT_QUOTA',
  'TIMEOUT',
  'SERVER',
  'TRANSPORT',
  'EMPTY_RESPONSE',
])

export interface HealthTrackerOptions {
  baseCooldownMs?: number | undefined
  maxCooldownMs?: number | undefined
  authCooldownMs?: number | undefined
}

/** Tracks live health, cooldown windows, and failure codes per configured provider route. */
export class ProviderHealthTracker {
  private readonly baseCooldownMs: number
  private readonly maxCooldownMs: number
  private readonly authCooldownMs: number
  private readonly states = new Map<string, ProviderHealthState>()

  constructor(options?: HealthTrackerOptions) {
    this.baseCooldownMs = Math.max(1000, options?.baseCooldownMs ?? 15_000)
    this.maxCooldownMs = Math.max(this.baseCooldownMs, options?.maxCooldownMs ?? 300_000)
    this.authCooldownMs = Math.max(this.baseCooldownMs, options?.authCooldownMs ?? 600_000)
  }

  getState(provider: string, nowMs: number = Date.now()): ProviderHealthState {
    const existing = this.states.get(provider.toLowerCase())
    if (!existing) {
      return {
        provider,
        status: 'unknown',
        consecutiveFailures: 0,
        lastFailureCode: null,
        lastFailureAt: null,
        lastSuccessAt: null,
        cooldownUntil: null,
      }
    }
    if (existing.cooldownUntil !== null && nowMs >= existing.cooldownUntil && existing.status !== 'healthy') {
      return { ...existing, status: 'degraded', cooldownUntil: null }
    }
    return existing
  }

  isAvailable(provider: string, nowMs: number = Date.now()): boolean {
    const state = this.getState(provider, nowMs)
    if (state.cooldownUntil !== null && nowMs < state.cooldownUntil) return false
    return state.status !== 'unavailable' || state.cooldownUntil === null || nowMs >= state.cooldownUntil
  }

  recordSuccess(provider: string, nowMs: number = Date.now()): ProviderHealthState {
    const state: ProviderHealthState = {
      provider,
      status: 'healthy',
      consecutiveFailures: 0,
      lastFailureCode: null,
      lastFailureAt: null,
      lastSuccessAt: nowMs,
      cooldownUntil: null,
    }
    this.states.set(provider.toLowerCase(), state)
    return state
  }

  recordFailure(provider: string, failureCode: string, nowMs: number = Date.now()): ProviderHealthState {
    const key = provider.toLowerCase()
    const prev = this.states.get(key)
    const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1
    const upperCode = failureCode.toUpperCase()

    let cooldownMs = 0
    let status: ProviderHealthState['status'] = 'degraded'
    if (AUTH_FAILURE_CODES.has(upperCode)) {
      cooldownMs = this.authCooldownMs
      status = 'unavailable'
    } else if (TRANSIENT_COOLDOWN_CODES.has(upperCode)) {
      cooldownMs = Math.min(this.maxCooldownMs, this.baseCooldownMs * Math.pow(2, consecutiveFailures - 1))
      status = consecutiveFailures >= 2 || upperCode === 'QUOTA' || upperCode === 'ACCOUNT_QUOTA'
        ? 'unavailable'
        : 'degraded'
    } else {
      cooldownMs = Math.min(this.maxCooldownMs, this.baseCooldownMs)
      status = consecutiveFailures >= 3 ? 'unavailable' : 'degraded'
    }

    const next: ProviderHealthState = {
      provider,
      status,
      consecutiveFailures,
      lastFailureCode: upperCode,
      lastFailureAt: nowMs,
      lastSuccessAt: prev?.lastSuccessAt ?? null,
      cooldownUntil: nowMs + cooldownMs,
    }
    this.states.set(key, next)
    return next
  }

  reset(provider: string): void {
    this.states.delete(provider.toLowerCase())
  }

  listAll(nowMs: number = Date.now()): ProviderHealthState[] {
    return Array.from(this.states.keys()).map(key => this.getState(key, nowMs))
  }
}

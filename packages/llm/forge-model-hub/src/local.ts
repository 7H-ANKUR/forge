/**
 * Live discovery and endpoint probing for local model runtimes (Ollama, LM Studio,
 * vLLM, llama.cpp, and LAN OpenAI-compatible servers). Never downloads models automatically.
 * @module @deepseek-ai/dsh-forge-model-hub
 */

import { LOCAL_RUNTIMES } from './providers.ts'
import type {
  DiscoveredLocalModelDto,
  EndpointTestResultDto,
  LocalDiscoveryResultDto,
  LocalRuntimeKind,
} from './types.ts'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

function normalizeEndpoint(raw: string): { url: URL; insecureHttpWarning: boolean } {
  const trimmed = raw.trim().replace(/\/+$/u, '')
  const url = new URL(trimmed)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported endpoint protocol "${url.protocol}". Use http:// or https://.`)
  }
  const insecureHttpWarning = url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname.toLowerCase())
  return { url, insecureHttpWarning }
}

function buildDiscoveryUrl(base: URL, path: string): string {
  const basePath = base.pathname.replace(/\/+$/u, '')
  if (path === '/v1/models' && basePath.endsWith('/v1')) {
    return `${base.origin}${basePath}/models`
  }
  return `${base.origin}${basePath}${path}`
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return typeof val === 'object' && val !== null ? val as Record<string, unknown> : null
}

function sanitizeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/Bearer\s+[\w.-]+/giu, 'Bearer [REDACTED]')
    .replace(/sk-[\w-]{8,}/giu, '[REDACTED_SECRET]')
    .slice(0, 300)
}

function parseOllamaModels(json: unknown, endpoint: string): DiscoveredLocalModelDto[] {
  const root = asRecord(json)
  if (!root) return []
  const models = root['models']
  if (!Array.isArray(models)) return []
  const out: DiscoveredLocalModelDto[] = []
  for (const rawRow of models) {
    const row = asRecord(rawRow)
    if (!row) continue
    const name = row['name'] ?? row['model']
    if (typeof name !== 'string' || !name.trim()) continue
    const size = row['size']
    out.push({
      id: name.trim(),
      name: name.trim(),
      runtime: 'ollama',
      endpoint,
      contextWindow: null,
      sizeBytes: typeof size === 'number' && Number.isFinite(size) ? size : null,
      capabilitySource: 'unknown',
    })
  }
  return out
}

function parseOpenAiModels(
  json: unknown,
  runtime: LocalRuntimeKind,
  endpoint: string,
): DiscoveredLocalModelDto[] {
  const root = asRecord(json)
  if (!root) return []
  const data = root['data']
  if (!Array.isArray(data)) return []
  const out: DiscoveredLocalModelDto[] = []
  for (const rawRow of data) {
    const row = asRecord(rawRow)
    if (!row) continue
    const id = row['id']
    if (typeof id !== 'string' || !id.trim()) continue
    const ctxLen = row['max_model_len'] ?? row['context_length']
    out.push({
      id: id.trim(),
      name: id.trim(),
      runtime,
      endpoint,
      contextWindow: typeof ctxLen === 'number' && Number.isFinite(ctxLen) ? ctxLen : null,
      sizeBytes: null,
      capabilitySource: typeof ctxLen === 'number' ? 'provider_documented' : 'unknown',
    })
  }
  return out
}

/**
 * Probe one local runtime endpoint and return its live discovered models.
 * Returns an honest unreachable result when the runtime is stopped or times out.
 */
export async function discoverLocalModels(
  runtime: LocalRuntimeKind,
  endpointOverride?: string,
  timeoutMs = 5000,
): Promise<LocalDiscoveryResultDto> {
  const descriptor = LOCAL_RUNTIMES.find(r => r.kind === runtime) ?? LOCAL_RUNTIMES[0]
  if (!descriptor) throw new Error(`Unknown local runtime: ${runtime}`)
  const rawEndpoint = (endpointOverride ?? descriptor.defaultEndpoint).trim().replace(/\/+$/u, '')
  const checkedAt = Date.now()
  let normalized: { url: URL; insecureHttpWarning: boolean }
  try {
    normalized = normalizeEndpoint(rawEndpoint)
  } catch (err: unknown) {
    return {
      runtime,
      endpoint: rawEndpoint,
      reachable: false,
      insecureHttpWarning: false,
      latencyMs: null,
      models: [],
      error: sanitizeError(err),
      checkedAt,
    }
  }

  const targetUrl = buildDiscoveryUrl(normalized.url, descriptor.discoveryPath)
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  const started = Date.now()
  try {
    const res = await fetch(targetUrl, { signal: controller.signal })
    const latencyMs = Date.now() - started
    if (!res.ok) {
      return {
        runtime,
        endpoint: normalized.url.origin + normalized.url.pathname.replace(/\/+$/u, ''),
        reachable: false,
        insecureHttpWarning: normalized.insecureHttpWarning,
        latencyMs,
        models: [],
        error: `HTTP ${res.status} from ${targetUrl}`,
        checkedAt,
      }
    }
    const body: unknown = await res.json()
    const cleanEndpoint = normalized.url.origin + normalized.url.pathname.replace(/\/+$/u, '')
    const models = runtime === 'ollama'
      ? parseOllamaModels(body, cleanEndpoint)
      : parseOpenAiModels(body, runtime, cleanEndpoint)
    return {
      runtime,
      endpoint: cleanEndpoint,
      reachable: true,
      insecureHttpWarning: normalized.insecureHttpWarning,
      latencyMs,
      models,
      error: null,
      checkedAt,
    }
  } catch (err: unknown) {
    return {
      runtime,
      endpoint: normalized.url.origin + normalized.url.pathname.replace(/\/+$/u, ''),
      reachable: false,
      insecureHttpWarning: normalized.insecureHttpWarning,
      latencyMs: Date.now() - started,
      models: [],
      error: sanitizeError(err),
      checkedAt,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Test connectivity to any OpenAI-compatible `/v1/models` endpoint.
 */
export async function testCompatibleEndpoint(
  endpoint: string,
  apiKey?: string,
  timeoutMs = 6000,
): Promise<EndpointTestResultDto> {
  const started = Date.now()
  let normalized: { url: URL; insecureHttpWarning: boolean }
  try {
    normalized = normalizeEndpoint(endpoint)
  } catch (err: unknown) {
    return {
      endpoint: endpoint.trim(),
      ok: false,
      insecureHttpWarning: false,
      latencyMs: Date.now() - started,
      modelCount: 0,
      sampleModels: [],
      error: sanitizeError(err),
    }
  }

  const targetUrl = buildDiscoveryUrl(normalized.url, '/v1/models')
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  const headers: Record<string, string> = {}
  if (apiKey && apiKey.trim()) {
    headers['Authorization'] = `Bearer ${apiKey.trim()}`
  }

  try {
    const res = await fetch(targetUrl, { headers, signal: controller.signal })
    const latencyMs = Date.now() - started
    if (!res.ok) {
      return {
        endpoint: normalized.url.origin + normalized.url.pathname.replace(/\/+$/u, ''),
        ok: false,
        insecureHttpWarning: normalized.insecureHttpWarning,
        latencyMs,
        modelCount: 0,
        sampleModels: [],
        error: `Endpoint returned HTTP ${res.status}`,
      }
    }
    const body: unknown = await res.json()
    const models = parseOpenAiModels(body, 'custom_local', normalized.url.origin)
    return {
      endpoint: normalized.url.origin + normalized.url.pathname.replace(/\/+$/u, ''),
      ok: true,
      insecureHttpWarning: normalized.insecureHttpWarning,
      latencyMs,
      modelCount: models.length,
      sampleModels: models.slice(0, 8).map(m => m.id),
      error: null,
    }
  } catch (err: unknown) {
    return {
      endpoint: normalized.url.origin + normalized.url.pathname.replace(/\/+$/u, ''),
      ok: false,
      insecureHttpWarning: normalized.insecureHttpWarning,
      latencyMs: Date.now() - started,
      modelCount: 0,
      sampleModels: [],
      error: sanitizeError(err),
    }
  } finally {
    clearTimeout(timer)
  }
}

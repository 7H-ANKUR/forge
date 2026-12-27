/**
 * Optional refresh from the Official MCP Registry API.
 * Treats all external records strictly as untrusted metadata — never auto-installs or runs commands.
 * @module @deepseek-ai/dsh-forge-mcp-hub
 */

import type { McpCatalogItemDto, McpCategory } from './types.ts'

export const OFFICIAL_MCP_REGISTRY_URL = 'https://registry.modelcontextprotocol.io/v0/servers?limit=40'

function inferCategory(text: string): McpCategory {
  const lower = text.toLowerCase()
  if (/\b(git|github|gitlab|bitbucket|pr|pull request|repo)\b/u.test(lower)) return 'source_control'
  if (/\b(sql|postgres|mysql|sqlite|mongo|redis|database|supabase)\b/u.test(lower)) return 'databases'
  if (/\b(browser|playwright|puppeteer|scrape|search|web|fetch)\b/u.test(lower)) return 'browser_web'
  if (/\b(slack|notion|linear|jira|discord|drive|docs|sheet|email|calendar)\b/u.test(lower)) return 'productivity'
  if (/\b(docker|k8s|kubernetes|aws|azure|gcp|cloudflare|vercel|terraform)\b/u.test(lower)) return 'cloud_infra'
  if (/\b(file|terminal|shell|test|debug|ci|cd)\b/u.test(lower)) return 'dev_env'
  return 'other'
}

function sanitizeServerName(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9_-]+/gu, '-').replace(/^-+|-+$/gu, '')
  return (cleaned || 'registry-server').slice(0, 32)
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return typeof val === 'object' && val !== null ? val as Record<string, unknown> : null
}

export function parseRegistryResponse(json: unknown): {
  items: McpCatalogItemDto[]
  rejectedCount: number
} {
  const root = asRecord(json)
  if (!root) return { items: [], rejectedCount: 1 }
  const rawList = root['servers']
  if (!Array.isArray(rawList)) return { items: [], rejectedCount: 1 }

  const items: McpCatalogItemDto[] = []
  let rejectedCount = 0

  for (const rawEntry of rawList) {
    const entry = asRecord(rawEntry)
    if (!entry) {
      rejectedCount += 1
      continue
    }
    const server = asRecord(entry['server']) ?? entry
    const name = server['name']
    const desc = server['description']
    if (typeof name !== 'string' || !name.trim()) {
      rejectedCount += 1
      continue
    }
    const safeDesc = typeof desc === 'string' ? desc.trim().slice(0, 240) : 'Community MCP server from registry.'
    const repoObj = asRecord(server['repository'])
    const rawRepoUrl = repoObj?.['url']
    const docsUrl = typeof rawRepoUrl === 'string' ? rawRepoUrl : 'https://registry.modelcontextprotocol.io'
    if (!docsUrl.startsWith('https://') && !docsUrl.startsWith('http://')) {
      rejectedCount += 1
      continue
    }

    const remotes = server['remotes']
    let transport: 'stdio' | 'streamable-http' = 'stdio'
    let defaultUrl: string | undefined
    if (Array.isArray(remotes) && remotes.length > 0) {
      const first = asRecord(remotes[0])
      const firstUrl = first?.['url']
      if (typeof firstUrl === 'string' && firstUrl.startsWith('https://')) {
        transport = 'streamable-http'
        defaultUrl = firstUrl
      }
    }

    items.push({
      id: `registry:${name.trim()}`,
      serverName: sanitizeServerName(name),
      displayName: name.trim(),
      description: safeDesc,
      category: inferCategory(`${name} ${safeDesc}`),
      publisher: 'MCP Registry (unverified)',
      docsUrl,
      installMethod: transport === 'streamable-http' ? `Streamable HTTP ${defaultUrl ?? ''}`.trim() : 'Inspect repository before connecting',
      transport,
      authType: 'none',
      authGuide: 'Review source repository and authentication requirements before approving.',
      requiredConfigFields: transport === 'streamable-http' ? ['url'] : [],
      ...(defaultUrl ? { defaultUrl } : {}),
      trustLevel: 'unverified',
      source: 'official_registry',
      listingState: 'available',
      supportsTools: true,
      supportsResources: false,
      supportsPrompts: false,
    })
  }

  return { items, rejectedCount }
}

export async function fetchOfficialRegistry(
  url = OFFICIAL_MCP_REGISTRY_URL,
  timeoutMs = 7000,
): Promise<{ ok: boolean; items: McpCatalogItemDto[]; rejectedCount: number; error: string | null }> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) {
      return { ok: false, items: [], rejectedCount: 0, error: `Registry returned HTTP ${res.status}` }
    }
    const body: unknown = await res.json()
    const parsed = parseRegistryResponse(body)
    return { ok: true, items: parsed.items, rejectedCount: parsed.rejectedCount, error: null }
  } catch (err: unknown) {
    return {
      ok: false,
      items: [],
      rejectedCount: 0,
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    clearTimeout(timer)
  }
}

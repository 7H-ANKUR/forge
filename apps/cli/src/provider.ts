/** Shared FORGE provider management CLI backed by OS keyring storage and Cordis patches. */

import { existsSync, readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Context } from '@deepseek-ai/cordis'
import { Command, CommanderError } from 'commander'
import { dump as dumpYaml, load as loadYaml } from 'js-yaml'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { PROFILE_PATCH_FILENAME, resolveProfileDir } from '@deepseek-ai/dsh-app-boot'
import { LocalCredentialProvider, type KeyringBackend } from '@deepseek-ai/dsh-credentials-local'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'

/** Supported wire protocols understood by FORGE's shared `llm-pi-ai` adapter. */
export type ProviderProtocol =
  | 'openai-completions'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'google-generative-ai'

/** Preset metadata matching FORGE's desktop and web provider onboarding catalog. */
export interface ProviderPreset {
  readonly id: string
  readonly displayName: string
  readonly api: ProviderProtocol
  readonly defaultBaseURL: string
  readonly keyRef: string
  readonly defaultModel: string
  readonly requiresApiKey: boolean
  readonly settingsNs: 'llm-pi-ai' | 'llm-deepseek'
}

export const FORGE_CLI_PROVIDERS: readonly ProviderPreset[] = [
  {
    id: 'openai',
    displayName: 'OpenAI',
    api: 'openai-completions',
    defaultBaseURL: 'https://api.openai.com/v1',
    keyRef: 'OPENAI_API_KEY',
    defaultModel: 'gpt-4o',
    requiresApiKey: true,
    settingsNs: 'llm-pi-ai',
  },
  {
    id: 'google',
    displayName: 'Google Gemini',
    api: 'google-generative-ai',
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
    keyRef: 'GEMINI_API_KEY',
    defaultModel: 'gemini-2.5-flash',
    requiresApiKey: true,
    settingsNs: 'llm-pi-ai',
  },
  {
    id: 'anthropic',
    displayName: 'Anthropic',
    api: 'anthropic-messages',
    defaultBaseURL: 'https://api.anthropic.com',
    keyRef: 'ANTHROPIC_API_KEY',
    defaultModel: 'claude-sonnet-4-20250514',
    requiresApiKey: true,
    settingsNs: 'llm-pi-ai',
  },
  {
    id: 'openrouter',
    displayName: 'OpenRouter',
    api: 'openai-completions',
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    keyRef: 'OPENROUTER_API_KEY',
    defaultModel: 'openai/gpt-4o-mini',
    requiresApiKey: true,
    settingsNs: 'llm-pi-ai',
  },
  {
    id: 'groq',
    displayName: 'Groq',
    api: 'openai-completions',
    defaultBaseURL: 'https://api.groq.com/openai/v1',
    keyRef: 'GROQ_API_KEY',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresApiKey: true,
    settingsNs: 'llm-pi-ai',
  },
  {
    id: 'ollama',
    displayName: 'Ollama',
    api: 'openai-completions',
    defaultBaseURL: 'http://127.0.0.1:11434/v1',
    keyRef: 'OLLAMA_API_KEY',
    defaultModel: 'llama3.2',
    requiresApiKey: false,
    settingsNs: 'llm-pi-ai',
  },
  {
    id: 'deepseek-official',
    displayName: 'DeepSeek',
    api: 'openai-completions',
    defaultBaseURL: 'https://api.deepseek.com',
    keyRef: 'DEEPSEEK_API_KEY',
    defaultModel: 'deepseek-chat',
    requiresApiKey: true,
    settingsNs: 'llm-deepseek',
  },
]

const VALID_PROTOCOLS: ReadonlySet<string> = new Set([
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
])
const ROUTE_ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const SHARED_PROFILES = ['headless', 'tui', 'web', 'desktop'] as const

interface PatchRow {
  id?: string
  disabled?: boolean
  config?: Record<string, unknown>
  [key: string]: unknown
}

export interface ProviderSummary {
  readonly id: string
  readonly displayName: string
  readonly source: 'built-in' | 'custom'
  readonly api: string
  readonly baseURL?: string
  readonly keyRef?: string
  readonly credentialConfigured: boolean
  readonly credentialSource?: string
  readonly credentialMasked?: string
  readonly models: readonly string[]
  readonly isDefault: boolean
  readonly defaultModel?: string
}

export interface LiveTestResult {
  readonly ok: boolean
  readonly models: readonly string[]
  readonly error?: string
}

export interface CliCredentials {
  describe(refs: readonly string[]): Promise<Readonly<Record<string, {
    readonly configured: boolean
    readonly source?: string
    readonly masked?: string
  }>>>
  resolve(ref: string): Promise<string | undefined>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
  dispose(): Promise<void>
}

export interface ProviderCliDependencies {
  readonly home?: string
  readonly credentials?: CliCredentials
  readonly keyringBackend?: KeyringBackend
  readonly fetchImpl?: typeof fetch
  readonly stdout?: Pick<NodeJS.WriteStream, 'write'>
  readonly stderr?: Pick<NodeJS.WriteStream, 'write'>
  readonly promptSecret?: (promptText: string) => Promise<string>
}

export async function createCliCredentials(home: string, keyringBackend?: KeyringBackend): Promise<CliCredentials> {
  const ctx = new Context()
  const fiber = await ctx.plugin(LocalCredentialProvider, {
    path: join(home, '.credentials.yaml'),
    storage: 'keyring',
    watch: false,
    ...(keyringBackend === undefined ? {} : { keyringBackend }),
  }).await()
  const service = (ctx as unknown as {
    credentials: {
      describe(ref: string): Promise<{ configured: boolean; source?: string; masked?: string }>
      resolve(ref: string): Promise<{ value: string; source: string } | undefined>
      set(ref: string, value: string): Promise<void>
      unset(ref: string): Promise<void>
    }
  }).credentials
  return {
    describe: async (refs) => {
      const entries = await Promise.all(refs.map(async ref => [ref, await service.describe(ref)] as const))
      return Object.fromEntries(entries)
    },
    resolve: async ref => (await service.resolve(ref))?.value,
    set: async (ref, value) => { await service.set(ref, value) },
    unset: async (ref) => { await service.unset(ref) },
    dispose: async () => { await fiber.dispose() },
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

export function deriveKeyRef(routeId: string): string {
  return `${routeId.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`
}

function presetFor(id: string): ProviderPreset | undefined {
  return FORGE_CLI_PROVIDERS.find(entry => entry.id === id)
}

function readPatchRows(path: string): PatchRow[] {
  if (!existsSync(path)) return []
  const raw = readFileSync(path, 'utf8')
  const parsed: unknown = loadYaml(raw)
  if (!Array.isArray(parsed)) return []
  return parsed.filter(isPlainObject)
}

function mergedProfileState(home: string): {
  readonly piAiProviders: Record<string, Record<string, unknown>>
  readonly deepseekOfficial: Record<string, unknown> | undefined
  readonly defaultSelection: { readonly provider?: string; readonly model?: string }
} {
  const piAiProviders: Record<string, Record<string, unknown>> = {}
  let deepseekOfficial: Record<string, unknown> | undefined
  let defaultProvider: string | undefined
  let defaultModel: string | undefined

  const layerPaths = [
    ...SHARED_PROFILES.map(profile => join(resolveProfileDir(profile, home), PROFILE_PATCH_FILENAME)),
    join(home, PROFILE_PATCH_FILENAME),
  ]

  for (const patchPath of layerPaths) {
    for (const row of readPatchRows(patchPath)) {
      if (row.id === 'llm-pi-ai' && isPlainObject(row.config) && isPlainObject(row.config['providers'])) {
        for (const [key, value] of Object.entries(row.config['providers'])) {
          if (value === null) {
            Reflect.deleteProperty(piAiProviders, key)
          } else if (isPlainObject(value)) {
            piAiProviders[key] = { ...piAiProviders[key], ...value }
          }
        }
      } else if (row.id === 'llm-deepseek' && isPlainObject(row.config)) {
        deepseekOfficial = { ...deepseekOfficial, ...row.config }
      } else if (row.id === 'agent-default-model' && isPlainObject(row.config)) {
        if (typeof row.config['provider'] === 'string') defaultProvider = row.config['provider']
        if (typeof row.config['model'] === 'string') defaultModel = row.config['model']
      }
    }
  }

  return {
    piAiProviders,
    deepseekOfficial,
    defaultSelection: {
      ...(defaultProvider === undefined ? {} : { provider: defaultProvider }),
      ...(defaultModel === undefined ? {} : { model: defaultModel }),
    },
  }
}

async function updateHomePatch(
  home: string,
  updater: (rows: PatchRow[]) => PatchRow[],
): Promise<string> {
  const patchPath = join(home, PROFILE_PATCH_FILENAME)
  await mkdir(home, { recursive: true })
  await withFileLock(patchPath, async () => {
    const current = readPatchRows(patchPath)
    const next = updater(structuredClone(current))
    const rendered = dumpYaml(next, { lineWidth: 120, noRefs: true })
    await writeFileAtomic(patchPath, rendered, { mode: 0o600, dirMode: 0o700 })
  }, { waitMs: 30_000 })
  return patchPath
}

function upsertPluginConfig(rows: PatchRow[], id: string, mutate: (config: Record<string, unknown>) => void): PatchRow[] {
  let target = rows.find(row => row.id === id)
  if (target === undefined) {
    target = { id, config: {} }
    rows.push(target)
  }
  if (!isPlainObject(target.config)) target.config = {}
  mutate(target.config)
  return rows
}

/** Perform an actual HTTP discovery request against a provider endpoint. */
export async function testProviderEndpoint(
  options: { readonly baseURL: string; readonly api: ProviderProtocol; readonly apiKey?: string },
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<LiveTestResult> {
  const base = options.baseURL.replace(/\/+$/, '')
  if (!isHttpUrl(base)) {
    return { ok: false, models: [], error: `Invalid HTTP(S) base URL: ${options.baseURL}` }
  }
  const headers: Record<string, string> = { accept: 'application/json' }
  let url: string
  if (options.api === 'google-generative-ai') {
    url = `${base}/models?pageSize=100`
    if (options.apiKey !== undefined && options.apiKey.length > 0) {
      headers['x-goog-api-key'] = options.apiKey
    }
  } else if (options.api === 'anthropic-messages') {
    url = base.endsWith('/v1') ? `${base}/models?limit=100` : `${base}/v1/models?limit=100`
    headers['anthropic-version'] = '2023-06-01'
    if (options.apiKey !== undefined && options.apiKey.length > 0) {
      headers['x-api-key'] = options.apiKey
    }
  } else {
    url = `${base}/models`
    if (options.apiKey !== undefined && options.apiKey.length > 0) {
      headers['authorization'] = `Bearer ${options.apiKey}`
    }
  }

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
    const bodyText = await response.text()
    if (!response.ok) {
      let detail = `HTTP ${String(response.status)}`
      try {
        const parsed: unknown = JSON.parse(bodyText)
        if (isPlainObject(parsed) && isPlainObject(parsed['error']) && typeof parsed['error']['message'] === 'string') {
          detail = `${detail}: ${parsed['error']['message']}`
        } else if (isPlainObject(parsed) && typeof parsed['message'] === 'string') {
          detail = `${detail}: ${parsed['message']}`
        }
      } catch {
        if (bodyText.trim().length > 0) detail = `${detail}: ${bodyText.trim().slice(0, 160)}`
      }
      return { ok: false, models: [], error: detail }
    }

    const parsed: unknown = JSON.parse(bodyText)
    const rawList = isPlainObject(parsed) && Array.isArray(parsed['data'])
      ? parsed['data']
      : isPlainObject(parsed) && Array.isArray(parsed['models'])
        ? parsed['models']
        : []
    const models = rawList.flatMap((entry): string[] => {
      if (!isPlainObject(entry)) return []
      const rawId = typeof entry['id'] === 'string'
        ? entry['id']
        : typeof entry['name'] === 'string'
          ? entry['name'].replace(/^models\//, '')
          : ''
      return rawId.length > 0 ? [rawId] : []
    })
    return { ok: true, models: [...new Set(models)] }
  } catch (error) {
    return {
      ok: false,
      models: [],
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function defaultPromptSecret(promptText: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('non-interactive shell: supply --api-key <key> (avoid committing secrets to files or git)')
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  try {
    return (await rl.question(promptText)).trim()
  } finally {
    rl.close()
  }
}

/** Collect redacted provider summaries synchronized across CLI and Desktop. */
export async function listProvidersSummary(
  home: string,
  credentials: CliCredentials,
): Promise<{
  readonly defaultProvider?: string
  readonly defaultModel?: string
  readonly providers: readonly ProviderSummary[]
}> {
  const { piAiProviders, deepseekOfficial, defaultSelection } = mergedProfileState(home)
  const routeIds = new Set<string>([
    ...FORGE_CLI_PROVIDERS.map(preset => preset.id),
    ...Object.keys(piAiProviders),
  ])
  const refsToDescribe: string[] = []
  for (const id of routeIds) {
    const preset = presetFor(id)
    const profile = id === 'deepseek-official' ? deepseekOfficial : piAiProviders[id]
    const keyRef = typeof profile?.['apiKeyEnv'] === 'string'
      ? profile['apiKeyEnv']
      : preset?.keyRef
    if (keyRef !== undefined && keyRef.length > 0) refsToDescribe.push(keyRef)
  }
  const described = await credentials.describe(refsToDescribe)

  const providers: ProviderSummary[] = []
  for (const id of routeIds) {
    const preset = presetFor(id)
    const profile = id === 'deepseek-official' ? deepseekOfficial : piAiProviders[id]
    const api = typeof profile?.['api'] === 'string' ? profile['api'] : preset?.api ?? 'openai-completions'
    const baseURL = typeof profile?.['baseURL'] === 'string' ? profile['baseURL'] : preset?.defaultBaseURL
    const keyRef = typeof profile?.['apiKeyEnv'] === 'string' ? profile['apiKeyEnv'] : preset?.keyRef
    const credInfo = keyRef === undefined ? undefined : described[keyRef]
    const models = Array.isArray(profile?.['models'])
      ? profile['models'].flatMap(item =>
        isPlainObject(item) && typeof item['id'] === 'string' ? [item['id']] : [])
      : []
    const isDefault = defaultSelection.provider === id
    providers.push({
      id,
      displayName: typeof profile?.['displayName'] === 'string'
        ? profile['displayName']
        : preset?.displayName ?? id,
      source: preset !== undefined ? 'built-in' : 'custom',
      api,
      ...(baseURL === undefined ? {} : { baseURL }),
      ...(keyRef === undefined ? {} : { keyRef }),
      credentialConfigured: credInfo?.configured === true,
      ...(credInfo?.source === undefined ? {} : { credentialSource: credInfo.source }),
      ...(credInfo?.masked === undefined ? {} : { credentialMasked: credInfo.masked }),
      models,
      isDefault,
      ...(isDefault && defaultSelection.model !== undefined ? { defaultModel: defaultSelection.model } : {}),
    })
  }

  return {
    ...(defaultSelection.provider === undefined ? {} : { defaultProvider: defaultSelection.provider }),
    ...(defaultSelection.model === undefined ? {} : { defaultModel: defaultSelection.model }),
    providers,
  }
}

/** Persist a provider profile, OS-keyring credential, all discovered models, and default selection across CLI & Desktop. */
export async function saveCliProvider(options: {
  readonly home: string
  readonly credentials: CliCredentials
  readonly routeId: string
  readonly displayName?: string
  readonly api: ProviderProtocol
  readonly baseURL: string
  readonly apiKey?: string
  readonly models: readonly string[]
  readonly defaultModel?: string
  readonly setAsDefault?: boolean
}): Promise<{ readonly routeId: string; readonly keyRef: string; readonly modelCount: number; readonly defaultModel?: string }> {
  const routeId = options.routeId.trim().toLowerCase()
  if (!ROUTE_ID_PATTERN.test(routeId)) {
    throw new Error(`Invalid route id "${options.routeId}" (use lowercase letters, digits, hyphens starting with a letter).`)
  }
  if (!VALID_PROTOCOLS.has(options.api)) {
    throw new Error(`Unsupported protocol "${options.api}".`)
  }
  const baseURL = options.baseURL.trim().replace(/\/+$/, '')
  if (!isHttpUrl(baseURL)) {
    throw new Error(`Invalid HTTP(S) base URL "${options.baseURL}".`)
  }
  const preset = presetFor(routeId)
  const keyRef = preset?.keyRef ?? deriveKeyRef(routeId)
  const apiKey = options.apiKey?.trim() ?? ''
  if (apiKey.length > 0) {
    await options.credentials.set(keyRef, apiKey)
  }

  const uniqueModels = [...new Set(options.models.map(m => m.trim()).filter(Boolean))]
  const chosenModel = options.defaultModel?.trim() || uniqueModels[0] || preset?.defaultModel
  const existing = mergedProfileState(options.home)
  const currentProfile = routeId === 'deepseek-official'
    ? (existing.deepseekOfficial ?? {})
    : (existing.piAiProviders[routeId] ?? {})
  const existingCred = await options.credentials.describe([keyRef])
  const hasKey = apiKey.length > 0 || existingCred[keyRef]?.configured === true || preset?.requiresApiKey === true

  await updateHomePatch(options.home, (rows) => {
    if (routeId === 'deepseek-official') {
      upsertPluginConfig(rows, 'llm-deepseek', (cfg) => {
        cfg['apiKeyEnv'] = keyRef
        cfg['baseURL'] = baseURL
        if (uniqueModels.length > 0) {
          cfg['models'] = uniqueModels.map(id => ({ id, name: id }))
        }
      })
    } else {
      const nextProfile: Record<string, unknown> = {
        ...currentProfile,
        displayName: options.displayName?.trim()
          || (typeof currentProfile['displayName'] === 'string' ? currentProfile['displayName'] : preset?.displayName ?? routeId),
        ...(hasKey ? { apiKeyEnv: keyRef } : {}),
        api: options.api,
        baseURL,
        ...(uniqueModels.length > 0
          ? { models: uniqueModels.map(id => ({ id, name: id })) }
          : chosenModel !== undefined
            ? { models: [{ id: chosenModel, name: chosenModel }] }
            : {}),
      }
      upsertPluginConfig(rows, 'llm-pi-ai', (cfg) => {
        const providers = isPlainObject(cfg['providers']) ? { ...cfg['providers'] } : {}
        providers[routeId] = nextProfile
        cfg['providers'] = providers
      })
    }
    if (options.setAsDefault !== false || existing.defaultSelection.provider === undefined) {
      upsertPluginConfig(rows, 'agent-default-model', (cfg) => {
        cfg['provider'] = routeId
        if (chosenModel !== undefined) cfg['model'] = chosenModel
      })
    }
    return rows
  })

  return {
    routeId,
    keyRef,
    modelCount: uniqueModels.length,
    ...(chosenModel === undefined ? {} : { defaultModel: chosenModel }),
  }
}

/** Run `forge provider <subcommand>` commands. */
export async function runProviderCli(
  args: readonly string[],
  deps: ProviderCliDependencies = {},
): Promise<number> {
  const home = deps.home ?? resolveDshHome()
  const ownedCredentials = deps.credentials === undefined ? await createCliCredentials(home, deps.keyringBackend) : undefined
  const credentials = deps.credentials ?? ownedCredentials
  if (credentials === undefined) throw new Error('CLI credentials could not be initialized.')
  const fetchImpl = deps.fetchImpl ?? fetch
  const stdout = deps.stdout ?? process.stdout
  const stderr = deps.stderr ?? process.stderr
  const promptSecret = deps.promptSecret ?? defaultPromptSecret

  try {
    return await executeProviderCli(args, { home, credentials, fetchImpl, stdout, stderr, promptSecret })
  } finally {
    await ownedCredentials?.dispose()
  }
}

async function executeProviderCli(
  args: readonly string[],
  env: {
    readonly home: string
    readonly credentials: CliCredentials
    readonly fetchImpl: typeof fetch
    readonly stdout: Pick<NodeJS.WriteStream, 'write'>
    readonly stderr: Pick<NodeJS.WriteStream, 'write'>
    readonly promptSecret: (promptText: string) => Promise<string>
  },
): Promise<number> {
  const { home, credentials, fetchImpl, stdout, stderr, promptSecret } = env

  let exitCode = 0
  const program = new Command()
  program
    .name('forge provider')
    .description('Manage FORGE AI model providers (shared between Desktop and CLI, keys stored in OS keyring).')
    .exitOverride()
    .configureOutput({
      writeOut: (str) => { stdout.write(str) },
      writeErr: (str) => { stderr.write(str) },
    })

  program
    .command('list')
    .description('List available and configured AI providers')
    .option('--json', 'Output machine-readable JSON (secrets remain masked)')
    .action(async (options: { json?: boolean }) => {
      const result = await listProvidersSummary(home, credentials)
      if (options.json === true) {
        stdout.write(`${JSON.stringify(result, undefined, 2)}\n`)
        return
      }
      stdout.write(`FORGE Providers (shared home: ${home})\n`)
      if (result.defaultProvider !== undefined) {
        stdout.write(`Default: ${result.defaultProvider}${result.defaultModel ? ` / ${result.defaultModel}` : ''}\n`)
      } else {
        stdout.write('Default: none (run "forge provider set-default <provider> [model]")\n')
      }
      for (const provider of result.providers) {
        const marker = provider.isDefault ? '*' : ' '
        const credText = provider.credentialConfigured
          ? `${provider.credentialSource ?? 'configured'} ${provider.credentialMasked ?? ''}`.trim()
          : 'not set'
        const endpointText = provider.baseURL ?? 'default'
        stdout.write(`${marker} ${provider.id.padEnd(18)} ${provider.displayName.padEnd(15)} [${provider.api}] key=${credText} url=${endpointText}\n`)
      }
    })

  program
    .command('add')
    .description('Configure a provider (OpenAI, Google, Anthropic, OpenRouter, Groq, Ollama, or custom OpenAI-compatible)')
    .argument('<provider>', 'Provider route ID (e.g. openai, google, anthropic, openrouter, groq, ollama, or custom route id)')
    .option('--api-key <key>', 'Provider API key (stored securely in OS credential storage, never in plaintext files)')
    .option('--base-url <url>', 'Custom HTTP/HTTPS base URL for OpenAI-compatible or self-hosted endpoints')
    .option('--api <protocol>', 'Wire protocol: openai-completions | openai-responses | anthropic-messages | google-generative-ai')
    .option('--model <id>', 'Model ID to register / select as default')
    .option('--display-name <name>', 'Friendly display name')
    .option('--test', 'Verify live endpoint connectivity before saving')
    .option('--default', 'Set this provider and model as the active FORGE default')
    .action(async (routeRaw: string, options: {
      apiKey?: string
      baseUrl?: string
      api?: string
      model?: string
      displayName?: string
      test?: boolean
      default?: boolean
    }) => {
      const routeId = routeRaw.trim().toLowerCase()
      if (!ROUTE_ID_PATTERN.test(routeId)) {
        stderr.write(`forge provider add: invalid route id "${routeRaw}" (expected lowercase letters, digits, hyphens starting with a letter).\n`)
        exitCode = 1
        return
      }
      const preset = presetFor(routeId)
      const protocol = options.api ?? preset?.api ?? 'openai-completions'
      if (!VALID_PROTOCOLS.has(protocol)) {
        stderr.write(`forge provider add: unsupported --api "${protocol}". Expected one of: ${[...VALID_PROTOCOLS].join(', ')}\n`)
        exitCode = 1
        return
      }
      const baseURL = (options.baseUrl?.trim() ?? '') || preset?.defaultBaseURL
      if (baseURL !== undefined && !isHttpUrl(baseURL)) {
        stderr.write(`forge provider add: invalid HTTP(S) base URL "${baseURL}".\n`)
        exitCode = 1
        return
      }
      if (preset === undefined && (baseURL === undefined || baseURL.length === 0)) {
        stderr.write('forge provider add: custom providers require --base-url <url>.\n')
        exitCode = 1
        return
      }

      let apiKey = options.apiKey?.trim() ?? ''
      const keyRef = preset?.keyRef ?? deriveKeyRef(routeId)
      const existingCred = await credentials.describe([keyRef])
      if (apiKey.length === 0 && preset?.requiresApiKey === true && existingCred[keyRef]?.configured !== true) {
        try {
          apiKey = await promptSecret(`Enter API key for ${preset.displayName} (${keyRef}): `)
        } catch (error) {
          stderr.write(`forge provider add: ${error instanceof Error ? error.message : String(error)}\n`)
          exitCode = 1
          return
        }
        if (apiKey.length === 0) {
          stderr.write(`forge provider add: ${preset.displayName} requires an API key.\n`)
          exitCode = 1
          return
        }
      }

      let testedModels: readonly string[] = []
      if (options.test === true) {
        if (baseURL === undefined) {
          stderr.write('forge provider add: --test requires a base URL.\n')
          exitCode = 1
          return
        }
        const effectiveKey = apiKey.length > 0 ? apiKey : await credentials.resolve(keyRef)
        const testRes = await testProviderEndpoint({
          baseURL,
          api: protocol as ProviderProtocol,
          ...(effectiveKey === undefined ? {} : { apiKey: effectiveKey }),
        }, fetchImpl)
        if (!testRes.ok) {
          stderr.write(`forge provider add: connection test failed: ${testRes.error ?? 'unknown error'}\n`)
          exitCode = 1
          return
        }
        testedModels = testRes.models
        stdout.write(`Connection verified (${String(testRes.models.length)} models reported).\n`)
      }

      if (apiKey.length > 0) {
        await credentials.set(keyRef, apiKey)
      }

      const chosenModel = options.model?.trim() || testedModels[0] || preset?.defaultModel
      if (preset === undefined && chosenModel === undefined) {
        stderr.write('forge provider add: custom providers require --model <id> when --test returns no models.\n')
        exitCode = 1
        return
      }

      const existing = mergedProfileState(home)
      const currentProfile = routeId === 'deepseek-official'
        ? (existing.deepseekOfficial ?? {})
        : (existing.piAiProviders[routeId] ?? {})
      const hasStoredOrProvidedKey = apiKey.length > 0 || existingCred[keyRef]?.configured === true || preset?.requiresApiKey === true

      await updateHomePatch(home, (rows) => {
        if (routeId === 'deepseek-official') {
          upsertPluginConfig(rows, 'llm-deepseek', (cfg) => {
            cfg['apiKeyEnv'] = keyRef
            if (options.baseUrl !== undefined && baseURL !== undefined) cfg['baseURL'] = baseURL
          })
        } else {
          const nextProfile: Record<string, unknown> = {
            ...currentProfile,
            displayName: options.displayName?.trim() || (typeof currentProfile['displayName'] === 'string' ? currentProfile['displayName'] : preset?.displayName ?? routeId),
            ...(hasStoredOrProvidedKey ? { apiKeyEnv: keyRef } : {}),
            ...(options.api !== undefined || preset === undefined || routeId === 'ollama' ? { api: protocol } : {}),
            ...(baseURL !== undefined && (options.baseUrl !== undefined || preset === undefined || routeId === 'ollama')
              ? { baseURL }
              : {}),
            ...(options.model !== undefined
              ? { models: [{ id: options.model.trim(), name: options.model.trim() }] }
              : preset === undefined && chosenModel !== undefined && !Array.isArray(currentProfile['models'])
                ? { models: [{ id: chosenModel, name: chosenModel }] }
                : {}),
          }
          upsertPluginConfig(rows, 'llm-pi-ai', (cfg) => {
            const providers = isPlainObject(cfg['providers']) ? { ...cfg['providers'] } : {}
            providers[routeId] = nextProfile
            cfg['providers'] = providers
          })
        }
        if (options.default === true || existing.defaultSelection.provider === undefined) {
          upsertPluginConfig(rows, 'agent-default-model', (cfg) => {
            cfg['provider'] = routeId
            if (chosenModel !== undefined) cfg['model'] = chosenModel
          })
        }
        return rows
      })

      stdout.write(`Configured provider "${routeId}"${apiKey.length > 0 ? ` (key saved securely as ${keyRef})` : ''}.\n`)
    })

  program
    .command('test')
    .description('Verify live connectivity and model discovery for a provider')
    .argument('<provider>', 'Provider route ID')
    .option('--api-key <key>', 'Override stored API key during this check')
    .option('--base-url <url>', 'Override configured base URL')
    .option('--api <protocol>', 'Override wire protocol')
    .option('--json', 'Output JSON result')
    .action(async (routeRaw: string, options: { apiKey?: string; baseUrl?: string; api?: string; json?: boolean }) => {
      const routeId = routeRaw.trim().toLowerCase()
      const state = mergedProfileState(home)
      const preset = presetFor(routeId)
      const profile = routeId === 'deepseek-official' ? state.deepseekOfficial : state.piAiProviders[routeId]
      if (preset === undefined && profile === undefined) {
        stderr.write(`forge provider test: unknown provider "${routeId}".\n`)
        exitCode = 1
        return
      }
      const protocol = (options.api ?? (typeof profile?.['api'] === 'string' ? profile['api'] : preset?.api ?? 'openai-completions')) as ProviderProtocol
      if (!VALID_PROTOCOLS.has(protocol)) {
        stderr.write(`forge provider test: unsupported protocol "${protocol}".\n`)
        exitCode = 1
        return
      }
      const baseURL = (options.baseUrl?.trim() ?? '')
        || (typeof profile?.['baseURL'] === 'string' ? profile['baseURL'] : preset?.defaultBaseURL ?? '')
      if (baseURL.length === 0) {
        stderr.write(`forge provider test: no base URL configured for "${routeId}".\n`)
        exitCode = 1
        return
      }
      const keyRef = typeof profile?.['apiKeyEnv'] === 'string' ? profile['apiKeyEnv'] : preset?.keyRef
      const resolvedKey = options.apiKey?.trim() || (keyRef === undefined ? undefined : await credentials.resolve(keyRef))
      const testRes = await testProviderEndpoint({
        baseURL,
        api: protocol,
        ...(resolvedKey === undefined ? {} : { apiKey: resolvedKey }),
      }, fetchImpl)

      if (options.json === true) {
        stdout.write(`${JSON.stringify({ provider: routeId, baseURL, api: protocol, ...testRes }, undefined, 2)}\n`)
      } else if (testRes.ok) {
        const preview = testRes.models.slice(0, 5).join(', ')
        stdout.write(`${routeId}: connection verified (${String(testRes.models.length)} models${preview ? `: ${preview}${testRes.models.length > 5 ? ', ...' : ''}` : ''}).\n`)
      } else {
        stderr.write(`${routeId}: connection test failed (${testRes.error ?? 'unknown error'}).\n`)
      }
      if (!testRes.ok) exitCode = 1
    })

  program
    .command('set-default')
    .description('Set the default provider and optional model across Desktop and CLI')
    .argument('<provider>', 'Provider route ID')
    .argument('[model]', 'Optional default model ID')
    .option('--model <id>', 'Default model ID')
    .action(async (routeRaw: string, positionalModel: string | undefined, options: { model?: string }) => {
      const routeId = routeRaw.trim().toLowerCase()
      const state = mergedProfileState(home)
      const preset = presetFor(routeId)
      const profile = routeId === 'deepseek-official' ? state.deepseekOfficial : state.piAiProviders[routeId]
      if (preset === undefined && profile === undefined) {
        stderr.write(`forge provider set-default: unknown provider "${routeId}". Configure it first with "forge provider add".\n`)
        exitCode = 1
        return
      }
      const configuredModels = Array.isArray(profile?.['models'])
        ? profile['models'].flatMap(item => isPlainObject(item) && typeof item['id'] === 'string' ? [item['id']] : [])
        : []
      const chosenModel = options.model?.trim() || positionalModel?.trim() || configuredModels[0] || preset?.defaultModel
      await updateHomePatch(home, rows => upsertPluginConfig(rows, 'agent-default-model', (cfg) => {
        cfg['provider'] = routeId
        if (chosenModel !== undefined) cfg['model'] = chosenModel
        else delete cfg['model']
      }))
      stdout.write(`Default provider set to ${routeId}${chosenModel ? ` (${chosenModel})` : ''}.\n`)
    })

  program
    .command('remove')
    .description('Remove a configured provider and optionally its stored OS credential')
    .argument('<provider>', 'Provider route ID')
    .option('--keep-key', 'Preserve any stored credential in the OS keyring')
    .action(async (routeRaw: string, options: { keepKey?: boolean }) => {
      const routeId = routeRaw.trim().toLowerCase()
      const state = mergedProfileState(home)
      const preset = presetFor(routeId)
      const profile = routeId === 'deepseek-official' ? state.deepseekOfficial : state.piAiProviders[routeId]
      const keyRef = typeof profile?.['apiKeyEnv'] === 'string' ? profile['apiKeyEnv'] : preset?.keyRef

      if (options.keepKey !== true && keyRef !== undefined) {
        await credentials.unset(keyRef)
      }

      await updateHomePatch(home, (rows) => {
        if (routeId === 'deepseek-official') {
          const row = rows.find(entry => entry.id === 'llm-deepseek')
          if (row !== undefined && isPlainObject(row.config)) delete row.config['apiKeyEnv']
        } else {
          const row = rows.find(entry => entry.id === 'llm-pi-ai')
          if (row !== undefined && isPlainObject(row.config) && isPlainObject(row.config['providers'])) {
            Reflect.deleteProperty(row.config['providers'], routeId)
          }
        }
        const defRow = rows.find(entry => entry.id === 'agent-default-model')
        if (defRow !== undefined && isPlainObject(defRow.config) && defRow.config['provider'] === routeId) {
          delete defRow.config['provider']
          delete defRow.config['model']
        }
        return rows
      })
      stdout.write(`Removed provider "${routeId}"${options.keepKey !== true && keyRef ? ` and cleared ${keyRef}` : ''}.\n`)
    })

  try {
    await program.parseAsync([...args], { from: 'user' })
    return exitCode
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode
    stderr.write(`forge provider: ${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

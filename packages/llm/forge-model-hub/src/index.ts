/**
 * FORGE Phase 6 Model Hub service (`ctx.forgeModelHub` / `ctx.remote.forgeModelHub`).
 * Layers provider catalog, local runtime discovery, intelligent routing, fallback chains,
 * model profiles, capability tracking, INR usage ledger, and budget enforcement over `ctx.llm`.
 * @module @deepseek-ai/dsh-forge-model-hub
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-commands'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { registerForgeModelHubCommands } from './commands.ts'
import { discoverLocalModels, testCompatibleEndpoint } from './local.ts'
import { CLOUD_PROVIDER_CATALOG, LOCAL_RUNTIMES } from './providers.ts'
import { decideRoute, runWithRouter } from './router.ts'
import { ModelHubStore } from './store.ts'
import type {
  CloudProviderCatalogEntryDto,
  EndpointTestResultDto,
  LocalDiscoveryResultDto,
  LocalRuntimeDescriptorDto,
  LocalRuntimeKind,
  ModelBudgetConfigDto,
  ModelBudgetPatchDto,
  ModelCapabilityDto,
  ModelHubOverviewDto,
  ModelPricingEntryDto,
  ModelProfileDto,
  ModelRefDto,
  ModelRoutingConfigDto,
  ModelRoutingPatchDto,
  RoutingDecisionDto,
  SaveModelProfileInputDto,
  UpdatePricingInputDto,
  UsageSummaryDto,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeModelHub: ForgeModelHubService
  }
}

export interface Config {
  /** Override SQLite path (use `:memory:` in isolated tests). */
  dbPath?: string
  /** Enable `llm/stream` routing and usage interception (default true). */
  enableStreamInterceptor?: boolean
}

const ForgeModelHubConfig: z<Config> = z.object({
  dbPath: z.string(),
  enableStreamInterceptor: z.boolean().default(true),
})

function resolveDefaultDbPath(ctx: Context): string {
  const homePaths = Reflect.get(ctx, 'get')
  if (typeof homePaths === 'function') {
    const resolved = homePaths.call(ctx, 'homePaths') as { home?: string } | undefined
    if (resolved?.home) return join(resolved.home, 'forge-model-hub.sqlite')
  }
  return join(homedir(), '.forge', 'model-hub.sqlite')
}

export class ForgeModelHubService extends TypertRemoteService {
  static readonly inject = ['llm', 'commands'] as const
  static readonly Config = ForgeModelHubConfig

  private readonly store: ModelHubStore
  private latestDecision: RoutingDecisionDto | null = null
  private readonly bypassOptions = new WeakSet<GenerateOptions>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeModelHub')
    const dbPath = config.dbPath ?? resolveDefaultDbPath(ctx)
    this.store = new ModelHubStore(dbPath)

    const disposeCommands = registerForgeModelHubCommands(ctx, {
      overview: () => this.overview(),
      providers: () => this.providers(),
      localRuntimes: () => this.localRuntimes(),
      updateRouting: patch => this.updateRouting(patch),
    })

    const disposeStream = config.enableStreamInterceptor !== false
      ? ctx.on('llm/stream', (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => {
        if (this.bypassOptions.has(options)) {
          return next()
        }
        return runWithRouter({
          store: this.store,
          options,
          invokeTarget: (nextOptions) => {
            if (nextOptions.provider === options.provider && nextOptions.model === options.model) {
              return next()
            }
            this.bypassOptions.add(nextOptions)
            return ctx.llm.stream(nextOptions)
          },
          onDecision: (decision) => { this.latestDecision = decision },
          onChanged: () => { ctx.emit('forge-model-hub/changed') },
        })
      })
      : () => {}

    ctx.effect(() => () => {
      disposeStream()
      disposeCommands()
      this.store.close()
    }, 'forge-model-hub.lifecycle')
  }

  private safeListProviders(): string[] {
    try {
      return this.ctx.llm.listProviders().map(p => p.id)
    } catch (_err: unknown) {
      // Fall back to empty list if llm service is tearing down.
      return []
    }
  }

  private async safeCountModels(): Promise<number> {
    try {
      const providers = this.ctx.llm.listProviders()
      const lists = await Promise.all(providers.map(p => this.ctx.llm.listModels(p.id).catch(() => [])))
      let count = 0
      for (const models of lists) {
        count += models.length
      }
      return count
    } catch (_err: unknown) {
      return 0
    }
  }

  /** Return live Model Hub overview snapshot. */
  @Remote('overview')
  async overview(): Promise<ModelHubOverviewDto> {
    const activeProviders = this.safeListProviders()
    const availableModelCount = await this.safeCountModels()
    return {
      activeProviders,
      availableModelCount,
      cloudCatalogCount: CLOUD_PROVIDER_CATALOG.length,
      localRuntimeCount: LOCAL_RUNTIMES.length,
      routing: this.store.getRouting(),
      budgetStatus: this.store.getBudgetStatus(),
      usageSummary: this.store.getUsageSummary(20),
      lastDecision: this.latestDecision,
      profileCount: this.store.listProfiles().length,
    }
  }

  /** List supported cloud provider catalog entries. */
  @Remote('providers')
  providers(): readonly CloudProviderCatalogEntryDto[] {
    return CLOUD_PROVIDER_CATALOG
  }

  /** List supported local runtime descriptors. */
  @Remote('localRuntimes')
  localRuntimes(): readonly LocalRuntimeDescriptorDto[] {
    return LOCAL_RUNTIMES
  }

  /** Probe a local runtime endpoint (Ollama, LM Studio, vLLM, llama.cpp, custom LAN). */
  @Remote('discoverLocal')
  async discoverLocal(runtime: LocalRuntimeKind, endpoint?: string): Promise<LocalDiscoveryResultDto> {
    return await discoverLocalModels(runtime, endpoint)
  }

  /** Test connectivity to an OpenAI-compatible `/v1/models` endpoint. */
  @Remote('testEndpoint')
  async testEndpoint(endpoint: string, apiKey?: string): Promise<EndpointTestResultDto> {
    return await testCompatibleEndpoint(endpoint, apiKey)
  }

  /** Read current routing policy. */
  @Remote('getRouting')
  getRouting(): ModelRoutingConfigDto {
    return this.store.getRouting()
  }

  /** Persist updated routing policy. */
  @Remote('updateRouting')
  updateRouting(patch: ModelRoutingPatchDto): ModelRoutingConfigDto {
    const next = this.store.updateRouting(patch)
    this.ctx.emit('forge-model-hub/changed')
    return next
  }

  /** Preview how the router would route a request for the supplied prompt text. */
  @Remote('routePreview')
  routePreview(requested: ModelRefDto, promptText: string, hasTools?: boolean): RoutingDecisionDto {
    return decideRoute(this.store, requested, {
      messages: [{
        role: 'user',
        id: 'preview' as never,
        source: { kind: 'user' },
        content: [{ type: 'text', text: promptText }],
      }],
      ...(hasTools ? { tools: [{ name: 'sample_tool', description: 'tool', parameters: { type: 'object' } }] } : {}),
    })
  }

  /** List saved model profiles. */
  @Remote('listProfiles')
  listProfiles(): readonly ModelProfileDto[] {
    return this.store.listProfiles()
  }

  /** Create or update a model profile. */
  @Remote('saveProfile')
  saveProfile(input: SaveModelProfileInputDto): ModelProfileDto {
    const saved = this.store.saveProfile(input)
    this.ctx.emit('forge-model-hub/changed')
    return saved
  }

  /** Delete a model profile by id. */
  @Remote('deleteProfile')
  deleteProfile(id: string): boolean {
    const removed = this.store.deleteProfile(id)
    if (removed) this.ctx.emit('forge-model-hub/changed')
    return removed
  }

  /** List recorded model capability entries. */
  @Remote('listCapabilities')
  listCapabilities(): readonly ModelCapabilityDto[] {
    return this.store.listCapabilities()
  }

  /** List user-configured pricing table entries. */
  @Remote('listPricing')
  listPricing(): readonly ModelPricingEntryDto[] {
    return this.store.listPricing()
  }

  /** Add or update a model pricing entry. */
  @Remote('updatePricing')
  updatePricing(input: UpdatePricingInputDto): ModelPricingEntryDto {
    const entry = this.store.updatePricing(input)
    this.ctx.emit('forge-model-hub/changed')
    return entry
  }

  /** Read INR usage summary and recent request ledger. */
  @Remote('getUsageSummary')
  getUsageSummary(limit?: number): UsageSummaryDto {
    return this.store.getUsageSummary(limit ?? 50)
  }

  /** Read INR budget configuration. */
  @Remote('getBudgets')
  getBudgets(): ModelBudgetConfigDto {
    return this.store.getBudgets()
  }

  /** Update INR budget limits, thresholds, FX rate, and enforcement action. */
  @Remote('updateBudgets')
  updateBudgets(patch: ModelBudgetPatchDto): ModelBudgetConfigDto {
    const next = this.store.updateBudgets(patch)
    this.ctx.emit('forge-model-hub/changed')
    return next
  }

  /** Return the most recent routing decision explanation. */
  @Remote('lastDecision')
  lastDecision(): RoutingDecisionDto | null {
    return this.latestDecision
  }
}

export default ForgeModelHubService

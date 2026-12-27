/**
 * Human-facing slash commands backed by `ForgeModelHubService`:
 * `/models`, `/providers`, and `/routing` (`/model` stays owned by `ui-model-selection`).
 * @module @deepseek-ai/dsh-forge-model-hub
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandDefinition, CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import type {
  CloudProviderCatalogEntryDto,
  LocalRuntimeDescriptorDto,
  ModelHubOverviewDto,
  ModelRoutingConfigDto,
  ModelRoutingMode,
  ModelRoutingPatchDto,
} from './types.ts'

export interface ModelHubCommandBackend {
  overview(): Promise<ModelHubOverviewDto>
  providers(): readonly CloudProviderCatalogEntryDto[]
  localRuntimes(): readonly LocalRuntimeDescriptorDto[]
  updateRouting(patch: ModelRoutingPatchDto): ModelRoutingConfigDto
}

const VALID_MODES = new Set<ModelRoutingMode>(['manual', 'auto', 'budget', 'performance', 'local_first'])

export function registerForgeModelHubCommands(
  ctx: Context,
  backend: ModelHubCommandBackend,
): () => void {
  const modelsCmd: CommandDefinition = {
    definitionId: brandString<CommandDefinitionId>('forge-model-hub/models'),
    name: 'models',
    description: 'Show FORGE Model Hub overview, routing mode, and INR usage summary.',
    input: { hint: '[status]', attachments: false },
    async handler() {
      const ov = await backend.overview()
      const lines = [
        'FORGE Model Hub:',
        `  Active providers: ${ov.activeProviders.length > 0 ? ov.activeProviders.join(', ') : '(none connected)'}`,
        `  Available models: ${ov.availableModelCount}`,
        `  Routing mode: ${ov.routing.mode}${ov.routing.localOnly ? ' (local-only)' : ''}`,
        `  Usage today: ₹${ov.usageSummary.dailyInr.toFixed(2)} (${ov.usageSummary.totalRequests} total req, ${ov.usageSummary.localRequests} local)`,
        `  Budget status: ${ov.budgetStatus.level}`,
        `  Profiles: ${ov.profileCount}`,
      ]
      if (ov.lastDecision) {
        lines.push(`  Last route: ${ov.lastDecision.selectedProvider}/${ov.lastDecision.selectedModel} — ${ov.lastDecision.reason}`)
      }
      return { kind: 'success', text: lines.join('\n') }
    },
  }

  const providersCmd: CommandDefinition = {
    definitionId: brandString<CommandDefinitionId>('forge-model-hub/providers'),
    name: 'providers',
    description: 'List supported cloud providers and local model runtimes.',
    input: { hint: 'list', attachments: false },
    async handler() {
      const ov = await backend.overview()
      const cloud = backend.providers().map(p => `- ${p.displayName} (${p.id}) · ${p.apiFormat}`)
      const local = backend.localRuntimes().map(r => `- ${r.displayName} (${r.defaultEndpoint})`)
      return {
        kind: 'success',
        text: [
          `Connected in runtime: ${ov.activeProviders.length > 0 ? ov.activeProviders.join(', ') : 'none'}`,
          '',
          'Cloud providers:',
          ...cloud,
          '',
          'Local runtimes:',
          ...local,
        ].join('\n'),
      }
    },
  }

  const routingCmd: CommandDefinition = {
    definitionId: brandString<CommandDefinitionId>('forge-model-hub/routing'),
    name: 'routing',
    description: 'Inspect or switch Model Hub routing mode (manual|auto|budget|performance|local_first).',
    input: { hint: '[manual|auto|budget|performance|local_first]', attachments: false },
    async handler(invocation) {
      const arg = invocation.rawInput.trim().toLowerCase()
      if (!arg) {
        const cur = (await backend.overview()).routing
        return {
          kind: 'success',
          text: `Routing mode: ${cur.mode}\nLocal-only: ${cur.localOnly}\nAuto fallback: ${cur.autoFallback}\nFallback chain: ${cur.fallbackChain.length} model(s)`,
        }
      }
      if (!VALID_MODES.has(arg as ModelRoutingMode)) {
        return {
          kind: 'error',
          text: `Invalid routing mode "${arg}". Expected one of: manual, auto, budget, performance, local_first.`,
        }
      }
      const next = backend.updateRouting({ mode: arg as ModelRoutingMode })
      return { kind: 'success', text: `Model routing mode updated to: ${next.mode}` }
    },
  }

  const disposers = [
    ctx.commands.register(modelsCmd),
    ctx.commands.register(providersCmd),
    ctx.commands.register(routingCmd),
  ]
  return () => {
    for (const d of disposers) d()
  }
}

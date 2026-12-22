/**
 * Typert `@Remote` controller for `forgeModelRouter` backed strictly by the
 * shared `ctx.forgeModelRouter` singleton.
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  ForgeTaskClass,
  ModelCapabilityEntry,
  ProviderHealthState,
  RouteSelectionDecision,
} from '@deepseek-ai/dsh-forge-model-router'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { runForgeAction, unavailableServiceError } from '../errors.ts'
import type {
  ForgeModelClassifyRequest,
  ForgeModelHealthRequest,
  ForgeModelProjectOverrideRequest,
  ForgeModelRouteRequest,
  ForgeModelSyncRequest,
} from '../types.ts'
import { parseRequest } from '../validation.ts'

const taskClassSchema = z.enum([
  'code_generation',
  'debugging',
  'code_review',
  'planning',
  'research',
  'documentation',
  'tool_execution',
  'complex_reasoning',
])

const classifySchema = z.object({
  prompt: z.string().min(1),
  hasTools: z.boolean().optional(),
})

const routeRequestSchema = z.object({
  prompt: z.string().min(1),
  taskClass: taskClassSchema.optional(),
  projectId: z.string().optional(),
  requireToolCalling: z.boolean().optional(),
  requireStructuredOutput: z.boolean().optional(),
  requireVision: z.boolean().optional(),
  estimatedInputTokens: z.number().int().nonnegative().optional(),
  explicitRoute: z.object({
    provider: z.string().min(1),
    model: z.string().min(1),
  }).optional(),
})

const projectOverrideSchema = z.object({
  projectKey: z.string().min(1),
  defaultRoute: z.object({
    provider: z.string().min(1),
    model: z.string().min(1),
  }).optional(),
  lockExplicitModel: z.boolean().optional(),
  taskOverrides: z.record(taskClassSchema, z.object({
    provider: z.string().min(1),
    model: z.string().min(1),
  })).optional(),
})

const syncSchema = z.object({
  providerIds: z.array(z.string().min(1)).optional(),
})

const healthSchema = z.object({
  provider: z.string().min(1).optional(),
})

/** Remote controller exposing `forgeModelRouter` over the existing singleton service. */
export class ForgeModelRouterController extends TypertRemoteService {
  constructor(ctx: Context) {
    super(ctx, 'forgeModelRouterController', { namespace: 'forgeModelRouter' })
  }

  private requireService() {
    const service = this.ctx.get('forgeModelRouter')
    if (!service) throw unavailableServiceError('forgeModelRouter')
    return service
  }

  @Remote('listModels')
  listModels(): ModelCapabilityEntry[] {
    return this.requireService().listModels()
  }

  @Remote('syncDiscoveredModels')
  syncDiscoveredModels(request?: ForgeModelSyncRequest): Promise<number> {
    return runForgeAction('model-router', async () => {
      const input = request === undefined ? {} : parseRequest(syncSchema, request, 'forgeModelRouter.syncDiscoveredModels')
      return this.requireService().syncDiscoveredModels(input.providerIds)
    })
  }

  @Remote('classifyTask')
  classifyTask(request: ForgeModelClassifyRequest): ForgeTaskClass {
    const input = parseRequest(classifySchema, request, 'forgeModelRouter.classifyTask')
    return this.requireService().classifyTask(
      input.prompt,
      input.hasTools !== undefined ? { hasTools: input.hasTools } : undefined,
    )
  }

  @Remote('route')
  route(request: ForgeModelRouteRequest): Promise<RouteSelectionDecision> {
    return runForgeAction('model-router', () => {
      const input = parseRequest(routeRequestSchema, request, 'forgeModelRouter.route')
      return this.requireService().route({
        prompt: input.prompt,
        ...(input.taskClass !== undefined ? { taskClass: input.taskClass } : {}),
        ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
        ...(input.requireToolCalling !== undefined ? { requireToolCalling: input.requireToolCalling } : {}),
        ...(input.requireStructuredOutput !== undefined
          ? { requireStructuredOutput: input.requireStructuredOutput }
          : {}),
        ...(input.requireVision !== undefined ? { requireVision: input.requireVision } : {}),
        ...(input.estimatedInputTokens !== undefined ? { estimatedInputTokens: input.estimatedInputTokens } : {}),
        ...(input.explicitRoute !== undefined ? { explicitRoute: input.explicitRoute } : {}),
      })
    })
  }

  @Remote('setProjectOverride')
  setProjectOverride(request: ForgeModelProjectOverrideRequest): { ok: true } {
    const input = parseRequest(projectOverrideSchema, request, 'forgeModelRouter.setProjectOverride')
    this.requireService().setProjectOverride({
      projectKey: input.projectKey,
      ...(input.defaultRoute !== undefined ? { defaultRoute: input.defaultRoute } : {}),
      ...(input.lockExplicitModel !== undefined ? { lockExplicitModel: input.lockExplicitModel } : {}),
      ...(input.taskOverrides !== undefined ? { taskOverrides: input.taskOverrides } : {}),
    })
    return { ok: true }
  }

  @Remote('getProviderHealth')
  getProviderHealth(request?: ForgeModelHealthRequest): ProviderHealthState[] {
    const input = request === undefined ? {} : parseRequest(healthSchema, request, 'forgeModelRouter.getProviderHealth')
    return this.requireService().getProviderHealth(input.provider)
  }
}

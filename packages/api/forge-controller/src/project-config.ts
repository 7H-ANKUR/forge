/**
 * Shared non-secret project configuration persisted at `<projectRoot>/.forge/project.json`.
 * Synchronized across Desktop, Web, and CLI via the existing Cordis singletons.
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { detectPlaintextSecret } from '@deepseek-ai/dsh-forge-mcp-templates'
import { scanMemoryTextForSecrets } from '@deepseek-ai/dsh-forge-memory-store'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import type { ForgeProjectConfig, ForgeProjectConfigView } from './types.ts'

export const PROJECT_CONFIG_REL_PATH = '.forge/project.json'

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

const projectModelOverrideSchema = z.object({
  taskClass: z.union([taskClassSchema, z.literal('default')]),
  provider: z.string().min(1),
  model: z.string().min(1),
  requireToolCalling: z.boolean().optional(),
  requireStructuredOutput: z.boolean().optional(),
  requireVision: z.boolean().optional(),
})

const budgetConfigSchema = z.object({
  dailyLimitInr: z.number().positive().optional(),
  taskLimitInr: z.number().positive().optional(),
  projectLimitInr: z.number().positive().optional(),
  enforceHardLimit: z.boolean().optional(),
})

export const forgeProjectConfigSchema = z.object({
  version: z.literal(1).default(1),
  projectKey: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/).optional(),
  skills: z.object({
    defaultRoutingMode: z.enum(['off', 'suggest', 'auto']).optional(),
  }).optional(),
  codeGraph: z.object({
    enableWatcher: z.boolean().optional(),
    maxFileSizeBytes: z.number().int().positive().max(16 * 1024 * 1024).optional(),
    extraIgnoredDirs: z.array(z.string().min(1)).optional(),
  }).optional(),
  memory: z.object({
    enablePreStepContext: z.boolean().optional(),
    enableTurnEpisodes: z.boolean().optional(),
    maxMemoryTokens: z.number().int().positive().max(8000).optional(),
  }).optional(),
  modelRouter: z.object({
    overrides: z.array(projectModelOverrideSchema).optional(),
  }).optional(),
  budgets: budgetConfigSchema.optional(),
  mcp: z.object({
    presetPath: z.string().min(1).optional(),
  }).optional(),
  updatedAt: z.number().int().optional(),
})

function assertNoSecretsInConfig(serialized: string): void {
  if (detectPlaintextSecret(serialized) !== undefined) {
    throw new RemoteError(
      'forge/permission-denied',
      'Project configuration must never contain plaintext API keys, tokens, or secrets.',
      { resource: 'project-config', reason: 'SECRET_DETECTED' },
    )
  }
  const memoryScan = scanMemoryTextForSecrets(serialized, 'project.json')
  if (memoryScan.length > 0) {
    throw new RemoteError(
      'forge/permission-denied',
      `Project configuration rejected: secret-like content detected (${memoryScan.map(f => f.kind).join(', ')}).`,
      { resource: 'project-config', reason: 'SECRET_DETECTED' },
    )
  }
}

function projectIdForRoot(ctx: Context, projectRoot: string): string {
  const store = ctx.get('forgeMemoryStore')
  if (store) return store.resolveIdentity(projectRoot).projectId
  return projectRoot
}

/** Read `<projectRoot>/.forge/project.json` (returning default version-1 config when absent). */
export async function readProjectConfig(ctx: Context, projectRoot: string): Promise<ForgeProjectConfigView> {
  const configPath = join(projectRoot, PROJECT_CONFIG_REL_PATH)
  const projectId = projectIdForRoot(ctx, projectRoot)
  if (!existsSync(configPath)) {
    return {
      projectRoot,
      projectId,
      configPath,
      exists: false,
      config: { version: 1 },
    }
  }
  const raw = await readFile(configPath, 'utf8')
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch (error) {
    throw new RemoteError(
      'forge/rejected',
      `Failed to parse project configuration at "${configPath}".`,
      { subsystem: 'project-config', code: 'INVALID_JSON' },
      { cause: error },
    )
  }
  const parsed = forgeProjectConfigSchema.safeParse(json)
  if (!parsed.success) {
    throw new RemoteError(
      'gateway/bad-request',
      `Invalid project configuration at "${configPath}": ${parsed.error.issues.map(i => i.message).join('; ')}`,
      { issues: parsed.error.issues },
    )
  }
  return {
    projectRoot,
    projectId,
    configPath,
    exists: true,
    config: parsed.data as ForgeProjectConfig,
  }
}

/** Validate, persist, and propagate project configuration to mounted FORGE singletons. */
export async function writeProjectConfig(
  ctx: Context,
  projectRoot: string,
  config: ForgeProjectConfig,
): Promise<ForgeProjectConfigView> {
  const parsed = forgeProjectConfigSchema.safeParse({
    ...config,
    version: 1,
    updatedAt: Date.now(),
  })
  if (!parsed.success) {
    throw new RemoteError(
      'gateway/bad-request',
      `Invalid project configuration: ${parsed.error.issues.map(i => i.message).join('; ')}`,
      { issues: parsed.error.issues },
    )
  }

  const normalized = parsed.data as ForgeProjectConfig
  const serialized = `${JSON.stringify(normalized, null, 2)}\n`
  assertNoSecretsInConfig(serialized)

  const configPath = join(projectRoot, PROJECT_CONFIG_REL_PATH)
  await mkdir(dirname(configPath), { recursive: true })
  await writeFile(configPath, serialized, 'utf8')

  const projectId = projectIdForRoot(ctx, projectRoot)

  // Propagate applicable non-secret settings to existing mounted singletons.
  const skills = ctx.get('forgeSkills')
  const mode = normalized.skills?.defaultRoutingMode
  if (skills && mode !== undefined) {
    try {
      await skills.setMode(mode, projectRoot)
    } catch {
      // Best-effort sync when the external Rust worker is unavailable in test/dev setups.
    }
  }

  const router = ctx.get('forgeModelRouter')
  if (router && normalized.modelRouter?.overrides && normalized.modelRouter.overrides.length > 0) {
    const taskOverrides: Partial<Record<import('@deepseek-ai/dsh-forge-model-router').ForgeTaskClass, { provider: string; model: string }>> = {}
    let defaultRoute: { provider: string; model: string } | undefined
    for (const override of normalized.modelRouter.overrides) {
      if (override.taskClass === 'default') {
        defaultRoute = { provider: override.provider, model: override.model }
      } else {
        taskOverrides[override.taskClass] = { provider: override.provider, model: override.model }
      }
    }
    router.setProjectOverride({
      projectKey: normalized.projectKey ?? projectId,
      ...(defaultRoute !== undefined ? { defaultRoute } : {}),
      ...(Object.keys(taskOverrides).length > 0 ? { taskOverrides } : {}),
    })
  }

  const usage = ctx.get('forgeUsage')
  if (usage && normalized.budgets) {
    usage.setBudgets(normalized.budgets)
  }

  return {
    projectRoot,
    projectId,
    configPath,
    exists: true,
    config: normalized,
  }
}

/**
 * Shared FORGE CLI subcommands (`status`, `memory`, `index`, `usage`, `mcp`)
 * delegating directly to the same Cordis services and per-project SQLite /
 * `$DSH_HOME` storage used by Desktop and Web.
 */

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Command, CommanderError } from 'commander'
import { Context } from '@deepseek-ai/cordis'
import { readProjectConfig } from '@deepseek-ai/dsh-api-forge-controller'
import { CodeGraphIndexer, GraphQueryEngine } from '@deepseek-ai/dsh-forge-code-graph'
import ForgeMcpTemplatesService from '@deepseek-ai/dsh-forge-mcp-templates'
import ForgeMemoryStoreService, {
  ProjectMemoryRepository,
  retrieveHybridMemories,
  type MemoryCategory,
} from '@deepseek-ai/dsh-forge-memory-store'
import { cleanupAndDeduplicateMemories, reconcileProjectMemories } from '@deepseek-ai/dsh-forge-memory'
import ForgeUsageService from '@deepseek-ai/dsh-forge-usage'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'

function handleCommanderExit(error: unknown): number {
  if (error instanceof CommanderError) return error.exitCode
  console.error(error instanceof Error ? error.message : String(error))
  return 1
}

async function withMemoryStore<T>(
  projectRoot: string,
  fn: (ctx: Context, storeService: ForgeMemoryStoreService, absRoot: string) => Promise<T>,
): Promise<T> {
  const absRoot = resolve(projectRoot)
  const ctx = new Context()
  const fiber = ctx.plugin(ForgeMemoryStoreService)
  await fiber.await()
  try {
    const storeService = ctx.get('forgeMemoryStore')
    if (!storeService) throw new Error('forgeMemoryStore service unavailable')
    return await fn(ctx, storeService, absRoot)
  } finally {
    await ctx.fiber.dispose()
  }
}

async function withUsageService<T>(fn: (usage: ForgeUsageService) => Promise<T> | T): Promise<T> {
  const ctx = new Context()
  const fiber = ctx.plugin(ForgeUsageService, { autoRecordSessionUsage: false })
  await fiber.await()
  try {
    const usage = ctx.get('forgeUsage')
    if (!usage) throw new Error('forgeUsage service unavailable')
    return await fn(usage)
  } finally {
    await ctx.fiber.dispose()
  }
}

async function withMcpTemplates<T>(fn: (mcp: ForgeMcpTemplatesService) => Promise<T> | T): Promise<T> {
  const ctx = new Context()
  const fiber = ctx.plugin(ForgeMcpTemplatesService, {
    enforcePermissions: false,
    sanitizeToolOutput: false,
  })
  await fiber.await()
  try {
    const mcp = ctx.get('forgeMcpTemplates')
    if (!mcp) throw new Error('forgeMcpTemplates service unavailable')
    return await fn(mcp)
  } finally {
    await ctx.fiber.dispose()
  }
}

/** `forge status` — unified shared runtime and project status. */
export async function runStatusCli(argv: string[]): Promise<number> {
  const program = new Command()
  program
    .name('forge status')
    .description('Show unified FORGE project status across code graph, memory, usage, MCP, and config')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--json', 'Output JSON')
    .exitOverride()
    .action(async (opts: { project: string; json?: boolean }) => {
      const absRoot = resolve(opts.project)
      const home = resolveDshHome()
      const status = await withMemoryStore(absRoot, async (ctx, storeService) => {
        const store = await storeService.openProject(absRoot)
        const repo = new ProjectMemoryRepository(store)
        const graphStats = store.getStats()
        const memStats = repo.getMemoryStats()
        const projectCfg = await readProjectConfig(ctx, absRoot)
        const usage = await withUsageService(u => u.usageSummary({ projectId: absRoot }))
        const mcpPresetPath = join(absRoot, '.forge', 'mcp.json')
        let mcpServerCount = 0
        if (existsSync(mcpPresetPath)) {
          mcpServerCount = await withMcpTemplates(async (mcp) => {
            const preset = await mcp.loadProjectPreset(absRoot)
            return preset.servers.length
          })
        }
        return {
          home,
          projectRoot: absRoot,
          projectId: store.identity.projectId,
          configExists: projectCfg.exists,
          codeGraph: {
            files: graphStats.fileCount,
            symbols: graphStats.symbolCount,
            relationships: graphStats.relationshipCount,
          },
          memory: memStats,
          usage: {
            totalRequests: usage.totalRequests,
            totalTokens: usage.totalTokens,
            totalCostInr: usage.totalCostInr,
          },
          mcp: {
            presetExists: existsSync(mcpPresetPath),
            servers: mcpServerCount,
          },
        }
      })

      if (opts.json) {
        console.log(JSON.stringify(status, null, 2))
        return
      }
      console.log('FORGE Status')
      console.log(`Home         : ${status.home}`)
      console.log(`Project      : ${status.projectRoot} (${status.projectId.slice(0, 12)})`)
      console.log(`Config       : ${status.configExists ? '.forge/project.json' : '(defaults)'}`)
      console.log(`Code Graph   : ${status.codeGraph.files} files, ${status.codeGraph.symbols} symbols, ${status.codeGraph.relationships} edges`)
      console.log(`Memory       : ${status.memory.activeEntries} active, ${status.memory.staleEntries} stale, ${status.memory.invalidatedEntries} invalidated`)
      console.log(`Usage (INR)  : ${status.usage.totalRequests} reqs, ${status.usage.totalTokens} tokens, INR ${status.usage.totalCostInr.toFixed(2)}`)
      console.log(`MCP Preset   : ${status.mcp.presetExists ? `${status.mcp.servers} servers` : 'none'}`)
    })

  try {
    await program.parseAsync(argv, { from: 'user' })
    return 0
  } catch (error) {
    return handleCommanderExit(error)
  }
}

/** `forge index` — incremental or full code graph indexing sharing `memory.sqlite`. */
export async function runIndexCli(argv: string[]): Promise<number> {
  const program = new Command()
  program
    .name('forge index')
    .description('Index a workspace into FORGE Code Graph (shared memory.sqlite)')
    .argument('[dir]', 'Project root directory', process.cwd())
    .option('--full', 'Force full re-index')
    .option('--summary', 'Print architecture summary after indexing')
    .option('--json', 'Output JSON')
    .exitOverride()
    .action(async (dir: string, opts: { full?: boolean; summary?: boolean; json?: boolean }) => {
      await withMemoryStore(dir, async (_ctx, storeService, absRoot) => {
        const store = await storeService.openProject(absRoot)
        const indexer = new CodeGraphIndexer(absRoot, store)
        try {
          const result = await indexer.indexWorkspace({ forceFullReindex: Boolean(opts.full) })
          const arch = opts.summary ? new GraphQueryEngine(store).architectureSummary() : undefined
          if (opts.json) {
            console.log(JSON.stringify(arch ? { index: result, summary: arch } : result, null, 2))
            return
          }
          console.log(`Indexed ${result.filesScanned} files (${result.filesAdded} added, ${result.filesModified} modified, ${result.filesDeleted} deleted)`)
          console.log(`Graph: ${result.symbolsWritten} symbols, ${result.relationshipsWritten} relationships in ${result.durationMs}ms`)
          if (arch) {
            console.log(`Architecture total: ${arch.fileCount} files, ${arch.symbolCount} symbols, ${arch.relationshipCount} edges`)
          }
        } finally {
          await indexer.dispose()
        }
      })
    })

  try {
    await program.parseAsync(argv, { from: 'user' })
    return 0
  } catch (error) {
    return handleCommanderExit(error)
  }
}

/** `forge memory` — inspect, search, remember, forget, reconcile, and clean up project memory. */
export async function runMemoryCli(argv: string[]): Promise<number> {
  const program = new Command()
  program
    .name('forge memory')
    .description('Manage FORGE Persistent Project Memory')
    .exitOverride()

  program
    .command('stats')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--json', 'Output JSON')
    .action(async (opts: { project: string; json?: boolean }) => {
      await withMemoryStore(opts.project, async (_ctx, storeService, absRoot) => {
        const store = await storeService.openProject(absRoot)
        const stats = new ProjectMemoryRepository(store).getMemoryStats()
        if (opts.json) {
          console.log(JSON.stringify(stats, null, 2))
          return
        }
        console.log(`Memory stats (${absRoot}): active=${stats.activeEntries} stale=${stats.staleEntries} invalidated=${stats.invalidatedEntries}`)
      })
    })

  program
    .command('search')
    .argument('<query...>', 'Search terms')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--category <cat>', 'Filter by semantic|decision|episodic')
    .option('--include-stale', 'Include stale or invalidated memories')
    .option('--limit <n>', 'Max results', '10')
    .option('--json', 'Output JSON')
    .action(async (
      parts: string[],
      opts: { project: string; category?: string; includeStale?: boolean; limit: string; json?: boolean },
    ) => {
      const query = parts.join(' ').trim()
      const limit = Number.parseInt(opts.limit, 10) || 10
      await withMemoryStore(opts.project, async (_ctx, storeService, absRoot) => {
        const store = await storeService.openProject(absRoot)
        const repo = new ProjectMemoryRepository(store)
        const res = retrieveHybridMemories(store, repo, {
          query,
          ...(opts.category ? { category: opts.category as MemoryCategory } : {}),
          includeStale: Boolean(opts.includeStale),
          limit,
        })
        if (opts.json) {
          console.log(JSON.stringify(res, null, 2))
          return
        }
        if (res.items.length === 0) {
          console.log('No matching memories found.')
          return
        }
        for (const item of res.items) {
          console.log(`[${item.category}/${item.validityStatus}] ${item.id} — ${item.title} (conf ${item.confidence.toFixed(2)})`)
        }
      })
    })

  program
    .command('forget')
    .argument('<memoryId>', 'Memory entry id')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--reason <text>', 'Reason for forgetting', 'Forgotten via forge memory CLI')
    .option('--delete', 'Permanently delete instead of invalidate')
    .action(async (memoryId: string, opts: { project: string; reason: string; delete?: boolean }) => {
      await withMemoryStore(opts.project, async (_ctx, storeService, absRoot) => {
        const store = await storeService.openProject(absRoot)
        const repo = new ProjectMemoryRepository(store)
        if (opts.delete) {
          await repo.deleteMemory(memoryId)
          console.log(`Deleted memory ${memoryId}`)
        } else {
          await repo.invalidateMemory(memoryId, opts.reason)
          console.log(`Invalidated memory ${memoryId}`)
        }
      })
    })

  program
    .command('reconcile')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--json', 'Output JSON')
    .action(async (opts: { project: string; json?: boolean }) => {
      await withMemoryStore(opts.project, async (_ctx, storeService, absRoot) => {
        const store = await storeService.openProject(absRoot)
        const repo = new ProjectMemoryRepository(store)
        const report = await reconcileProjectMemories(store, repo, absRoot)
        if (opts.json) {
          console.log(JSON.stringify(report, null, 2))
          return
        }
        console.log(
          `Reconciled ${report.checkedEntries} memories `
          + `(${report.invalidatedDeleted} invalidated, ${report.renamesMigrated} renamed, ${report.markedStale} stale)`,
        )
      })
    })

  program
    .command('cleanup')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--json', 'Output JSON')
    .action(async (opts: { project: string; json?: boolean }) => {
      await withMemoryStore(opts.project, async (_ctx, storeService, absRoot) => {
        const store = await storeService.openProject(absRoot)
        const repo = new ProjectMemoryRepository(store)
        const report = await cleanupAndDeduplicateMemories(store, repo)
        if (opts.json) {
          console.log(JSON.stringify(report, null, 2))
          return
        }
        console.log(`Cleanup complete: ${report.duplicatesMerged} deduplicated, ${report.inactivePruned} pruned`)
      })
    })

  try {
    await program.parseAsync(argv, { from: 'user' })
    return 0
  } catch (error) {
    return handleCommanderExit(error)
  }
}

/** `forge usage` — inspect token usage, INR costs, and budget status. */
export async function runUsageCli(argv: string[]): Promise<number> {
  const program = new Command()
  program
    .name('forge usage')
    .description('Inspect FORGE token usage and INR spending')
    .exitOverride()

  program
    .command('summary', { isDefault: true })
    .option('--project <dir>', 'Optional project filter')
    .option('--json', 'Output JSON')
    .action(async (opts: { project?: string; json?: boolean }) => {
      await withUsageService((usage) => {
        const filter = opts.project ? { projectId: resolve(opts.project) } : undefined
        const summary = usage.usageSummary(filter)
        if (opts.json) {
          console.log(JSON.stringify(summary, null, 2))
          return
        }
        console.log('FORGE Usage Summary')
        console.log(`Requests     : ${summary.totalRequests}`)
        console.log(`Tokens       : ${summary.totalTokens} (prompt=${summary.promptTokens}, completion=${summary.completionTokens})`)
        console.log(`Spend (INR)  : total=${summary.totalCostInr.toFixed(2)} (measured=${summary.measuredCostInr.toFixed(2)}, estimated=${summary.estimatedCostInr.toFixed(2)})`)
      })
    })

  program
    .command('log')
    .option('--project <dir>', 'Optional project filter')
    .option('--limit <n>', 'Max rows', '25')
    .option('--json', 'Output JSON')
    .action(async (opts: { project?: string; limit: string; json?: boolean }) => {
      const limit = Number.parseInt(opts.limit, 10) || 25
      await withUsageService((usage) => {
        const entries = usage.usageLog({
          ...(opts.project ? { projectId: resolve(opts.project) } : {}),
          limit,
        })
        if (opts.json) {
          console.log(JSON.stringify(entries, null, 2))
          return
        }
        if (entries.length === 0) {
          console.log('No usage records found.')
          return
        }
        for (const e of entries) {
          console.log(`${e.provider}/${e.model}\t${e.totalTokens ?? 0} tok\t${e.costOrigin}\t${e.costInr !== null ? `INR ${e.costInr.toFixed(4)}` : 'unpriced'}`)
        }
      })
    })

  try {
    await program.parseAsync(argv, { from: 'user' })
    return 0
  } catch (error) {
    return handleCommanderExit(error)
  }
}

/** `forge mcp` — inspect MCP templates and manage per-project `.forge/mcp.json` presets. */
export async function runMcpCli(argv: string[]): Promise<number> {
  const program = new Command()
  program
    .name('forge mcp')
    .description('Manage FORGE MCP templates and per-project presets')
    .exitOverride()

  program
    .command('templates')
    .option('--query <q>', 'Optional search filter', '')
    .option('--json', 'Output JSON')
    .action(async (opts: { query: string; json?: boolean }) => {
      await withMcpTemplates((mcp) => {
        const list = mcp.searchTemplates(opts.query)
        if (opts.json) {
          console.log(JSON.stringify(list, null, 2))
          return
        }
        for (const tpl of list) {
          console.log(`${tpl.id}\t[${tpl.transport}/${tpl.permissionLevel}]\t${tpl.description}`)
        }
      })
    })

  program
    .command('list', { isDefault: true })
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--json', 'Output JSON')
    .action(async (opts: { project: string; json?: boolean }) => {
      const absRoot = resolve(opts.project)
      const presetPath = join(absRoot, '.forge', 'mcp.json')
      if (!existsSync(presetPath)) {
        console.log(opts.json ? '[]' : `No MCP preset found at ${presetPath}`)
        return
      }
      await withMcpTemplates(async (mcp) => {
        const preset = await mcp.loadProjectPreset(absRoot)
        if (opts.json) {
          console.log(JSON.stringify(preset, null, 2))
          return
        }
        for (const srv of preset.servers) {
          console.log(`${srv.name}\t[${srv.transport}/${srv.permissionLevel}/${srv.enabled ? 'enabled' : 'disabled'}]`)
        }
      })
    })

  try {
    await program.parseAsync(argv, { from: 'user' })
    return 0
  } catch (error) {
    return handleCommanderExit(error)
  }
}

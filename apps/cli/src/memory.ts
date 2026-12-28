/**
 * `forge memory` — terminal management for FORGE Phase 5 Persistent Project Memory.
 * Reuses `ProjectMemoryStore` and `redactMemorySecrets` over the exact same isolated
 * `$DSH_HOME/forge-memory/<projectId>/memory.sqlite` database used by Desktop & Web.
 * @module @deepseek-ai/dsh/memory
 */

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Command, CommanderError } from 'commander'
import { containsMemorySecret, redactMemorySecrets } from '@deepseek-ai/dsh-forge-memory'
import {
  computeProjectIdentity,
  ProjectMemoryStore,
  type MemoryType,
} from '@deepseek-ai/dsh-forge-memory-store'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'

function parseMemoryType(raw: string | undefined): MemoryType | undefined {
  if (!raw) return undefined
  const lower = raw.toLowerCase()
  if (lower === 'semantic' || lower === 'decision' || lower === 'episode') return lower
  throw new Error(`Invalid memory type "${raw}" (expected semantic, decision, or episode).`)
}

async function openProjectStore(projectDir: string, createIfMissing: boolean): Promise<ProjectMemoryStore | null> {
  const root = resolve(projectDir)
  const storageBaseDir = join(resolveDshHome(), 'forge-memory')
  const identity = computeProjectIdentity(root, { storageBaseDir })
  if (!createIfMissing && !existsSync(identity.dbPath)) {
    return null
  }
  const store = new ProjectMemoryStore({ identity })
  await store.ensureProject()
  return store
}

function contentHash(memoryType: string, title: string, content: string): string {
  const seed = `${memoryType}\0${title.trim().toLowerCase()}\0${content.trim().toLowerCase()}`
  return createHash('sha256').update(seed, 'utf8').digest('hex')
}

export async function runMemoryCli(argv: readonly string[]): Promise<number> {
  const program = new Command()
  let commandExitCode = 0
  program
    .name('forge memory')
    .description('Manage persistent FORGE project memories (semantic, decision, episode)')
    .exitOverride()

  program
    .command('status')
    .description('Show memory overview and validity counts for a project')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--json', 'Output JSON', false)
    .action(async (opts: { project: string; json: boolean }) => {
      const store = await openProjectStore(opts.project, false)
      if (!store) {
        if (opts.json) {
          console.log(JSON.stringify({ initialized: false, totalCount: 0, project: resolve(opts.project) }))
        } else {
          console.log(`Project Memory is not initialized yet for ${resolve(opts.project)}.`)
        }
        return
      }
      try {
        const overview = store.getMemoryOverview()
        if (opts.json) {
          console.log(JSON.stringify({ initialized: true, ...overview }, null, 2))
        } else {
          console.log(`Project Memory — ${resolve(opts.project)}`)
          console.log(`  Total: ${String(overview.totalCount)} (semantic: ${String(overview.semanticCount)}, decision: ${String(overview.decisionCount)}, episode: ${String(overview.episodeCount)})`)
          console.log(`  Valid: ${String(overview.validCount)} | Stale: ${String(overview.staleCount)} | Needs review: ${String(overview.needsVerificationCount)} | Invalidated: ${String(overview.invalidatedCount)}`)
        }
      } finally {
        await store.close()
      }
    })

  program
    .command('list')
    .description('List stored memories for a project')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--type <type>', 'Filter by memory type (semantic|decision|episode)')
    .option('--limit <n>', 'Maximum results', '50')
    .option('--json', 'Output JSON', false)
    .action(async (opts: { project: string; type?: string; limit: string; json: boolean }) => {
      const memoryType = parseMemoryType(opts.type)
      const limit = Math.max(1, Number.parseInt(opts.limit, 10) || 50)
      const store = await openProjectStore(opts.project, false)
      if (!store) {
        if (opts.json) console.log('[]')
        else console.log('No memories stored for this project yet.')
        return
      }
      try {
        const items = store.listMemories({
          ...(memoryType ? { memoryType } : {}),
          limit,
        })
        if (opts.json) {
          console.log(JSON.stringify(items, null, 2))
          return
        }
        if (items.length === 0) {
          console.log('No matching memories found.')
          return
        }
        for (const item of items) {
          console.log(`[${item.memoryType}/${item.validityStatus}] ${item.id} — ${redactMemorySecrets(item.title)}`)
        }
      } finally {
        await store.close()
      }
    })

  program
    .command('search <query>')
    .description('Search project memories via FTS5')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--type <type>', 'Filter by memory type (semantic|decision|episode)')
    .option('--limit <n>', 'Maximum results', '15')
    .option('--json', 'Output JSON', false)
    .action(async (query: string, opts: { project: string; type?: string; limit: string; json: boolean }) => {
      const memoryType = parseMemoryType(opts.type)
      const limit = Math.max(1, Number.parseInt(opts.limit, 10) || 15)
      const store = await openProjectStore(opts.project, false)
      if (!store) {
        if (opts.json) console.log('[]')
        else console.log('No memories stored for this project yet.')
        return
      }
      try {
        const matches = store.searchMemoriesFts(query, limit * 2)
        const details = matches
          .map(m => store.getMemoryDetail(m.memory.id))
          .filter((d): d is NonNullable<typeof d> => d !== null && (!memoryType || d.memoryType === memoryType))
          .slice(0, limit)
        if (opts.json) {
          console.log(JSON.stringify(details, null, 2))
          return
        }
        if (details.length === 0) {
          console.log(`No memories matched "${query}".`)
          return
        }
        for (const d of details) {
          console.log(`[${d.memoryType}/${d.validityStatus}] ${d.id} — ${redactMemorySecrets(d.title)}`)
        }
      } finally {
        await store.close()
      }
    })

  program
    .command('show <id>')
    .description('Inspect one project memory record and its evidence')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--json', 'Output JSON', false)
    .action(async (id: string, opts: { project: string; json: boolean }) => {
      const store = await openProjectStore(opts.project, false)
      if (!store) {
        console.error(`Memory "${id}" not found (project store not initialized).`)
        process.exitCode = 1
        return
      }
      try {
        const detail = store.getMemoryDetail(id)
        if (!detail) {
          console.error(`Memory "${id}" not found.`)
          process.exitCode = 1
          return
        }
        if (opts.json) {
          console.log(JSON.stringify(detail, null, 2))
          return
        }
        console.log(`${redactMemorySecrets(detail.title)} (${detail.memoryType}, ${detail.validityStatus})`)
        console.log(`ID: ${detail.id} · Confidence: ${String(Math.round(detail.confidence * 100))}%`)
        console.log('')
        console.log(redactMemorySecrets(detail.content))
        if (detail.rationale) console.log(`\nRationale: ${redactMemorySecrets(detail.rationale)}`)
        if (detail.evidence.length > 0) {
          console.log('\nEvidence:')
          for (const ev of detail.evidence) {
            console.log(`  - [${ev.verified ? 'verified' : 'unverified'}] ${ev.sourceType}: ${redactMemorySecrets(ev.reference)}`)
          }
        }
      } finally {
        await store.close()
      }
    })

  program
    .command('add')
    .description('Add a user memory note (secrets are rejected or redacted)')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--type <type>', 'Memory type (semantic|decision|episode)', 'semantic')
    .requiredOption('--title <title>', 'Short memory title')
    .requiredOption('--content <content>', 'Memory body content')
    .option('--rationale <text>', 'Optional rationale (for decisions)')
    .option('--json', 'Output JSON', false)
    .action(async (opts: {
      project: string
      type: string
      title: string
      content: string
      rationale?: string
      json: boolean
    }) => {
      const memoryType = parseMemoryType(opts.type) ?? 'semantic'
      const hasSecret = containsMemorySecret(opts.title)
        || containsMemorySecret(opts.content)
        || (opts.rationale !== undefined && containsMemorySecret(opts.rationale))
      if (hasSecret) {
        console.error('forge memory add: refused to store a detectable secret or credential literal.')
        commandExitCode = 1
        return
      }
      const store = await openProjectStore(opts.project, true)
      if (!store) return
      try {
        const result = await store.upsertMemory({
          memoryType,
          title: opts.title.trim(),
          summary: opts.content.trim().slice(0, 180),
          content: opts.content.trim(),
          ...(opts.rationale ? { rationale: opts.rationale.trim() } : {}),
          contentHash: contentHash(memoryType, opts.title, opts.content),
          sourceType: 'user',
          confidence: 0.9,
          validityStatus: 'valid',
          lastVerifiedAt: Date.now(),
          evidence: [{
            sourceType: 'user',
            reference: 'cli:forge memory add',
            verified: true,
          }],
        })
        if (opts.json) {
          console.log(JSON.stringify(result, null, 2))
        } else {
          console.log(`${result.deduplicated ? 'Updated existing' : 'Saved'} memory ${result.detail.id}: ${result.detail.title}`)
        }
      } finally {
        await store.close()
      }
    })

  program
    .command('forget <id>')
    .description('Permanently forget one memory record')
    .option('--project <dir>', 'Project root directory', process.cwd())
    .option('--yes', 'Skip interactive confirmation', false)
    .option('--json', 'Output JSON', false)
    .action(async (id: string, opts: { project: string; yes: boolean; json: boolean }) => {
      if (!opts.yes) {
        if (!process.stdin.isTTY) {
          console.error('forge memory forget: non-interactive shell requires --yes to confirm deletion.')
          commandExitCode = 1
          return
        }
        const rl = createInterface({ input: process.stdin, output: process.stdout })
        try {
          const answer = (await rl.question(`Permanently forget memory "${id}"? [y/N] `)).trim().toLowerCase()
          if (answer !== 'y' && answer !== 'yes') {
            console.log('Cancelled.')
            return
          }
        } finally {
          rl.close()
        }
      }
      const store = await openProjectStore(opts.project, false)
      if (!store) {
        console.error(`Memory "${id}" not found.`)
        commandExitCode = 1
        return
      }
      try {
        const deleted = await store.deleteMemory(id)
        if (!deleted) {
          console.error(`Memory "${id}" not found.`)
          commandExitCode = 1
          return
        }
        if (opts.json) {
          console.log(JSON.stringify({ deleted: true, id }))
        } else {
          console.log(`Forgot memory ${id}.`)
        }
      } finally {
        await store.close()
      }
    })

  try {
    await program.parseAsync([...argv], { from: 'user' })
    return commandExitCode
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode
    console.error(`forge memory: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

/** Shared FORGE Skills Vault CLI backed by the native Rust SQLite FTS5 engine. */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { Command, CommanderError } from 'commander'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import {
  RustSkillsWorker,
  resolveBuiltinGapSkillsDir,
  resolveSkillsEngineBinary,
  type SkillRoutingMode,
  type SkillSourceType,
  type SkillTrustLevel,
} from '@deepseek-ai/dsh-forge-skills'

const execFileAsync = promisify(execFile)

function openWorker(): RustSkillsWorker {
  const home = resolveDshHome()
  return new RustSkillsWorker({
    dbPath: join(home, 'skill-vault', 'index.sqlite'),
    cacheRoot: join(home, 'skill-vault'),
  })
}

async function ensureBuiltinSeeded(worker: RustSkillsWorker): Promise<void> {
  await worker.ping()
  const gapDir = resolveBuiltinGapSkillsDir()
  if (gapDir !== undefined && existsSync(gapDir)) {
    await worker.ingestDir(gapDir, 'builtin', 'builtin://forge')
  }
}

export async function runSkillsCli(argv: string[]): Promise<number> {
  const program = new Command()
  program
    .name('forge skills')
    .description('Manage FORGE Agent Skills Vault, discovery, routing mode, and trust')
    .exitOverride()

  let worker: RustSkillsWorker | null = null
  const withWorker = async <T>(fn: (w: RustSkillsWorker) => Promise<T>): Promise<T> => {
    worker = openWorker()
    try {
      await ensureBuiltinSeeded(worker)
      return await fn(worker)
    } finally {
      await worker.dispose()
      worker = null
    }
  }

  program
    .command('status')
    .description('Show routing mode and indexed Vault counts')
    .option('--project <dir>', 'Optional project root for project-scoped mode')
    .option('--json', 'Output JSON')
    .action(async (opts: { project?: string; json?: boolean }) => {
      await withWorker(async (w) => {
        const [{ mode }, skills] = await Promise.all([
          w.getMode(opts.project),
          w.list(undefined, true),
        ])
        if (opts.json) {
          console.log(JSON.stringify({
            mode,
            projectRoot: opts.project ?? null,
            totalCount: skills.length,
            enabledCount: skills.filter(s => s.enabled).length,
          }, null, 2))
          return
        }
        console.log('FORGE Skills Engine')
        console.log(`Routing mode : ${mode}${opts.project ? ` (project: ${opts.project})` : ''}`)
        console.log(`Indexed      : ${skills.length} skills (${skills.filter(s => s.enabled).length} enabled)`)
      })
    })

  program
    .command('list')
    .description('List skills stored in the Vault')
    .argument('[filter]', 'Optional substring filter')
    .option('--all', 'Include disabled and rejected skills')
    .option('--json', 'Output JSON')
    .action(async (filter: string | undefined, opts: { all?: boolean; json?: boolean }) => {
      await withWorker(async (w) => {
        const skills = await w.list(filter, Boolean(opts.all))
        if (opts.json) {
          console.log(JSON.stringify(skills, null, 2))
          return
        }
        if (skills.length === 0) {
          console.log('No skills found.')
          return
        }
        for (const s of skills) {
          const state = s.enabled ? 'enabled' : 'disabled'
          console.log(`${s.name}\t[${s.source_type}/${s.trust_level}/${state}]\t${s.description}`)
        }
      })
    })

  program
    .command('search')
    .description('Search the Skill Vault via SQLite FTS5')
    .argument('<query...>', 'Search terms')
    .option('--limit <n>', 'Maximum matches', '15')
    .option('--json', 'Output JSON')
    .action(async (queryParts: string[], opts: { limit: string; json?: boolean }) => {
      const query = queryParts.join(' ').trim()
      const limit = Number.parseInt(opts.limit, 10) || 15
      await withWorker(async (w) => {
        const hits = await w.search(query, limit)
        if (opts.json) {
          console.log(JSON.stringify(hits, null, 2))
          return
        }
        if (hits.length === 0) {
          console.log(`No skills matched "${query}".`)
          return
        }
        for (const h of hits) {
          console.log(`${h.summary.name}\t(score=${h.score.toFixed(2)}, ${h.summary.trust_level})\t${h.summary.description}`)
        }
      })
    })

  program
    .command('info')
    .description('Inspect full provenance and supporting files for a skill')
    .argument('<name>', 'Skill name or ID')
    .option('--json', 'Output JSON')
    .action(async (name: string, opts: { json?: boolean }) => {
      await withWorker(async (w) => {
        const detail = await w.get(name)
        if (!detail) {
          console.error(`Skill "${name}" not found.`)
          process.exitCode = 1
          return
        }
        if (opts.json) {
          console.log(JSON.stringify(detail, null, 2))
          return
        }
        const s = detail.summary
        console.log(`Name        : ${s.name}`)
        console.log(`Description : ${s.description}`)
        console.log(`Source      : ${s.source_type}${s.source_repository ? ` (${s.source_repository})` : ''} @ ${s.source_path}`)
        console.log(`Trust       : ${s.trust_level}`)
        console.log(`Validation  : ${s.validation_status}`)
        console.log(`Enabled     : ${s.enabled}`)
        console.log(`Scripts     : ${s.has_scripts}`)
        console.log(`Files       : ${detail.files.map(f => f.relative_path).join(', ') || 'none'}`)
      })
    })

  program
    .command('mode')
    .description('Get or set the skill routing mode (off, suggest, auto)')
    .argument('[mode]', 'New mode: off | suggest | auto')
    .option('--project <dir>', 'Apply or read project-specific override')
    .action(async (modeArg: string | undefined, opts: { project?: string }) => {
      await withWorker(async (w) => {
        if (modeArg === undefined) {
          const res = await w.getMode(opts.project)
          console.log(res.mode)
          return
        }
        const lower = modeArg.toLowerCase()
        if (lower !== 'off' && lower !== 'suggest' && lower !== 'auto') {
          throw new Error(`Invalid mode "${modeArg}". Expected off | suggest | auto.`)
        }
        const mode: SkillRoutingMode = lower
        await w.setMode(mode, opts.project)
        console.log(`Skill routing mode set to "${mode}"${opts.project ? ` for ${opts.project}` : ' (global)'}.`)
      })
    })

  program
    .command('install')
    .description('Import skills from a Git URL or local directory (no scripts executed)')
    .argument('<source>', 'Git HTTPS/SSH URL or local directory path')
    .option('--source-type <type>', 'Source classification: git | local | project | user | official_catalog')
    .action(async (source: string, opts: { sourceType?: string }) => {
      const isRemote = /^(https?:\/\/|git@|ssh:\/\/|file:\/\/)/iu.test(source)
      await withWorker(async (w) => {
        const rep = isRemote
          ? await w.ingestGit(source, (opts.sourceType as SkillSourceType | undefined) ?? 'git')
          : await w.ingestDir(source, (opts.sourceType as SkillSourceType | undefined) ?? 'user', source)
        console.log(
          `Installed from ${source}: ${rep.imported} imported, ${rep.updated} updated, ${rep.unchanged} unchanged, ${rep.rejected} rejected.`,
        )
      })
    })

  program
    .command('sync')
    .description('Sync the curated rmyndharis/antigravity-skills catalog')
    .option('--repo <url>', 'Override Antigravity repository URL', 'https://github.com/rmyndharis/antigravity-skills.git')
    .option('--subpath <path>', 'Subdirectory inside repository', 'skills')
    .action(async (opts: { repo: string; subpath: string }) => {
      await withWorker(async (w) => {
        const rep = await w.ingestGit(opts.repo, 'official_catalog', opts.subpath)
        console.log(
          `Synced Antigravity catalog: ${rep.imported} imported, ${rep.updated} updated, ${rep.unchanged} unchanged, ${rep.rejected} rejected.`,
        )
      })
    })

  program
    .command('enable')
    .description('Enable a skill in the Vault')
    .argument('<name>', 'Skill name or ID')
    .action(async (name: string) => {
      await withWorker(async (w) => {
        await w.setEnabled(name, true)
        console.log(`Enabled "${name}".`)
      })
    })

  program
    .command('disable')
    .description('Disable a skill in the Vault')
    .argument('<name>', 'Skill name or ID')
    .action(async (name: string) => {
      await withWorker(async (w) => {
        await w.setEnabled(name, false)
        console.log(`Disabled "${name}".`)
      })
    })

  program
    .command('trust')
    .description('Update trust classification for a skill')
    .argument('<name>', 'Skill name or ID')
    .argument('<level>', 'builtin | user_trusted | imported_reviewed | imported_unreviewed | rejected')
    .action(async (name: string, level: string) => {
      const valid = new Set<SkillTrustLevel>(['builtin', 'user_trusted', 'imported_reviewed', 'imported_unreviewed', 'rejected'])
      if (!valid.has(level as SkillTrustLevel)) {
        throw new Error(`Invalid trust level "${level}".`)
      }
      await withWorker(async (w) => {
        await w.setTrust(name, level as SkillTrustLevel)
        console.log(`Trust level for "${name}" set to "${level}".`)
      })
    })

  program
    .command('remove')
    .description('Remove a skill from the Vault')
    .argument('<name>', 'Skill name or ID')
    .action(async (name: string) => {
      await withWorker(async (w) => {
        await w.remove(name)
        console.log(`Removed "${name}".`)
      })
    })

  program
    .command('eval')
    .description('Run Gate G1 benchmark evaluation on a labeled dataset')
    .requiredOption('--dataset <path>', 'Path to eval dataset JSON')
    .action(async (opts: { dataset: string }) => {
      const home = resolveDshHome()
      const bin = resolveSkillsEngineBinary()
      const { stdout } = await execFileAsync(bin, [
        'eval',
        '--db', join(home, 'skills-vault.sqlite'),
        '--cache', join(home, 'skills-cache'),
        '--dataset', opts.dataset,
      ])
      console.log(stdout)
    })

  try {
    const effectiveArgv = argv.length === 0 ? ['status'] : argv
    await program.parseAsync(effectiveArgv, { from: 'user' })
    return typeof process.exitCode === 'number' ? process.exitCode : 0
  } catch (err) {
    if (err instanceof CommanderError) return err.exitCode
    const raw = err instanceof Error ? err.message : String(err)
    const message = raw.replace(/^forge-skills:\s*/, '')
    if (message.includes('ENOENT') && message.includes('forge-skills-engine')) {
      console.error('forge skills: skills engine binary is missing (forge-skills-engine not found on this machine).')
      console.error('  Install or build the skills engine, then run this command again.')
    } else {
      console.error(`forge skills: ${message}`)
    }
    return 1
  }
}

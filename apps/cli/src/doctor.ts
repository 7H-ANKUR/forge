/**
 * `forge doctor` — comprehensive, secret-safe diagnostics for the local FORGE CLI,
 * runtime, credentials, providers, Skills Engine, Project Memory, and Code Graph.
 * @module @deepseek-ai/dsh/doctor
 */

import { existsSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join, resolve } from 'node:path'
import { Command, CommanderError } from 'commander'
import { resolveSkillsEngineBinary } from '@deepseek-ai/dsh-forge-skills'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { createCliCredentials, listProvidersSummary } from './provider.ts'
import { createTheme, resolveCliInstallRoot } from './terminal.ts'

export type CheckState = 'ok' | 'warn' | 'fail' | 'info'

export interface DoctorCheck {
  readonly id: string
  readonly name: string
  readonly state: CheckState
  readonly detail: string
  readonly hint?: string
}

export interface DoctorReport {
  readonly version: string
  readonly platform: string
  readonly arch: string
  readonly nodeVersion: string
  readonly installRoot: string | null
  readonly dshHome: string
  readonly workspace: string
  readonly ok: boolean
  readonly checks: readonly DoctorCheck[]
}

function probeTcp(host: string, port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolveDone) => {
    const socket = createConnection({ host, port })
    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolveDone(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => { finish(true) })
    socket.once('timeout', () => { finish(false) })
    socket.once('error', () => { finish(false) })
  })
}

async function checkSqlite(): Promise<DoctorCheck> {
  try {
    const mod = await import('node:sqlite')
    if (typeof mod.DatabaseSync !== 'function') {
      return {
        id: 'sqlite',
        name: 'SQLite (node:sqlite)',
        state: 'fail',
        detail: 'DatabaseSync export missing',
        hint: 'Use Node.js >=24.22.3 (or install the standalone FORGE CLI bundle).',
      }
    }
    const db = new mod.DatabaseSync(':memory:')
    try {
      db.exec('CREATE VIRTUAL TABLE _fts_check USING fts5(content)')
      return { id: 'sqlite', name: 'SQLite (node:sqlite + FTS5)', state: 'ok', detail: 'Available with FTS5' }
    } finally {
      db.close()
    }
  } catch (error) {
    return {
      id: 'sqlite',
      name: 'SQLite (node:sqlite)',
      state: 'fail',
      detail: error instanceof Error ? error.message : String(error),
      hint: 'Ensure node:sqlite is available (Node.js >=24.22.3 or bundled CLI runtime).',
    }
  }
}

async function checkProvidersAndCredentials(home: string): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = []
  let creds: Awaited<ReturnType<typeof createCliCredentials>> | undefined
  try {
    creds = await createCliCredentials(home)
    checks.push({
      id: 'credentials',
      name: 'Credential backend',
      state: 'ok',
      detail: 'Local/OS credential provider initialized (secrets redacted)',
    })
    const summary = await listProvidersSummary(home, creds)
    const configured = summary.providers.filter(p => p.credentialConfigured)
    if (configured.length === 0) {
      checks.push({
        id: 'providers',
        name: 'AI providers',
        state: 'warn',
        detail: 'No providers configured yet',
        hint: 'Run "forge provider add openai --default" (or another provider) to connect a model.',
      })
    } else {
      const def = summary.defaultProvider && summary.defaultModel
        ? `, default: ${summary.defaultProvider}/${summary.defaultModel}`
        : ''
      checks.push({
        id: 'providers',
        name: 'AI providers',
        state: 'ok',
        detail: `${String(configured.length)} configured${def}`,
      })
    }
  } catch (error) {
    checks.push({
      id: 'credentials',
      name: 'Credential backend',
      state: 'warn',
      detail: error instanceof Error ? error.message : String(error),
      hint: 'Verify file permissions on $DSH_HOME/.credentials.yaml and OS keyring availability.',
    })
  } finally {
    await creds?.dispose()
  }
  return checks
}

async function checkProjectStorage(home: string, workspaceRoot: string): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = []
  const baseDir = join(home, 'forge-memory')
  try {
    const { computeProjectIdentity, ProjectMemoryStore } = await import('@deepseek-ai/dsh-forge-memory-store')
    const id = computeProjectIdentity(workspaceRoot, { storageBaseDir: baseDir })
    if (!existsSync(id.dbPath)) {
      checks.push({
        id: 'memory',
        name: 'Project Memory',
        state: 'info',
        detail: 'Not initialized yet for this workspace',
        hint: 'Run "forge memory add" or open this workspace in FORGE to initialize memory.',
      })
      checks.push({
        id: 'code-graph',
        name: 'Code Graph',
        state: 'info',
        detail: 'Not indexed yet for this workspace',
        hint: 'Run "/graph" inside FORGE or open this workspace in FORGE Desktop/Web.',
      })
      return checks
    }
    const store = new ProjectMemoryStore({ identity: id })
    try {
      const mem = store.getMemoryOverview()
      const graph = store.getStats()
      checks.push({
        id: 'memory',
        name: 'Project Memory',
        state: mem.staleCount > 0 ? 'warn' : 'ok',
        detail: `${String(mem.totalCount)} memories (${String(mem.staleCount)} stale)`,
        ...(mem.staleCount > 0 ? { hint: 'Review stale memories with "forge memory list".' } : {}),
      })
      checks.push({
        id: 'code-graph',
        name: 'Code Graph',
        state: graph.fileCount > 0 ? 'ok' : 'info',
        detail: graph.fileCount > 0
          ? `${String(graph.fileCount)} files, ${String(graph.symbolCount)} symbols`
          : 'Database present, no files indexed yet',
      })
    } finally {
      await store.close()
    }
  } catch (error) {
    checks.push({
      id: 'memory',
      name: 'Project database',
      state: 'warn',
      detail: error instanceof Error ? error.message : String(error),
      hint: 'Check write permissions under $DSH_HOME/forge-memory.',
    })
  }
  return checks
}

async function checkLocalOllama(): Promise<DoctorCheck> {
  const reachable = await probeTcp('127.0.0.1', 11434, 300)
  return {
    id: 'local-models',
    name: 'Local models (Ollama)',
    state: reachable ? 'ok' : 'info',
    detail: reachable ? 'Reachable on 127.0.0.1:11434' : 'Not running on 127.0.0.1:11434 (optional)',
  }
}

function readInstallMetadata(installRoot: string | undefined): { valid: boolean; detail: string } {
  if (!installRoot) {
    return { valid: true, detail: `Source/package launch (${process.execPath})` }
  }
  const metaPath = join(installRoot, 'metadata.json')
  if (!existsSync(metaPath)) {
    return { valid: false, detail: `Portable root ${installRoot} missing metadata.json` }
  }
  try {
    const raw = JSON.parse(readFileSync(metaPath, 'utf8')) as { version?: string; platform?: string; arch?: string }
    return {
      valid: true,
      detail: `Portable install at ${installRoot} (${raw.platform ?? '?'}-${raw.arch ?? '?'}, v${raw.version ?? '?'})`,
    }
  } catch {
    return { valid: false, detail: `Could not parse ${metaPath}` }
  }
}

/** Collect all diagnostic checks without mutating user state or exposing secrets. */
export async function runDoctorChecks(version: string, workspaceDir: string = process.cwd()): Promise<DoctorReport> {
  const home = resolveDshHome()
  const workspace = resolve(workspaceDir)
  const installRoot = resolveCliInstallRoot()
  const checks: DoctorCheck[] = []

  const meta = readInstallMetadata(installRoot)
  checks.push({
    id: 'executable',
    name: 'CLI installation',
    state: meta.valid ? 'ok' : 'warn',
    detail: meta.detail,
    ...(!meta.valid ? { hint: 'Reinstall with the official installer script to repair metadata.' } : {}),
  })

  checks.push({
    id: 'runtime',
    name: 'Node.js runtime',
    state: 'ok',
    detail: `${process.version} (${process.platform}-${process.arch})`,
  })

  checks.push(await checkSqlite())

  checks.push({
    id: 'home',
    name: 'FORGE home ($DSH_HOME)',
    state: existsSync(home) ? 'ok' : 'info',
    detail: existsSync(home) ? home : `${home} (will be created on first write)`,
  })

  const skillsBin = resolveSkillsEngineBinary()
  const skillsExists = skillsBin.length > 0 && existsSync(skillsBin)
  const vaultPath = join(home, 'skill-vault', 'index.sqlite')
  checks.push({
    id: 'skills-engine',
    name: 'Skills Engine binary',
    state: skillsExists ? 'ok' : 'warn',
    detail: skillsExists ? `${skillsBin}${existsSync(vaultPath) ? ' (vault present)' : ''}` : 'forge-skills-engine binary not found',
    ...(!skillsExists ? { hint: 'Install the full FORGE CLI bundle or build native/forge-skills-engine.' } : {}),
  })

  const serverRunning = await probeTcp('127.0.0.1', 3080, 350)
  checks.push({
    id: 'server',
    name: 'Local server',
    state: serverRunning ? 'ok' : 'info',
    detail: serverRunning ? 'Running on http://127.0.0.1:3080' : 'Not running (start with "forge serve")',
  })

  checks.push(...await checkProvidersAndCredentials(home))
  checks.push(await checkLocalOllama())
  checks.push(...await checkProjectStorage(home, workspace))

  const hasFailure = checks.some(c => c.state === 'fail')
  return {
    version,
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    installRoot: installRoot ?? null,
    dshHome: home,
    workspace,
    ok: !hasFailure,
    checks,
  }
}

export async function runDoctorCli(argv: readonly string[], version: string): Promise<number> {
  const program = new Command()
  program
    .name('forge doctor')
    .description('Run secret-safe diagnostics for CLI installation, runtime, providers, skills, memory, and code graph')
    .option('--project <dir>', 'Workspace root to inspect', process.cwd())
    .option('--json', 'Output structured JSON', false)
    .exitOverride()

  let opts: { project: string; json: boolean }
  try {
    program.parse([...argv], { from: 'user' })
    opts = program.opts()
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode
    throw error
  }

  const report = await runDoctorChecks(version, opts.project)
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2))
    return report.ok ? 0 : 1
  }

  const theme = createTheme()
  console.log(`\n${theme.orange('◆')} ${theme.bold(`FORGE Doctor v${report.version}`)}\n`)
  for (const check of report.checks) {
    const marker = check.state === 'ok'
      ? theme.ok('✓')
      : check.state === 'warn'
        ? theme.warn('!')
        : check.state === 'fail'
          ? theme.err('✗')
          : theme.dim('·')
    console.log(`  ${marker} ${theme.label(check.name, 28)} ${check.detail}`)
    if (check.hint) {
      console.log(`    ${theme.dim('→ ' + check.hint)}`)
    }
  }
  const failCount = report.checks.filter(c => c.state === 'fail').length
  const warnCount = report.checks.filter(c => c.state === 'warn').length
  console.log('')
  if (failCount > 0) {
    console.log(theme.err(`${String(failCount)} check(s) failed, ${String(warnCount)} warning(s).`))
    return 1
  }
  if (warnCount > 0) {
    console.log(theme.warn(`Ready with ${String(warnCount)} warning(s).`))
    return 0
  }
  console.log(theme.ok('All checks passed.'))
  return 0
}

/**
 * `forge status` — honest health snapshot of the local FORGE installation,
 * server, providers, Skills Vault, Project Memory, and Code Graph.
 * @module @deepseek-ai/dsh/status
 */

import { existsSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join, resolve } from 'node:path'
import { Command, CommanderError } from 'commander'
import { resolveSkillsEngineBinary } from '@deepseek-ai/dsh-forge-skills'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { createCliCredentials, listProvidersSummary } from './provider.ts'

interface StatusReport {
  forgeVersion: string
  cliVersion: string
  dshHome: string
  activeWorkspace: string
  server: { host: string; port: number; status: 'running' | 'not_running' }
  providers: { status: 'configured' | 'not_configured' | 'unknown'; count: number; defaultModel: string | null }
  skillsEngine: { status: 'ready' | 'missing_binary'; binaryPath: string | null; vaultExists: boolean }
  projectMemory: { status: 'initialized' | 'not_initialized' | 'error'; dbPath: string | null; memoryCount: number | null }
  codeGraph: { status: 'indexed' | 'not_indexed' | 'unknown'; fileCount: number | null; symbolCount: number | null }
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

async function readProviderSummary(home: string): Promise<StatusReport['providers']> {
  let creds: Awaited<ReturnType<typeof createCliCredentials>> | undefined
  try {
    creds = await createCliCredentials(home)
    const summary = await listProvidersSummary(home, creds)
    const count = summary.providers.filter(p => p.credentialConfigured).length
    const defaultModel = summary.defaultProvider && summary.defaultModel
      ? `${summary.defaultProvider}/${summary.defaultModel}`
      : summary.defaultModel ?? null
    return { status: count > 0 || defaultModel ? 'configured' : 'not_configured', count, defaultModel }
  } catch {
    return { status: 'unknown', count: 0, defaultModel: null }
  } finally {
    await creds?.dispose()
  }
}

async function readProjectDbSummary(workspaceRoot: string, home: string): Promise<{
  memory: StatusReport['projectMemory']
  graph: StatusReport['codeGraph']
}> {
  const baseDir = join(home, 'forge-memory')
  try {
    const { computeProjectIdentity, ProjectMemoryStore } = await import('@deepseek-ai/dsh-forge-memory-store')
    const id = computeProjectIdentity(workspaceRoot, { storageBaseDir: baseDir })
    if (!existsSync(id.dbPath)) {
      return {
        memory: { status: 'not_initialized', dbPath: id.dbPath, memoryCount: null },
        graph: { status: 'not_indexed', fileCount: null, symbolCount: null },
      }
    }
    const store = new ProjectMemoryStore({ identity: id })
    try {
      const mem = store.getMemoryOverview()
      const graph = store.getStats()
      return {
        memory: { status: 'initialized', dbPath: id.dbPath, memoryCount: mem.totalCount },
        graph: {
          status: graph.fileCount > 0 ? 'indexed' : 'not_indexed',
          fileCount: graph.fileCount,
          symbolCount: graph.symbolCount,
        },
      }
    } finally {
      await store.close()
    }
  } catch {
    return {
      memory: { status: 'error', dbPath: null, memoryCount: null },
      graph: { status: 'unknown', fileCount: null, symbolCount: null },
    }
  }
}

export async function runStatusCli(argv: readonly string[], version: string): Promise<number> {
  const program = new Command()
  program
    .name('forge status')
    .description('Display real health and configuration status for FORGE')
    .option('--project <dir>', 'Workspace root to inspect', process.cwd())
    .option('--host <host>', 'Local server host to probe', '127.0.0.1')
    .option('--port <port>', 'Local server port to probe', '3080')
    .option('--json', 'Output structured JSON', false)
    .exitOverride()

  let opts: { project: string; host: string; port: string; json: boolean }
  try {
    program.parse([...argv], { from: 'user' })
    opts = program.opts()
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode
    throw error
  }

  const port = Number.parseInt(opts.port, 10)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`forge status: invalid port "${opts.port}".`)
    return 1
  }

  const home = resolveDshHome()
  const activeWorkspace = resolve(opts.project)
  const serverRunning = await probeTcp(opts.host, port)
  const providers = await readProviderSummary(home)
  const skillsBinary = resolveSkillsEngineBinary()
  const skillsReady = skillsBinary.length > 0 && existsSync(skillsBinary)
  const vaultPath = join(home, 'skill-vault', 'index.sqlite')
  const { memory, graph } = await readProjectDbSummary(activeWorkspace, home)

  const report: StatusReport = {
    forgeVersion: version,
    cliVersion: version,
    dshHome: home,
    activeWorkspace,
    server: { host: opts.host, port, status: serverRunning ? 'running' : 'not_running' },
    providers,
    skillsEngine: {
      status: skillsReady ? 'ready' : 'missing_binary',
      binaryPath: skillsReady ? skillsBinary : null,
      vaultExists: existsSync(vaultPath),
    },
    projectMemory: memory,
    codeGraph: graph,
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`FORGE Status (v${report.forgeVersion})`)
    console.log(`  Home:           ${report.dshHome}`)
    console.log(`  Workspace:      ${report.activeWorkspace}`)
    console.log(`  Server:         ${report.server.status} (${report.server.host}:${String(report.server.port)})`)
    console.log(`  Providers:      ${report.providers.status} (${String(report.providers.count)} configured${report.providers.defaultModel ? `, default: ${report.providers.defaultModel}` : ''})`)
    console.log(`  Skills Engine:  ${report.skillsEngine.status}${report.skillsEngine.vaultExists ? ' (vault present)' : ' (vault not yet created)'}`)
    console.log(`  Project Memory: ${report.projectMemory.status}${report.projectMemory.memoryCount !== null ? ` (${String(report.projectMemory.memoryCount)} memories)` : ''}`)
    console.log(`  Code Graph:     ${report.codeGraph.status}${report.codeGraph.fileCount !== null ? ` (${String(report.codeGraph.fileCount)} files, ${String(report.codeGraph.symbolCount ?? 0)} symbols)` : ''}`)
  }

  return report.skillsEngine.status === 'missing_binary' ? 2 : 0
}

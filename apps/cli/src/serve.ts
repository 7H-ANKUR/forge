/**
 * `forge serve` — launch the shared local FORGE Web/API runtime (`--profile web`)
 * with secure loopback defaults, port-conflict detection, and graceful shutdown.
 * @module @deepseek-ai/dsh/serve
 */

import { createServer } from 'node:net'
import { Command, CommanderError } from 'commander'
import { loadLayeredEnv, StartupError } from '@deepseek-ai/dsh-app-boot'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { runProfile, type RunProfileOptions } from './profile-boot.ts'
import { reportStartupFailure } from './startup-diagnostics.ts'

export interface ServeOptions {
  host: string
  port: number
  foreground: boolean
  allowPublic: boolean
}

function isLoopbackHost(host: string): boolean {
  const lower = host.trim().toLowerCase()
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '::1' || lower === '[::1]'
}

function checkPortAvailable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.unref()
    probe.once('error', () => { resolve(false) })
    probe.listen({ host, port }, () => {
      probe.close(() => { resolve(true) })
    })
  })
}

export async function runServeCli(
  argv: readonly string[],
  version: string,
  profileOptions: Pick<RunProfileOptions, 'packageManager'> = {},
): Promise<number> {
  const program = new Command()
  program
    .name('forge serve')
    .description('Start the shared local FORGE runtime server for Web and API clients')
    .option('--host <host>', 'Bind address (defaults to loopback 127.0.0.1)', '127.0.0.1')
    .option('--port <port>', 'TCP port to listen on', '3080')
    .option('--foreground', 'Run attached in the foreground (default)', true)
    .option('--allow-public', 'Explicitly permit non-loopback binding (use with caution)', false)
    .exitOverride()

  let opts: { host: string; port: string; foreground: boolean; allowPublic: boolean }
  try {
    program.parse([...argv], { from: 'user' })
    opts = program.opts()
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode
    throw error
  }

  const host = opts.host.trim()
  const port = Number.parseInt(opts.port, 10)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`forge serve: invalid port "${opts.port}" (expected 1..65535).`)
    return 1
  }
  if (!isLoopbackHost(host) && !opts.allowPublic) {
    console.error(
      `forge serve: refusing non-loopback bind "${host}" by default. `
      + 'Use 127.0.0.1/localhost or pass --allow-public explicitly.',
    )
    return 1
  }

  const available = await checkPortAvailable(host, port)
  if (!available) {
    console.error(
      `forge serve: port ${String(port)} on ${host} is already in use. `
      + 'Stop the existing FORGE instance or choose a different --port.',
    )
    return 1
  }

  const onSignal = (): void => {
    console.info('\nforge serve: shutting down...')
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  console.info(`FORGE v${version} — starting local runtime on http://${host}:${String(port)} (no browser auto-open)`)
  console.info(`Home: ${resolveDshHome()} · Press Ctrl+C to stop.`)
  try {
    await runProfile({
      environment: loadLayeredEnv('dsh'),
      profile: 'web',
      patchFiles: [],
      args: ['--host', host, '--port', String(port), '--no-open'],
      ...profileOptions,
    })
    return 0
  } catch (error) {
    if (error instanceof StartupError) {
      await reportStartupFailure(error, { home: resolveDshHome(), version, profile: 'web' })
      return 1
    }
    throw error
  } finally {
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
  }
}

/**
 * `forge run` — execute a FORGE agent task through the shared `headless` profile runtime.
 * Never bypasses existing permission presets or approval policies.
 * @module @deepseek-ai/dsh/run
 */

import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Command, CommanderError } from 'commander'
import { loadLayeredEnv, StartupError } from '@deepseek-ai/dsh-app-boot'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { runProfile, type RunProfileOptions } from './profile-boot.ts'
import { reportStartupFailure } from './startup-diagnostics.ts'

/** Exit code returned when a non-interactive run hits an approval gate. */
export const APPROVAL_REQUIRED_EXIT_CODE = 3

export async function runAgentCli(
  argv: readonly string[],
  version: string,
  profileOptions: Pick<RunProfileOptions, 'packageManager'> = {},
): Promise<number> {
  const program = new Command()
  program
    .name('forge run')
    .description('Execute a FORGE agent task using the shared local runtime (Skills, Code Graph, Memory, Routing)')
    .argument('<task>', 'Task prompt to send to the agent')
    .option('--project <dir>', 'Workspace directory to operate in', process.cwd())
    .option('--session <id>', 'Resume an existing session ID')
    .option('--model <model>', 'Model override passed to the headless runtime')
    .option('--profile <name>', 'Runtime profile to execute (defaults to headless)', 'headless')
    .option('--plan', 'Request plan-mode reasoning before editing', false)
    .option('--permission <preset>', 'Permission preset (must respect workspace policy)')
    .option('--output <file>', 'Write final summary output to a file')
    .option('--json', 'Emit structured JSON wrapper', false)
    .option('--yes', 'Confirm non-dangerous prompts only (never bypasses sandbox/approval policies)', false)
    .exitOverride()

  let task = ''
  let opts: {
    project: string
    session?: string
    model?: string
    profile: string
    plan: boolean
    permission?: string
    output?: string
    json: boolean
    yes: boolean
  }
  try {
    program.parse([...argv], { from: 'user' })
    task = (program.args[0] ?? '').trim()
    opts = program.opts()
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode
    throw error
  }

  if (!task) {
    console.error('forge run: a non-empty task prompt is required.')
    return 1
  }
  if (opts.profile.toLowerCase() === 'desktop') {
    console.error('forge run: profile "desktop" is reserved for the Electron application.')
    return 1
  }

  const interactive = process.stdin.isTTY && process.stdout.isTTY
  if (!interactive && opts.yes) {
    console.error(
      'forge run: note — --yes does NOT bypass destructive or sandbox approval gates in non-interactive mode.',
    )
  }

  const prompt = opts.plan ? `/plan ${task}` : task
  const headlessArgs: string[] = [prompt]
  if (opts.session) headlessArgs.push('--resume', opts.session)
  if (opts.model) headlessArgs.push('--model', opts.model)
  if (opts.permission) headlessArgs.push('--permission', opts.permission)

  const originalCwd = process.cwd()
  const targetDir = resolve(opts.project)
  const startedAt = Date.now()
  try {
    process.chdir(targetDir)
    await runProfile({
      environment: loadLayeredEnv('dsh'),
      profile: opts.profile,
      patchFiles: [],
      args: headlessArgs,
      ...profileOptions,
    })
    const durationMs = Date.now() - startedAt
    const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0
    const summary = {
      ok: exitCode === 0,
      exitCode,
      project: targetDir,
      profile: opts.profile,
      model: opts.model ?? null,
      interactive,
      durationMs,
    }
    if (opts.output) {
      await writeFile(resolve(originalCwd, opts.output), JSON.stringify(summary, null, 2), 'utf8')
    }
    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2))
    }
    return exitCode
  } catch (error) {
    if (error instanceof StartupError) {
      await reportStartupFailure(error, { home: resolveDshHome(), version, profile: opts.profile })
      return 1
    }
    const message = error instanceof Error ? error.message : String(error)
    if (/approval required|needs approval/iu.test(message)) {
      if (opts.json) {
        console.log(JSON.stringify({ ok: false, status: 'approval_required', message }, null, 2))
      } else {
        console.error(`forge run: approval required (${message}). Re-run interactively to approve.`)
      }
      return APPROVAL_REQUIRED_EXIT_CODE
    }
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: message }, null, 2))
    } else {
      console.error(`forge run: ${message}`)
    }
    return 1
  } finally {
    try { process.chdir(originalCwd) } catch {}
  }
}

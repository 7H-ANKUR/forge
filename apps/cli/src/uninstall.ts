/**
 * `forge uninstall` — safely remove ONLY the standalone FORGE CLI installation files
 * and its owned PATH entry while preserving `$DSH_HOME`, sessions, skills, memory,
 * and project data.
 * @module @deepseek-ai/dsh/uninstall
 */

import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { promisify } from 'node:util'
import { Command, CommanderError } from 'commander'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { resolveCliInstallRoot } from './terminal.ts'

const execFileAsync = promisify(execFile)

/** Verify `dir` genuinely looks like a standalone FORGE CLI installation before deleting anything. */
export function isVerifiedCliInstallRoot(dir: string): boolean {
  const abs = resolve(dir)
  if (abs === resolve('/') || abs.length < 6) return false
  const metaPath = join(abs, 'metadata.json')
  if (!existsSync(metaPath) || !existsSync(join(abs, 'bin'))) return false
  try {
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as { product?: string }
    return parsed.product === 'forge-cli'
  } catch {
    return false
  }
}

async function removeOwnedWindowsPath(binDir: string): Promise<string> {
  const escaped = binDir.replaceAll("'", "''")
  const script = [
    '$ErrorActionPreference = "Stop"',
    `$target = [IO.Path]::GetFullPath('${escaped}').TrimEnd('\\','/')`,
    '$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)',
    'if (-not $key) { Write-Output "none"; exit 0 }',
    'try {',
    '  $raw = $key.GetValue("Path", $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)',
    '  if (-not ($raw -is [string])) { Write-Output "none"; exit 0 }',
    '  $kind = $key.GetValueKind("Path")',
    '  $parts = @($raw.Split(";"))',
    '  $kept = @($parts | Where-Object {',
    '    $e = [Environment]::ExpandEnvironmentVariables($_.Trim().Trim(\'"\'))',
    '    try { [IO.Path]::GetFullPath($e).TrimEnd("\\","/") -ine $target } catch { $true }',
    '  })',
    '  if ($kept.Count -ne $parts.Count) {',
    '    $key.SetValue("Path", ($kept -join ";"), $kind)',
    '    Write-Output "removed"',
    '  } else { Write-Output "absent" }',
    '} finally { $key.Dispose() }',
  ].join('\n')
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
  })
  return stdout.trim()
}

export async function runUninstallCli(argv: readonly string[]): Promise<number> {
  const program = new Command()
  program
    .name('forge uninstall')
    .description('Remove the standalone FORGE CLI installation while preserving $DSH_HOME and all project data')
    .option('--install-dir <dir>', 'Explicit CLI install root directory')
    .option('--dry-run', 'Show what would be removed without changing anything', false)
    .option('--yes', 'Skip interactive confirmation', false)
    .exitOverride()

  let opts: { installDir?: string; dryRun: boolean; yes: boolean }
  try {
    program.parse([...argv], { from: 'user' })
    opts = program.opts()
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode
    throw error
  }

  const candidate = opts.installDir ? resolve(opts.installDir) : resolveCliInstallRoot()
  if (!candidate) {
    console.error('forge uninstall: no standalone FORGE CLI installation root detected.')
    console.error('  If you installed via Desktop or a source checkout, remove it from Windows Settings / your clone.')
    console.error('  Or pass --install-dir <path> explicitly.')
    return 1
  }

  const home = resolve(resolveDshHome())
  if (candidate === home || basename(candidate).toLowerCase() === '.dsh') {
    console.error(`forge uninstall: refusing to touch user data directory "${candidate}".`)
    return 1
  }
  if (!isVerifiedCliInstallRoot(candidate)) {
    console.error(`forge uninstall: "${candidate}" does not have a verified FORGE CLI metadata.json manifest.`)
    console.error('  Refusing to delete an unverified path.')
    return 1
  }

  const binDir = join(candidate, 'bin')
  console.log(`FORGE CLI uninstall target : ${candidate}`)
  console.log(`PATH entry to remove       : ${binDir}`)
  console.log(`User data preserved        : ${home} (sessions, providers, skills, memory)`)

  if (opts.dryRun) {
    console.log('\nDry run complete — no files or PATH entries were modified.')
    return 0
  }

  if (!opts.yes) {
    if (!process.stdin.isTTY) {
      console.error('forge uninstall: refusing non-interactive uninstall without --yes.')
      return 1
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      const answer = (await rl.question('Proceed with uninstalling FORGE CLI? [y/N] ')).trim().toLowerCase()
      if (answer !== 'y' && answer !== 'yes') {
        console.log('Cancelled.')
        return 0
      }
    } finally {
      rl.close()
    }
  }

  if (process.platform === 'win32') {
    try {
      const result = await removeOwnedWindowsPath(binDir)
      if (result === 'removed') console.log(`Removed "${binDir}" from user PATH.`)
    } catch (error) {
      console.warn(`Warning: could not update user PATH automatically: ${error instanceof Error ? error.message : String(error)}`)
    }
    // Running Windows executables cannot delete themselves synchronously. Schedule cleanup.
    const { spawn } = await import('node:child_process')
    const escaped = candidate.replaceAll("'", "''")
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      `Start-Sleep -Milliseconds 600; Remove-Item -LiteralPath '${escaped}' -Recurse -Force -ErrorAction SilentlyContinue`,
    ], { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
    console.log(`Scheduled removal of "${candidate}" after exit. User data in "${home}" is preserved.`)
    return 0
  }

  await rm(candidate, { recursive: true, force: true })
  console.log(`Removed "${candidate}". User data in "${home}" is preserved.`)
  console.log(`Note: if you added "${binDir}" manually to your shell profile, remove that line.`)
  return 0
}

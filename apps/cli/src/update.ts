/**
 * `forge update` — check GitHub Releases for a newer FORGE CLI bundle, verify SHA-256
 * fail-closed, stage into a temporary sibling directory, and update safely while
 * preserving `$DSH_HOME` and all user data.
 * @module @deepseek-ai/dsh/update
 */

import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createWriteStream, existsSync, renameSync, rmSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { Command, CommanderError } from 'commander'
import {
  FORGE_GITHUB_API_RELEASES,
  FORGE_GITHUB_RELEASES_URL,
  resolveCliInstallRoot,
  startProgress,
} from './terminal.ts'

const execFileAsync = promisify(execFile)

interface GitHubAsset {
  readonly name: string
  readonly browser_download_url: string
}

interface GitHubRelease {
  readonly tag_name: string
  readonly prerelease: boolean
  readonly draft: boolean
  readonly assets: readonly GitHubAsset[]
}

export function expectedAssetName(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  if (platform === 'win32' && arch === 'x64') return 'forge-windows-x64.zip'
  if (platform === 'linux' && arch === 'x64') return 'forge-linux-x64.tar.gz'
  return null
}

/** Parse a `SHA256SUMS.txt` file and return the expected hex digest for `fileName`. */
export function parseSha256Sums(content: string, fileName: string): string | null {
  for (const line of content.split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/u.exec(trimmed)
    if (!match) continue
    const hash = (match[1] ?? '').toLowerCase()
    const target = (match[2] ?? '').trim().replace(/^\.\//u, '')
    if (target === fileName) return hash
  }
  return null
}

export async function sha256File(filePath: string): Promise<string> {
  const bytes = await readFile(filePath)
  return createHash('sha256').update(bytes).digest('hex')
}

function normalizeVersion(tag: string): string {
  return tag.trim().replace(/^v/u, '')
}

async function resolveTargetRelease(
  channel: 'stable' | 'nightly',
  requestedVersion: string | undefined,
): Promise<GitHubRelease> {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'forge-cli-updater',
  }
  if (requestedVersion) {
    const tag = requestedVersion.startsWith('v') ? requestedVersion : `v${requestedVersion}`
    const res = await fetch(`${FORGE_GITHUB_API_RELEASES}/tags/${encodeURIComponent(tag)}`, { headers })
    if (!res.ok) {
      throw new Error(`Release "${tag}" not found (HTTP ${String(res.status)}). Check ${FORGE_GITHUB_RELEASES_URL}`)
    }
    return await res.json() as GitHubRelease
  }

  const res = await fetch(`${FORGE_GITHUB_API_RELEASES}?per_page=20`, { headers })
  if (res.status === 403 || res.status === 429) {
    throw new Error('GitHub API rate limit reached. Try again later or specify --version explicitly.')
  }
  if (!res.ok) {
    throw new Error(`Could not query GitHub Releases (HTTP ${String(res.status)}).`)
  }
  const releases = (await res.json() as GitHubRelease[]).filter(r => !r.draft)
  if (releases.length === 0) {
    throw new Error(`No published releases found at ${FORGE_GITHUB_RELEASES_URL}.`)
  }
  if (channel === 'nightly') {
    const first = releases[0]
    if (!first) throw new Error('No nightly or prerelease builds available.')
    return first
  }
  const stable = releases.find(r => !r.prerelease)
  if (!stable) {
    throw new Error('No stable release found yet. Pass --channel nightly to check prereleases.')
  }
  return stable
}

async function downloadToFile(url: string, destination: string): Promise<void> {
  const res = await fetch(url, { headers: { 'User-Agent': 'forge-cli-updater' } })
  if (!res.ok || !res.body) {
    throw new Error(`Download failed for ${url} (HTTP ${String(res.status)}).`)
  }
  const nodeStream = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream)
  await pipeline(nodeStream, createWriteStream(destination))
}

async function extractArchive(archivePath: string, extractDir: string): Promise<void> {
  await mkdir(extractDir, { recursive: true })
  if (archivePath.endsWith('.zip')) {
    if (process.platform === 'win32') {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${archivePath.replaceAll("'", "''")}' -DestinationPath '${extractDir.replaceAll("'", "''")}' -Force`,
      ], { windowsHide: true })
      return
    }
    await execFileAsync('unzip', ['-q', '-o', archivePath, '-d', extractDir])
    return
  }
  await execFileAsync('tar', ['-xzf', archivePath, '-C', extractDir])
}

export async function runUpdateCli(argv: readonly string[], currentVersion: string): Promise<number> {
  const program = new Command()
  program
    .name('forge update')
    .description('Check and install verified updates for the standalone FORGE CLI')
    .option('--check', 'Check for updates without installing', false)
    .option('--channel <channel>', 'Release channel: stable | nightly', 'stable')
    .option('--version <version>', 'Install an explicit release version (e.g. 0.3.0-rc.4)')
    .option('--yes', 'Proceed without prompting', false)
    .option('--json', 'Output structured JSON', false)
    .exitOverride()

  let opts: { check: boolean; channel: string; version?: string; yes: boolean; json: boolean }
  try {
    program.parse([...argv], { from: 'user' })
    opts = program.opts()
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode
    throw error
  }

  const channel = opts.channel === 'nightly' ? 'nightly' : opts.channel === 'stable' ? 'stable' : null
  if (!channel) {
    console.error(`forge update: invalid channel "${opts.channel}" (expected stable or nightly).`)
    return 1
  }

  const assetName = expectedAssetName()
  if (!assetName) {
    console.error(`forge update: unsupported platform/architecture (${process.platform}-${process.arch}).`)
    return 1
  }

  const spinner = startProgress('Checking GitHub Releases', { enabled: !opts.json })
  let release: GitHubRelease
  try {
    release = await resolveTargetRelease(channel, opts.version)
    spinner.succeed(`Resolved release ${release.tag_name}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    spinner.fail(message)
    if (opts.json) console.log(JSON.stringify({ ok: false, error: message }, null, 2))
    return 1
  }

  const targetVersion = normalizeVersion(release.tag_name)
  const asset = release.assets.find(a => a.name === assetName)
  const checksumAsset = release.assets.find(a => a.name === 'SHA256SUMS.txt')
  const upToDate = targetVersion === normalizeVersion(currentVersion) && !opts.version

  if (opts.check || upToDate) {
    const payload = {
      ok: true,
      currentVersion,
      availableVersion: targetVersion,
      tag: release.tag_name,
      channel,
      assetAvailable: Boolean(asset),
      checksumAvailable: Boolean(checksumAsset),
      upToDate,
    }
    if (opts.json) {
      console.log(JSON.stringify(payload, null, 2))
    } else if (upToDate) {
      console.log(`FORGE CLI is up to date (v${currentVersion}).`)
    } else {
      console.log(`Current: v${currentVersion}`)
      console.log(`Available: v${targetVersion} (${release.tag_name})`)
      if (!asset || !checksumAsset) {
        console.log(`Warning: missing ${!asset ? assetName : 'SHA256SUMS.txt'} on this release.`)
      } else {
        console.log('Run "forge update --yes" to download, verify SHA-256, and update.')
      }
    }
    return 0
  }

  if (!asset) {
    const message = `Release ${release.tag_name} does not include ${assetName}.`
    console.error(`forge update: ${message}`)
    return 1
  }
  if (!checksumAsset) {
    const message = `Release ${release.tag_name} is missing SHA256SUMS.txt — refusing unverified update.`
    console.error(`forge update: ${message}`)
    return 1
  }

  const installRoot = resolveCliInstallRoot()
  if (!installRoot) {
    console.error(
      'forge update: this CLI is running from a source checkout or Desktop-managed carrier, not a standalone install.',
    )
    console.error('  To update a source checkout, pull from Git and rebuild. To update Desktop, use the Desktop app.')
    return 1
  }

  const workDir = await mkdtemp(join(tmpdir(), 'forge-update-'))
  try {
    const dl = startProgress(`Downloading ${assetName}`, { enabled: !opts.json })
    const archivePath = join(workDir, assetName)
    const sumsPath = join(workDir, 'SHA256SUMS.txt')
    await downloadToFile(checksumAsset.browser_download_url, sumsPath)
    const expectedHash = parseSha256Sums(await readFile(sumsPath, 'utf8'), assetName)
    if (!expectedHash) {
      dl.fail(`SHA256SUMS.txt does not contain an entry for ${assetName}.`)
      return 1
    }
    await downloadToFile(asset.browser_download_url, archivePath)
    dl.update('Verifying SHA-256 integrity')
    const actualHash = await sha256File(archivePath)
    if (actualHash !== expectedHash) {
      dl.fail(`SHA-256 mismatch! Expected ${expectedHash}, got ${actualHash}. Aborting.`)
      return 1
    }
    dl.succeed(`Verified SHA-256 (${actualHash.slice(0, 12)}…)`)

    const extractDir = join(workDir, 'extracted')
    const extractProgress = startProgress('Extracting verified release', { enabled: !opts.json })
    await extractArchive(archivePath, extractDir)
    const stagedRoot = existsSync(join(extractDir, 'forge', 'metadata.json'))
      ? join(extractDir, 'forge')
      : extractDir
    if (!existsSync(join(stagedRoot, 'metadata.json')) || !existsSync(join(stagedRoot, 'bin'))) {
      extractProgress.fail('Downloaded archive does not contain a valid FORGE CLI layout.')
      return 1
    }
    extractProgress.succeed('Extracted verified bundle')

    // On Windows, running executables cannot be unlinked in place. Stage alongside installRoot
    // and hand off atomic rename/rollback to a detached PowerShell helper after we exit.
    const parent = dirname(resolve(installRoot))
    const pendingDir = join(parent, `.forge-update-${targetVersion}`)
    await rm(pendingDir, { recursive: true, force: true })
    renameSync(stagedRoot, pendingDir)

    if (process.platform === 'win32') {
      const helperScript = join(workDir, 'apply-update.ps1')
      const backupDir = join(parent, '.forge-backup-prev')
      await writeFile(helperScript, [
        'Start-Sleep -Milliseconds 600',
        `$target = '${resolve(installRoot).replaceAll("'", "''")}'`,
        `$pending = '${pendingDir.replaceAll("'", "''")}'`,
        `$backup = '${backupDir.replaceAll("'", "''")}'`,
        'if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue }',
        'try {',
        '  if (Test-Path -LiteralPath $target) { Move-Item -LiteralPath $target -Destination $backup -Force }',
        '  Move-Item -LiteralPath $pending -Destination $target -Force',
        '  Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue',
        '} catch {',
        '  if ((Test-Path -LiteralPath $backup) -and -not (Test-Path -LiteralPath $target)) {',
        '    Move-Item -LiteralPath $backup -Destination $target -Force',
        '  }',
        '  exit 1',
        '}',
      ].join('\r\n'), 'utf8')
      const { spawn } = await import('node:child_process')
      const child = spawn('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', helperScript,
      ], { detached: true, stdio: 'ignore', windowsHide: true })
      child.unref()
      console.log(`Staged FORGE CLI v${targetVersion}. Finalizing replacement after exit (user data preserved).`)
      return 0
    }

    const backupDir = join(parent, '.forge-backup-prev')
    await rm(backupDir, { recursive: true, force: true })
    try {
      renameSync(installRoot, backupDir)
      renameSync(pendingDir, installRoot)
      await rm(backupDir, { recursive: true, force: true })
    } catch (swapError) {
      if (existsSync(backupDir) && !existsSync(installRoot)) {
        renameSync(backupDir, installRoot)
      }
      throw swapError
    }
    console.log(`Updated FORGE CLI to v${targetVersion}. User data ($DSH_HOME) was preserved.`)
    return 0
  } catch (error) {
    console.error(`forge update: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  } finally {
    if (process.platform !== 'win32') {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
    } else {
      // Remove downloaded archives eagerly while leaving helper if scheduled; best-effort cleanup.
      rmSync(join(workDir, assetName), { force: true })
    }
  }
}

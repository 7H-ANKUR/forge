/**
 * Package a self-contained, distributable FORGE CLI bundle for the current platform
 * (`forge-windows-x64.zip` on Windows, `forge-linux-x64.tar.gz` on Linux).
 *
 * Bundle layout:
 *   forge/
 *     bin/forge(.exe), dsh(.exe), forge-skills-engine(.exe)
 *     runtime/node(.exe)
 *     app/apps/cli/{lib/,node_modules/,package.json}
 *     app/skills/
 *     metadata.json
 *
 * Outputs in dist-cli/:
 *   forge-windows-x64.zip | forge-linux-x64.tar.gz
 *   SHA256SUMS.txt
 *   forge-cli-manifest.json
 *
 * Usage:
 *   pnpm run forge:package:cli
 *   tsx scripts/package-forge-cli.ts --skip-build --out dist-cli
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { chmod, copyFile, cp, lstat, mkdir, readdir, readFile, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { pnpmInvocation, restoreLegacyHoists, verifyStagedDependencies } from './executable-packaging.ts'

const ROOT = resolve(import.meta.dirname, '..')

function run(command: string, args: string[], cwd: string = ROOT): void {
  console.log(`> ${command} ${args.join(' ')}`)
  execFileSync(command, args, { cwd, stdio: 'inherit', windowsHide: true })
}

function resolveCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true,
    }).trim()
  } catch {
    return 'unknown'
  }
}

async function sha256File(filePath: string): Promise<string> {
  const bytes = await readFile(filePath)
  return createHash('sha256').update(bytes).digest('hex')
}

function resolveArchiveName(platform: NodeJS.Platform, arch: string): string {
  if (platform === 'win32' && arch === 'x64') return 'forge-windows-x64.zip'
  if (platform === 'linux' && arch === 'x64') return 'forge-linux-x64.tar.gz'
  throw new Error(`Unsupported target platform/arch for FORGE CLI packaging: ${platform}-${arch}`)
}

async function copyTreeFiltered(src: string, dest: string): Promise<void> {
  const skipNames = new Set(['.git', 'target', 'tests'])
  await cp(src, dest, {
    recursive: true,
    dereference: true,
    filter: (sourcePath) => {
      const normalized = sourcePath.split(sep)
      if (normalized.some(part => skipNames.has(part))) return false
      if (sourcePath.endsWith('.map')) return false
      return true
    },
  })
}

/**
 * Fast O(N) link materializer & deduplicator:
 * - Removes `.bin` directories/links and dangling optional symlinks.
 * - Replaces every unique package symlink/junction target EXACTLY ONCE into
 *   `node_modules/<pkg>` (so standard Node ESM/CJS ancestor lookup resolves it for
 *   every nested `.pnpm/<pkg>/node_modules/` consumer without duplicating 250+ copies).
 */
async function materializeLinksFast(staging: string): Promise<{ pruned: number; materialized: number; deduplicated: number }> {
  const payload = resolve(staging)
  const nodeModules = join(payload, 'node_modules')
  if (!existsSync(nodeModules)) return { pruned: 0, materialized: 0, deduplicated: 0 }

  let pruned = 0
  let materialized = 0
  let deduplicated = 0
  const stack: string[] = [nodeModules]
  const links: string[] = []

  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) continue
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      let info
      try {
        info = await lstat(full)
      } catch {
        continue
      }
      if (info.isSymbolicLink()) {
        if (entry.name === '.bin') {
          await unlink(full).catch(() => rm(full, { recursive: true, force: true }))
          pruned += 1
        } else {
          links.push(full)
        }
        continue
      }
      if (info.isDirectory()) {
        if (entry.name === '.bin') {
          await rm(full, { recursive: true, force: true })
          pruned += 1
        } else {
          stack.push(full)
        }
      }
    }
  }

  // Sort shallowest links first so top-level `node_modules/<pkg>` wins over nested `.pnpm/...`.
  links.sort((a, b) => a.length - b.length)

  const resolved: Array<{ dest: string; source: string | null }> = []
  for (const dest of links) {
    try {
      await stat(dest)
      const source = await realpath(dest)
      if (payload === source || payload.startsWith(source + sep)) {
        resolved.push({ dest, source: null })
      } else {
        resolved.push({ dest, source })
      }
    } catch {
      resolved.push({ dest, source: null })
    }
  }

  // Copy each unique source directory EXACTLY ONCE; remove duplicate nested links to the same source.
  const hoistedBySource = new Map<string, string>()

  const copyClean = async (sourceDir: string, destDir: string): Promise<void> => {
    await cp(sourceDir, destDir, {
      recursive: true,
      dereference: false,
      filter: (p) => {
        const rel = p.slice(sourceDir.length)
        if (rel.includes(`${sep}node_modules`)) return false
        if (rel.includes(`${sep}.desktop-build`) || rel.includes(`${sep}pnpm-store`)) return false
        if (rel.includes(`${sep}.git`) || rel.includes(`${sep}target`)) return false
        if (p.endsWith('.map')) return false
        return true
      },
    })
  }

  // Extract package name suffix after the last `node_modules<sep>`
  const pkgNameOf = (linkPath: string): string | null => {
    const marker = `${sep}node_modules${sep}`
    const idx = linkPath.lastIndexOf(marker)
    if (idx < 0) return null
    return linkPath.slice(idx + marker.length)
  }

  for (const item of resolved) {
    await unlink(item.dest).catch(() => rm(item.dest, { recursive: true, force: true }))
    const sourceDir = item.source
    if (sourceDir === null) {
      pruned += 1
      continue
    }

    const pkgName = pkgNameOf(item.dest)
    const isInsidePnpm = item.dest.includes(`${sep}.pnpm${sep}`)
    // Always materialize non-.pnpm top-level links AND any first-seen external workspace source at top-level.
    if (hoistedBySource.has(sourceDir)) {
      if (isInsidePnpm) {
        // Parent `node_modules/<pkg>` already has a real copy; Node resolves up to it cleanly.
        deduplicated += 1
        continue
      }
      // Top-level link targeting an already-hoisted source: copy if distinct destination.
      await mkdir(resolve(item.dest, '..'), { recursive: true })
      await copyClean(hoistedBySource.get(sourceDir) ?? sourceDir, item.dest)
      materialized += 1
      continue
    }

    if (isInsidePnpm && pkgName !== null) {
      const topTarget = join(nodeModules, pkgName)
      if (!existsSync(topTarget)) {
        await mkdir(resolve(topTarget, '..'), { recursive: true })
        await copyClean(sourceDir, topTarget)
        hoistedBySource.set(sourceDir, topTarget)
        materialized += 1
        deduplicated += 1
        continue
      }
      // Already a real directory at topTarget (or copied separately) — copy locally only if different pkg.
      deduplicated += 1
      hoistedBySource.set(sourceDir, topTarget)
      continue
    }

    await mkdir(resolve(item.dest, '..'), { recursive: true })
    await copyClean(sourceDir, item.dest)
    hoistedBySource.set(sourceDir, item.dest)
    materialized += 1
  }

  return { pruned, materialized, deduplicated }
}

async function archiveBundle(stageParent: string, outArchive: string): Promise<void> {
  await rm(outArchive, { force: true })
  if (outArchive.endsWith('.zip')) {
    if (process.platform === 'win32') {
      const winTar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      if (existsSync(winTar)) {
        run(winTar, ['-a', '-c', '-f', outArchive, 'forge'], stageParent)
        return
      }
      const src = join(stageParent, 'forge').replaceAll("'", "''")
      const dst = outArchive.replaceAll("'", "''")
      run('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Compress-Archive -Path '${src}' -DestinationPath '${dst}' -CompressionLevel Optimal -Force`,
      ])
      return
    }
    run('zip', ['-qr', outArchive, 'forge'], stageParent)
    return
  }
  run('tar', ['-czf', outArchive, 'forge'], stageParent)
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2)
  const filteredArgs = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs
  const { values } = parseArgs({
    args: filteredArgs,
    options: {
      'out': { type: 'string', default: 'dist-cli' },
      'skip-build': { type: 'boolean', default: false },
      'channel': { type: 'string', default: '' },
      'keep-stage': { type: 'boolean', default: false },
      'node-binary': { type: 'string', default: '' },
    },
  })

  const platform = process.platform
  const arch = process.arch
  const exeExt = platform === 'win32' ? '.exe' : ''
  const archiveName = resolveArchiveName(platform, arch)
  const outDir = resolve(ROOT, values.out)
  // Stage in OS temp directory (avoids OneDrive sync overhead and deep MAX_PATH segments on Windows)
  const stageParent = join(tmpdir(), `forge-cli-stage-${platform}-${arch}`)
  const bundleRoot = join(stageParent, 'forge')
  const rootPkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as { version: string }
  const version = rootPkg.version
  const channel = values.channel || (version.includes('-') ? 'nightly' : 'stable')

  const nodeBinary = values['node-binary'] ? resolve(values['node-binary']) : process.execPath
  if (!existsSync(nodeBinary)) {
    throw new Error(`Node runtime binary not found at ${nodeBinary}`)
  }

  // 1. Build native Rust launcher, native Rust Skills Engine, and CLI JS bundle if requested
  if (!values['skip-build']) {
    run('cargo', ['build', '--release', '--manifest-path', 'native/forge-cli-launcher/Cargo.toml'])
    run('cargo', ['build', '--release', '--manifest-path', 'native/forge-skills-engine/Cargo.toml'])
    const [pnpmCmd, pnpmArgs] = pnpmInvocation(['--dir', 'apps/cli', 'run', 'build'])
    run(pnpmCmd, pnpmArgs)
  }

  const launcherBin = join(ROOT, 'native', 'forge-cli-launcher', 'target', 'release', `forge${exeExt}`)
  const skillsBin = join(ROOT, 'native', 'forge-skills-engine', 'target', 'release', `forge-skills-engine${exeExt}`)
  if (!existsSync(launcherBin)) {
    throw new Error(`Missing compiled CLI launcher: ${launcherBin}. Re-run without --skip-build.`)
  }
  if (!existsSync(skillsBin)) {
    throw new Error(`Missing compiled Rust Skills Engine: ${skillsBin}. Re-run without --skip-build.`)
  }
  if (!existsSync(join(ROOT, 'apps', 'cli', 'lib', 'bin.js'))) {
    throw new Error('Missing apps/cli/lib/bin.js. Build apps/cli first.')
  }

  // 2. Stage clean bundle layout
  await rm(stageParent, { recursive: true, force: true })
  await mkdir(join(bundleRoot, 'bin'), { recursive: true })
  await mkdir(join(bundleRoot, 'runtime'), { recursive: true })
  await mkdir(join(bundleRoot, 'app', 'apps', 'cli'), { recursive: true })

  // Native launchers: forge(.exe) + dsh(.exe) compat alias + forge-skills-engine(.exe)
  await copyFile(launcherBin, join(bundleRoot, 'bin', `forge${exeExt}`))
  await copyFile(launcherBin, join(bundleRoot, 'bin', `dsh${exeExt}`))
  await copyFile(skillsBin, join(bundleRoot, 'bin', `forge-skills-engine${exeExt}`))
  if (platform !== 'win32') {
    await chmod(join(bundleRoot, 'bin', 'forge'), 0o755)
    await chmod(join(bundleRoot, 'bin', 'dsh'), 0o755)
    await chmod(join(bundleRoot, 'bin', 'forge-skills-engine'), 0o755)
  }

  // Embedded Node.js runtime (no host Node installation required)
  const runtimeNodeDest = join(bundleRoot, 'runtime', `node${exeExt}`)
  await copyFile(nodeBinary, runtimeNodeDest)
  if (platform !== 'win32') await chmod(runtimeNodeDest, 0o755)

  // Self-contained, symlink-free production CLI closure via pnpm deploy
  const cliDest = join(bundleRoot, 'app', 'apps', 'cli')
  const [deployCmd, deployArgs] = pnpmInvocation([
    '--filter', '@deepseek-ai/dsh', 'deploy', '--prod', '--legacy', cliDest,
  ])
  run(deployCmd, deployArgs)
  await restoreLegacyHoists(cliDest, join(ROOT, 'apps', 'cli', 'node_modules'))
  console.log('Materializing symlinks/junctions (single-pass)...')
  const linkStats = await materializeLinksFast(cliDest)
  console.log(
    `Materialized ${String(linkStats.materialized)} unique link(s), deduplicated ${String(linkStats.deduplicated)}, pruned ${String(linkStats.pruned)} dangling/.bin link(s).`,
  )
  await verifyStagedDependencies(cliDest)

  // Copy any transitive @deepseek-ai/* workspace packages hoisted in the repo's pnpm virtual store
  // that `pnpm deploy --prod --legacy` omits (e.g. @deepseek-ai/cordis-plugin-group, dsh-scope).
  const repoPnpmDsh = join(ROOT, 'node_modules', '.pnpm', 'node_modules', '@deepseek-ai')
  const destDsh = join(cliDest, 'node_modules', '@deepseek-ai')
  const skipTransitive = new Set(['dsh', 'dsh-loader-smoke', 'dsh-llm-replay'])
  if (existsSync(repoPnpmDsh)) {
    let added = 0
    for (const name of await readdir(repoPnpmDsh)) {
      if (skipTransitive.has(name)) continue
      const target = join(destDsh, name)
      if (existsSync(target)) continue
      let sourceDir: string
      try {
        sourceDir = await realpath(join(repoPnpmDsh, name))
      } catch {
        continue
      }
      await mkdir(target, { recursive: true })
      await cp(sourceDir, target, {
        recursive: true,
        dereference: false,
        filter: (p) => {
          const rel = p.slice(sourceDir.length)
          if (rel.includes(`${sep}node_modules`) || rel.includes(`${sep}.git`)) return false
          if (rel.includes(`${sep}target`) || rel.includes(`${sep}tests`) || rel.includes(`${sep}src`)) return false
          if (p.endsWith('.map')) return false
          return true
        },
      })
      added += 1
    }
    if (added > 0) console.log(`Added ${String(added)} hoisted transitive @deepseek-ai package(s).`)
  }

  // Ensure apps/cli/lib is up to date & strip unnecessary docs/source payloads
  await rm(join(cliDest, 'src'), { recursive: true, force: true })
  await rm(join(cliDest, 'docs'), { recursive: true, force: true })
  await copyTreeFiltered(join(ROOT, 'apps', 'cli', 'lib'), join(cliDest, 'lib'))

  // Copy built-in FORGE gap skills
  const skillsSrc = join(ROOT, 'skills')
  if (existsSync(skillsSrc)) {
    await copyTreeFiltered(skillsSrc, join(bundleRoot, 'app', 'skills'))
  }

  // Guarantee offline web-tree-sitter WASM grammars are present for Code Graph
  const grammarSrc = join(ROOT, 'packages', 'context', 'forge-code-graph', 'grammars')
  const grammarDst = join(cliDest, 'node_modules', '@deepseek-ai', 'dsh-forge-code-graph', 'grammars')
  if (existsSync(grammarSrc)) {
    await mkdir(grammarDst, { recursive: true })
    await copyTreeFiltered(grammarSrc, grammarDst)
  }

  // Write portable bundle metadata
  const nodeVersion = execFileSync(runtimeNodeDest, ['-v'], { encoding: 'utf8', windowsHide: true }).trim()
  const metadata = {
    schemaVersion: 1,
    product: 'forge-cli',
    version,
    channel,
    platform,
    arch,
    nodeVersion,
    commit: resolveCommit(),
    builtAt: new Date().toISOString(),
  }
  await writeFile(join(bundleRoot, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8')

  // Smoke-test the staged standalone launcher before archiving (zero host Node dependency check)
  const smokeHome = join(tmpdir(), `forge-cli-smoke-${Date.now()}`)
  const smokeEnv = {
    ...process.env,
    DSH_HOME: smokeHome,
    PATH: platform === 'win32'
      ? `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32;${process.env.SystemRoot ?? 'C:\\Windows'}`
      : '/usr/bin:/bin',
  }
  const stagedLauncher = join(bundleRoot, 'bin', `forge${exeExt}`)
  try {
    const smokeVersion = execFileSync(stagedLauncher, ['--version'], {
      cwd: tmpdir(),
      env: smokeEnv,
      encoding: 'utf8',
      windowsHide: true,
    }).trim()
    if (smokeVersion !== version) {
      throw new Error(`Smoke test version mismatch: expected ${version}, got ${smokeVersion}`)
    }
    execFileSync(stagedLauncher, ['doctor', '--json'], {
      cwd: tmpdir(),
      env: smokeEnv,
      stdio: 'pipe',
      windowsHide: true,
    })
    const skillsOut = execFileSync(stagedLauncher, ['skills', 'status'], {
      cwd: tmpdir(),
      env: smokeEnv,
      encoding: 'utf8',
      windowsHide: true,
    })
    if (!skillsOut.includes('FORGE Skills Engine')) {
      throw new Error(`Smoke test skills status unexpected output: ${skillsOut}`)
    }
    console.log(`Smoke test passed: forge${exeExt} v${smokeVersion} (doctor + skills auto-seed OK)`)
  } finally {
    await rm(smokeHome, { recursive: true, force: true }).catch(() => undefined)
  }

  // 3. Create archive in OS temp dir first (avoids OneDrive sync overhead), then move to outDir
  await mkdir(outDir, { recursive: true })
  const tempArchivePath = join(tmpdir(), archiveName)
  const archivePath = join(outDir, archiveName)
  console.log(`Creating ${archivePath}...`)
  await archiveBundle(stageParent, tempArchivePath)
  await rm(archivePath, { force: true })
  await cp(tempArchivePath, archivePath)
  await rm(tempArchivePath, { force: true })

  const archiveHash = await sha256File(archivePath)
  const archiveBytes = statSync(archivePath).size
  const sumsLine = `${archiveHash}  ${archiveName}\n`
  const sumsPath = join(outDir, 'SHA256SUMS.txt')
  await writeFile(sumsPath, sumsLine, 'utf8')

  const manifest = {
    schemaVersion: 1,
    product: 'forge-cli',
    version,
    channel,
    builtAt: metadata.builtAt,
    commit: metadata.commit,
    assets: [
      {
        name: archiveName,
        platform,
        arch,
        sizeBytes: archiveBytes,
        sha256: archiveHash,
        nodeVersion,
      },
    ],
  }
  await writeFile(join(outDir, 'forge-cli-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  if (!values['keep-stage']) {
    await rm(stageParent, { recursive: true, force: true })
  }

  console.log('\nFORGE CLI package complete:')
  console.log(`  Archive   : ${archivePath} (${(archiveBytes / (1024 * 1024)).toFixed(2)} MB)`)
  console.log(`  SHA-256   : ${archiveHash}`)
  console.log(`  Checksums : ${sumsPath}`)
  console.log(`  Manifest  : ${join(outDir, 'forge-cli-manifest.json')}`)
  console.log(`  Node      : ${nodeVersion}`)
}

await main()

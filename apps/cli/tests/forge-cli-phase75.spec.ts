import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTheme, startProgress, supportsColor } from '../src/terminal.ts'
import { expectedAssetName, parseSha256Sums } from '../src/update.ts'
import { isVerifiedCliInstallRoot, runUninstallCli } from '../src/uninstall.ts'
import { runDoctorChecks } from '../src/doctor.ts'
import { gatherWelcomeSnapshot } from '../src/welcome.ts'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Phase 7.5 CLI terminal & distribution helpers', () => {
  it('respects NO_COLOR, FORCE_COLOR=0, and TERM=dumb', () => {
    vi.stubEnv('NO_COLOR', '1')
    expect(supportsColor({ isTTY: true } as NodeJS.WriteStream)).toBe(false)
    const theme = createTheme({ isTTY: true } as NodeJS.WriteStream)
    expect(theme.orange('FORGE')).toBe('FORGE')
    expect(theme.dim('muted')).toBe('muted')

    vi.stubEnv('NO_COLOR', '')
    vi.stubEnv('FORCE_COLOR', '0')
    expect(supportsColor({ isTTY: true } as NodeJS.WriteStream)).toBe(false)

    vi.stubEnv('FORCE_COLOR', '')
    vi.stubEnv('TERM', 'dumb')
    expect(supportsColor({ isTTY: true } as NodeJS.WriteStream)).toBe(false)
  })

  it('keeps progress disabled when JSON mode disables it', () => {
    const writes: string[] = []
    const fakeStream = {
      isTTY: false,
      write(chunk: string) { writes.push(chunk); return true },
    } as unknown as NodeJS.WriteStream
    const p = startProgress('Loading', { enabled: false, stream: fakeStream })
    p.update('Working')
    p.succeed('Done')
    expect(writes).toEqual([])
  })

  it('parses SHA256SUMS.txt accurately across gnu and binary formats', () => {
    const hash = 'a'.repeat(64)
    const other = 'b'.repeat(64)
    const content = [
      `${other}  forge-linux-x64.tar.gz`,
      `${hash} *./forge-windows-x64.zip`,
      'not-a-hash  broken.zip',
    ].join('\n')
    expect(parseSha256Sums(content, 'forge-windows-x64.zip')).toBe(hash)
    expect(parseSha256Sums(content, 'forge-linux-x64.tar.gz')).toBe(other)
    expect(parseSha256Sums(content, 'missing.zip')).toBeNull()
  })

  it('maps only genuinely supported platform/arch release assets', () => {
    expect(expectedAssetName('win32', 'x64')).toBe('forge-windows-x64.zip')
    expect(expectedAssetName('linux', 'x64')).toBe('forge-linux-x64.tar.gz')
    expect(expectedAssetName('win32', 'arm64')).toBeNull()
    expect(expectedAssetName('linux', 'arm64')).toBeNull()
  })

  it('validates CLI install roots strictly before uninstalling', async () => {
    const fake = makeTempDir('forge-uninst-')
    expect(isVerifiedCliInstallRoot(fake)).toBe(false)

    mkdirSync(join(fake, 'bin'), { recursive: true })
    writeFileSync(join(fake, 'metadata.json'), JSON.stringify({ product: 'other-app' }))
    expect(isVerifiedCliInstallRoot(fake)).toBe(false)

    const stderr = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await runUninstallCli(['--install-dir', fake, '--yes'])).toBe(1)
    expect(existsSync(fake)).toBe(true)
    expect(stderr).toHaveBeenCalled()

    writeFileSync(join(fake, 'metadata.json'), JSON.stringify({ product: 'forge-cli' }))
    expect(isVerifiedCliInstallRoot(fake)).toBe(true)

    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(await runUninstallCli(['--install-dir', fake, '--dry-run'])).toBe(0)
    expect(existsSync(fake)).toBe(true)
    expect(log).toHaveBeenCalled()
  })

  it('refuses to uninstall $DSH_HOME', async () => {
    const home = makeTempDir('forge-home-')
    vi.stubEnv('DSH_HOME', home)
    mkdirSync(join(home, 'bin'), { recursive: true })
    writeFileSync(join(home, 'metadata.json'), JSON.stringify({ product: 'forge-cli' }))
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await runUninstallCli(['--install-dir', home, '--yes'])).toBe(1)
    expect(existsSync(home)).toBe(true)
    expect(stderr).toHaveBeenCalled()
  })

  it('gathers real welcome and doctor status without crashing or faking state', async () => {
    const home = makeTempDir('forge-status-home-')
    const workspace = makeTempDir('forge-ws-')
    vi.stubEnv('DSH_HOME', home)
    const welcome = await gatherWelcomeSnapshot('0.3.0-rc.4', workspace)
    expect(welcome.version).toBe('0.3.0-rc.4')
    expect(welcome.workspace).toBeTruthy()
    expect(welcome.runtime).toContain('Ready')

    const doctor = await runDoctorChecks('0.3.0-rc.4', workspace)
    expect(doctor.version).toBe('0.3.0-rc.4')
    expect(doctor.checks.some(c => c.id === 'sqlite' && c.state === 'ok')).toBe(true)
    expect(doctor.checks.some(c => c.id === 'providers')).toBe(true)
  })
})

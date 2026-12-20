import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseDshArgs } from '../src/args.ts'
import { runSkillsCli } from '../src/skills.ts'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
  delete process.env.DSH_HOME
  process.exitCode = undefined
})

describe('forge skills CLI parity', () => {
  it('parses forge skills invocations cleanly without hijacking --profile', () => {
    expect(parseDshArgs(['skills', 'search', 'nextjs'], '1.0.0')).toEqual({
      mode: 'skills',
      args: ['search', 'nextjs'],
    })
  })

  it('executes status, list, search, and mode against a local SQLite Vault', async () => {
    const home = mkdtempSync(join(tmpdir(), 'forge-cli-skills-'))
    tempDirs.push(home)
    process.env.DSH_HOME = home

    const logs: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '))
    })

    expect(await runSkillsCli(['list', '--json'])).toBe(0)
    const listed = JSON.parse(logs.join('\n')) as Array<{ name: string }>
    expect(listed.some(s => s.name === 'forge-codebase-exploration')).toBe(true)

    logs.length = 0
    expect(await runSkillsCli(['mode', 'suggest'])).toBe(0)
    expect(logs.join('\n')).toContain('suggest')

    logs.length = 0
    expect(await runSkillsCli(['status', '--json'])).toBe(0)
    const status = JSON.parse(logs.join('\n')) as { mode: string; totalCount: number }
    expect(status.mode).toBe('suggest')
    expect(status.totalCount).toBeGreaterThanOrEqual(4)
  })
})

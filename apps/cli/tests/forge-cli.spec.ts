import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import ForgeMemoryStoreService from '@deepseek-ai/dsh-forge-memory-store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseDshArgs } from '../src/args.ts'
import {
  runIndexCli,
  runMcpCli,
  runMemoryCli,
  runStatusCli,
  runUsageCli,
} from '../src/forge.ts'

const tempDirs: string[] = []
let prevDshHome: string | undefined

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  prevDshHome = process.env.DSH_HOME
  process.env.DSH_HOME = makeTempDir('forge-cli-home-')
})

afterEach(() => {
  vi.restoreAllMocks()
  if (prevDshHome === undefined) {
    delete process.env.DSH_HOME
  } else {
    process.env.DSH_HOME = prevDshHome
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('FORGE Phase 7.2 — CLI Parity and Shared Runtime State', () => {
  it('routes status, skills, memory, run, index, usage, and mcp subcommands', () => {
    expect(parseDshArgs(['status', '--json'], '1.0.0')).toEqual({ mode: 'status', args: ['--json'] })
    expect(parseDshArgs(['skills', 'list'], '1.0.0')).toEqual({ mode: 'skills', args: ['list'] })
    expect(parseDshArgs(['memory', 'stats'], '1.0.0')).toEqual({ mode: 'memory', args: ['stats'] })
    expect(parseDshArgs(['index', '.'], '1.0.0')).toEqual({ mode: 'index', args: ['.'] })
    expect(parseDshArgs(['usage', 'summary'], '1.0.0')).toEqual({ mode: 'usage', args: ['summary'] })
    expect(parseDshArgs(['mcp', 'templates'], '1.0.0')).toEqual({ mode: 'mcp', args: ['templates'] })
    expect(parseDshArgs(['run', 'explain repo'], '1.0.0')).toEqual({
      mode: 'profile',
      profile: 'headless',
      patches: [],
      args: ['explain repo'],
    })
  })

  it('executes status, index, memory, usage, and mcp against shared project storage', async () => {
    const projectDir = makeTempDir('forge-cli-proj-')
    writeFileSync(join(projectDir, 'index.ts'), 'export function greet(name: string) { return `hi ${name}` }\n', 'utf8')

    // Seed a memory entry directly via the same ForgeMemoryStoreService used by Desktop & Web.
    const ctx = new Context()
    const fiber = ctx.plugin(ForgeMemoryStoreService)
    await fiber.await()
    try {
      const repo = await ctx.get('forgeMemoryStore')!.openMemoryRepository(projectDir)
      await repo.recordMemory({
        category: 'decision',
        title: 'Shared CLI and UI storage',
        content: 'CLI, Web, and Desktop read the same memory.sqlite.',
        provenance: { actor: 'user', sessionId: 'cli-test' },
        evidence: [{ sourceType: 'user', sourceRef: 'user:shared', excerpt: 'Share project state.' }],
      })
    } finally {
      await ctx.fiber.dispose()
    }

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    expect(await runIndexCli([projectDir, '--summary', '--json'])).toBe(0)
    expect(await runMemoryCli(['stats', '--project', projectDir, '--json'])).toBe(0)
    const memStatsOut = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0] ?? '{}')) as { activeEntries: number }
    expect(memStatsOut.activeEntries).toBe(1)

    expect(await runMemoryCli(['search', 'Shared', 'CLI', '--project', projectDir, '--json'])).toBe(0)
    expect(await runUsageCli(['summary', '--project', projectDir, '--json'])).toBe(0)
    expect(await runMcpCli(['templates', '--query', 'github', '--json'])).toBe(0)
    expect(await runStatusCli(['--project', projectDir, '--json'])).toBe(0)

    const statusOut = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0] ?? '{}')) as {
      codeGraph: { files: number; symbols: number }
      memory: { activeEntries: number }
    }
    expect(statusOut.codeGraph.files).toBe(1)
    expect(statusOut.codeGraph.symbols).toBeGreaterThanOrEqual(1)
    expect(statusOut.memory.activeEntries).toBe(1)
  })
})

import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseDshArgs } from '../src/args.ts'
import { runMemoryCli } from '../src/memory.ts'
import { runAgentCli } from '../src/run.ts'
import { runServeCli } from '../src/serve.ts'
import { runStatusCli } from '../src/status.ts'

const tempDirs: string[] = []
let prevHome: string | undefined

function makeTempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'forge-cli-p7-'))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  prevHome = process.env['DSH_HOME']
  process.env['DSH_HOME'] = makeTempHome()
})

afterEach(() => {
  vi.restoreAllMocks()
  if (prevHome === undefined) delete process.env['DSH_HOME']
  else process.env['DSH_HOME'] = prevHome
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('FORGE Phase 7 CLI commands', () => {
  it('routes serve, status, memory, and run in parseDshArgs', () => {
    expect(parseDshArgs(['serve', '--port', '4099'], '0.3.0')).toEqual({
      mode: 'serve',
      args: ['--port', '4099'],
    })
    expect(parseDshArgs(['status', '--json'], '0.3.0')).toEqual({
      mode: 'status',
      args: ['--json'],
    })
    expect(parseDshArgs(['memory', 'list'], '0.3.0')).toEqual({
      mode: 'memory',
      args: ['list'],
    })
    expect(parseDshArgs(['run', 'hello world'], '0.3.0')).toEqual({
      mode: 'run',
      args: ['hello world'],
    })
  })

  it('forge status --json emits honest uninitialized state without fabricating counts', async () => {
    const projectDir = makeTempHome()
    const logs: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: unknown) => { logs.push(String(msg)) })

    const code = await runStatusCli(['--project', projectDir, '--port', '59991', '--json'], '0.3.0-rc.4')
    expect(code).toBe(0)
    const parsed = JSON.parse(logs.join('\n')) as {
      forgeVersion: string
      server: { status: string }
      projectMemory: { status: string; memoryCount: number | null }
      codeGraph: { status: string; fileCount: number | null }
    }
    expect(parsed.forgeVersion).toBe('0.3.0-rc.4')
    expect(parsed.server.status).toBe('not_running')
    expect(parsed.projectMemory.status).toBe('not_initialized')
    expect(parsed.projectMemory.memoryCount).toBeNull()
    expect(parsed.codeGraph.status).toBe('not_indexed')
    expect(parsed.codeGraph.fileCount).toBeNull()
  })

  it('forge serve rejects invalid port, non-loopback bind without --allow-public, and port conflicts', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await runServeCli(['--port', '99999'], '0.3.0')).toBe(1)
    expect(errSpy.mock.calls.flat().join(' ')).toMatch(/invalid port/i)

    errSpy.mockClear()
    expect(await runServeCli(['--host', '0.0.0.0'], '0.3.0')).toBe(1)
    expect(errSpy.mock.calls.flat().join(' ')).toMatch(/non-loopback/i)

    const blocker = createServer()
    await new Promise<void>((resolve) => { blocker.listen(0, '127.0.0.1', resolve) })
    const addr = blocker.address()
    const busyPort = typeof addr === 'object' && addr !== null ? addr.port : 0
    try {
      errSpy.mockClear()
      expect(await runServeCli(['--host', '127.0.0.1', '--port', String(busyPort)], '0.3.0')).toBe(1)
      expect(errSpy.mock.calls.flat().join(' ')).toMatch(/already in use/i)
    } finally {
      await new Promise<void>((resolve) => { blocker.close(() => { resolve() }) })
    }
  })

  it('forge memory supports add/list/search/show/forget and rejects secret literals', async () => {
    const projectDir = makeTempHome()
    const logs: string[] = []
    const errs: string[] = []
    vi.spyOn(console, 'log').mockImplementation((msg: unknown) => { logs.push(String(msg)) })
    vi.spyOn(console, 'error').mockImplementation((msg: unknown) => { errs.push(String(msg)) })

    // Empty status
    expect(await runMemoryCli(['status', '--project', projectDir, '--json'])).toBe(0)
    expect(JSON.parse(logs.pop()!)).toMatchObject({ initialized: false, totalCount: 0 })

    // Secret rejection
    const secretCode = await runMemoryCli([
      'add',
      '--project', projectDir,
      '--title', 'Bad secret',
      '--content', 'OPENAI_API_KEY=sk-123456789012345678901234567890',
    ])
    expect(secretCode).toBe(1)
    expect(errs.join(' ')).toMatch(/secret/i)

    // Add valid decision memory
    logs.length = 0
    expect(await runMemoryCli([
      'add',
      '--project', projectDir,
      '--type', 'decision',
      '--title', 'Use SQLite WAL mode',
      '--content', 'Local project memory stores run with WAL for concurrent reads.',
      '--rationale', 'Avoids blocking UI readers during incremental indexing.',
      '--json',
    ])).toBe(0)
    const created = JSON.parse(logs.join('\n')) as { detail: { id: string; memoryType: string }; deduplicated: boolean }
    expect(created.detail.memoryType).toBe('decision')

    // List & search
    logs.length = 0
    expect(await runMemoryCli(['list', '--project', projectDir, '--json'])).toBe(0)
    const listed = JSON.parse(logs.join('\n')) as Array<{ id: string; title: string }>
    expect(listed.some(m => m.id === created.detail.id && m.title.includes('WAL'))).toBe(true)

    logs.length = 0
    expect(await runMemoryCli(['search', 'WAL', '--project', projectDir, '--json'])).toBe(0)
    const searched = JSON.parse(logs.join('\n')) as Array<{ id: string }>
    expect(searched.some(m => m.id === created.detail.id)).toBe(true)

    // Show
    logs.length = 0
    expect(await runMemoryCli(['show', created.detail.id, '--project', projectDir, '--json'])).toBe(0)
    expect(JSON.parse(logs.join('\n'))).toMatchObject({ id: created.detail.id })

    // Forget requires --yes in non-interactive mode
    expect(await runMemoryCli(['forget', created.detail.id, '--project', projectDir])).toBe(1)

    // Forget with --yes removes record
    logs.length = 0
    expect(await runMemoryCli(['forget', created.detail.id, '--project', projectDir, '--yes', '--json'])).toBe(0)
    expect(JSON.parse(logs.join('\n'))).toMatchObject({ deleted: true, id: created.detail.id })
  })

  it('forge run rejects empty prompt and reserved desktop profile', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await runAgentCli(['   '], '0.3.0')).toBe(1)
    expect(errSpy.mock.calls.flat().join(' ')).toMatch(/non-empty task/i)

    errSpy.mockClear()
    expect(await runAgentCli(['hello', '--profile', 'desktop'], '0.3.0')).toBe(1)
    expect(errSpy.mock.calls.flat().join(' ')).toMatch(/reserved/i)
  })
})

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KeyringBackend } from '@deepseek-ai/dsh-credentials-local'
import { parseDshArgs } from '../src/args.ts'
import { runProviderCli } from '../src/provider.ts'

const tempDirs: string[] = []

function makeEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'forge-cli-provider-'))
  tempDirs.push(dir)
  const store = new Map<string, string>()
  const keyringBackend: KeyringBackend = {
    kind: 'memory',
    available: true,
    get: ref => Promise.resolve(store.get(ref)),
    set: (ref, value) => { store.set(ref, value); return Promise.resolve() },
    unset: ref => { store.delete(ref); return Promise.resolve() },
    listRefs: () => Promise.resolve(new Map(store)),
  }
  const out: string[] = []
  const err: string[] = []
  return {
    home: dir,
    keyringBackend,
    stdout: { write: (chunk: string | Uint8Array) => { out.push(String(chunk)); return true } },
    stderr: { write: (chunk: string | Uint8Array) => { err.push(String(chunk)); return true } },
    readOut: () => out.join(''),
    readErr: () => err.join(''),
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('parseDshArgs provider routing', () => {
  it('routes forge provider subcommands cleanly', () => {
    expect(parseDshArgs(['provider', 'list', '--json'], '1.0.0')).toEqual({
      mode: 'provider',
      args: ['list', '--json'],
    })
    expect(parseDshArgs(['provider', 'add', 'openai', '--test'], '1.0.0')).toEqual({
      mode: 'provider',
      args: ['add', 'openai', '--test'],
    })
  })
})

describe('runProviderCli shared configuration and keyring storage', () => {
  it('adds OpenAI in shared home patch without writing secrets in plaintext, and masks list output', async () => {
    const env = makeEnv()
    const secret = 'sk-forge-live-secret-987654'
    const code = await runProviderCli(
      ['add', 'openai', '--api-key', secret, '--model', 'gpt-4o', '--default'],
      { home: env.home, keyringBackend: env.keyringBackend, stdout: env.stdout, stderr: env.stderr },
    )
    expect(code).toBe(0)
    expect(await env.keyringBackend.get('OPENAI_API_KEY')).toBe(secret)

    const patchContent = readFileSync(join(env.home, 'cordis.patch.yml'), 'utf8')
    expect(patchContent).not.toContain(secret)
    expect(patchContent).toContain('OPENAI_API_KEY')
    expect(patchContent).toContain('agent-default-model')

    const out2: string[] = []
    const err2: string[] = []
    const listCode = await runProviderCli(['list', '--json'], {
      home: env.home,
      keyringBackend: env.keyringBackend,
      stdout: { write: c => { out2.push(String(c)); return true } },
      stderr: { write: c => { err2.push(String(c)); return true } },
    })
    expect(listCode).toBe(0)
    expect(err2.join('')).toBe('')
    const parsed = JSON.parse(out2.join('')) as {
      defaultProvider: string
      defaultModel: string
      providers: Array<{ id: string; credentialConfigured: boolean; credentialMasked?: string }>
    }
    expect(parsed.defaultProvider).toBe('openai')
    expect(parsed.defaultModel).toBe('gpt-4o')
    expect(out2.join('')).not.toContain(secret)
    const openai = parsed.providers.find(p => p.id === 'openai')
    expect(openai?.credentialConfigured).toBe(true)
    expect(openai?.credentialMasked).toContain('7654')
  })

  it('reads desktop profile overrides so Desktop and CLI share configured custom providers', async () => {
    const env = makeEnv()
    const desktopDir = join(env.home, 'profiles', 'desktop')
    mkdirSync(desktopDir, { recursive: true })
    writeFileSync(join(desktopDir, 'cordis.patch.yml'), [
      '- id: llm-pi-ai',
      '  config:',
      '    providers:',
      '      local-vllm:',
      '        displayName: Local vLLM',
      '        api: openai-completions',
      '        baseURL: http://127.0.0.1:8000/v1',
      '        models:',
      '          - id: qwen-coder',
    ].join('\n'), 'utf8')

    const code = await runProviderCli(['list', '--json'], {
      home: env.home,
      keyringBackend: env.keyringBackend,
      stdout: env.stdout,
      stderr: env.stderr,
    })
    expect(code).toBe(0)
    const parsed = JSON.parse(env.readOut()) as { providers: Array<{ id: string; baseURL?: string }> }
    expect(parsed.providers.find(p => p.id === 'local-vllm')?.baseURL).toBe('http://127.0.0.1:8000/v1')
  })

  it('tests live endpoints across OpenAI, Anthropic, Google Gemini and reports HTTP failures accurately', async () => {
    const env = makeEnv()
    await env.keyringBackend.set('ANTHROPIC_API_KEY', 'sk-ant-test-key')
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'claude-sonnet-4-20250514' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 }))

    const okCode = await runProviderCli(['test', 'anthropic', '--json'], {
      home: env.home,
      keyringBackend: env.keyringBackend,
      fetchImpl: fetchMock,
      stdout: env.stdout,
      stderr: env.stderr,
    })
    expect(okCode).toBe(0)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.anthropic.com/v1/models?limit=100')
    expect(JSON.parse(env.readOut())).toMatchObject({
      ok: true,
      models: ['claude-sonnet-4-20250514'],
    })

    const outErr: string[] = []
    const errText: string[] = []
    const failCode = await runProviderCli(['test', 'openai', '--api-key', 'bad-key'], {
      home: env.home,
      keyringBackend: env.keyringBackend,
      fetchImpl: fetchMock,
      stdout: { write: c => { outErr.push(String(c)); return true } },
      stderr: { write: c => { errText.push(String(c)); return true } },
    })
    expect(failCode).toBe(1)
    expect(errText.join('')).toContain('HTTP 401: Invalid API key')
  })

  it('switches defaults and removes provider + stored credential cleanly', async () => {
    const env = makeEnv()
    expect(await runProviderCli(['add', 'ollama', '--model', 'llama3.2'], {
      home: env.home, keyringBackend: env.keyringBackend, stdout: env.stdout, stderr: env.stderr,
    })).toBe(0)
    expect(await runProviderCli(['set-default', 'ollama', 'qwen2.5-coder'], {
      home: env.home, keyringBackend: env.keyringBackend, stdout: env.stdout, stderr: env.stderr,
    })).toBe(0)

    await env.keyringBackend.set('OLLAMA_API_KEY', 'temp-token')
    expect(await runProviderCli(['remove', 'ollama'], {
      home: env.home, keyringBackend: env.keyringBackend, stdout: env.stdout, stderr: env.stderr,
    })).toBe(0)
    expect(await env.keyringBackend.get('OLLAMA_API_KEY')).toBeUndefined()
  })
})

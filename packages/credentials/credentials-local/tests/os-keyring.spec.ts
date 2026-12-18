import { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LocalCredentialProvider } from '../src/index.ts'
import {
  createMemoryKeyringBackend,
  createUnavailableKeyringBackend,
  resolveOsKeyringBackend,
} from '../src/os-keyring.ts'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'forge-creds-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('OS-backed secure credential storage', () => {
  it('stores secrets in the keyring without writing plaintext to disk and masks previews', async () => {
    const dir = makeTempDir()
    const file = join(dir, '.credentials.yaml')
    const ctx = new Context()
    const backend = createMemoryKeyringBackend()
    const fiber = await ctx.plugin(LocalCredentialProvider, { path: file, storage: 'keyring', keyringBackend: backend, watch: false }).await()

    const ref = credentialRef('OPENAI_API_KEY')
    await ctx.credentials.set(ref, 'sk-proj-1234567890abcdef')

    expect(existsSync(file)).toBe(false)
    expect(await backend.get('OPENAI_API_KEY')).toBe('sk-proj-1234567890abcdef')
    expect(await ctx.credentials.resolve(ref)).toEqual({ value: 'sk-proj-1234567890abcdef', source: 'keyring' })
    const info = await ctx.credentials.describe(ref)
    expect(info.configured).toBe(true)
    expect(info.source).toBe('keyring')
    expect(info.masked).toMatch(/^sk-proj-••••+cdef$/u)
    expect(info.masked).not.toContain('1234567890ab')

    await ctx.credentials.unset(ref)
    expect(await backend.get('OPENAI_API_KEY')).toBeUndefined()
    expect(await ctx.credentials.resolve(ref)).toBeUndefined()
    await fiber.dispose()
  })

  it('refuses to silently fall back to plaintext when OS keyring is unavailable', async () => {
    const dir = makeTempDir()
    const file = join(dir, '.credentials.yaml')
    const ctx = new Context()
    const unavailable = createUnavailableKeyringBackend('no system keyring daemon')
    const fiber = await ctx.plugin(LocalCredentialProvider, { path: file, storage: 'keyring', keyringBackend: unavailable, watch: false }).await()

    const ref = credentialRef('ANTHROPIC_API_KEY')
    await expect(ctx.credentials.set(ref, 'sk-ant-secret')).rejects.toThrow(/Refusing to silently fall back to plaintext storage/u)
    expect(existsSync(file)).toBe(false)
    expect(await ctx.credentials.describe(ref)).toEqual({ configured: false, writable: false })
    await fiber.dispose()
  })

  it('reads legacy plaintext credentials for backward compatibility and scrubs them on update', async () => {
    const dir = makeTempDir()
    const file = join(dir, '.credentials.yaml')
    writeFileSync(file, 'version: 1\nrefs:\n  GROQ_API_KEY: gsk_legacy_plaintext_secret\n', { encoding: 'utf8', mode: 0o600 })
    chmodSync(file, 0o600)
    const ctx = new Context()
    const backend = createMemoryKeyringBackend()
    const fiber = await ctx.plugin(LocalCredentialProvider, { path: file, storage: 'keyring', keyringBackend: backend, watch: false }).await()

    const ref = credentialRef('GROQ_API_KEY')
    expect(await ctx.credentials.resolve(ref)).toEqual({ value: 'gsk_legacy_plaintext_secret', source: 'file' })

    await ctx.credentials.set(ref, 'gsk_new_keyring_secret_value')
    expect(await backend.get('GROQ_API_KEY')).toBe('gsk_new_keyring_secret_value')
    expect(await ctx.credentials.resolve(ref)).toEqual({ value: 'gsk_new_keyring_secret_value', source: 'keyring' })
    expect(readFileSync(file, 'utf8')).not.toContain('GROQ_API_KEY')
    await fiber.dispose()
  })

  it.runIf(process.platform === 'win32')('stores, enumerates, reads, and deletes a real Windows Credential Manager entry', async () => {
    const backend = await resolveOsKeyringBackend('win32')
    expect(backend.available).toBe(true)
    expect(backend.kind).toBe('windows-credential-manager')
    const ref = `FORGE_TEST_${randomUUID().replace(/-/g, '')}`
    try {
      await backend.set(ref, 'forge-wincred-roundtrip-secret')
      expect(await backend.get(ref)).toBe('forge-wincred-roundtrip-secret')
      const all = await backend.listRefs()
      expect(all.get(ref)).toBe('forge-wincred-roundtrip-secret')
    } finally {
      await backend.unset(ref)
    }
    expect(await backend.get(ref)).toBeUndefined()
  })
})

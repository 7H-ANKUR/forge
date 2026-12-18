/**
 * OS-backed secure credential storage for FORGE reference secrets:
 * - Windows: Windows Credential Manager (`advapi32.dll` generic credentials via `koffi`)
 * - Linux: FreeDesktop Secret Service (`secret-tool` via libsecret)
 *
 * Never logs secret values and never silently falls back to plaintext files
 * when OS storage is unavailable.
 */

import { execFile, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Target prefix under Windows Credential Manager and Secret Service attributes. */
export const KEYRING_SERVICE = 'FORGE'
const WINDOWS_TARGET_PREFIX = `${KEYRING_SERVICE}/ref/`

/** Availability and read/write contract for an OS-backed secret store. */
export interface OsKeyringBackend {
  /** Backing OS or test storage implementation identifier. */
  readonly kind: 'windows-credential-manager' | 'linux-secret-service' | 'unavailable' | 'memory'
  /** Whether the credential backend is usable on this host. */
  readonly available: boolean
  /** Diagnostic explanation when {@link available} is false. */
  readonly reason?: string
  /** Read a secret by reference name. */
  get(ref: string): Promise<string | undefined>
  /** Store or overwrite a secret by reference name. */
  set(ref: string, value: string): Promise<void>
  /** Delete a stored secret by reference name. */
  unset(ref: string): Promise<void>
  /** Enumerate all stored reference secrets managed by FORGE. */
  listRefs(): Promise<Map<string, string>>
}

/** In-memory keyring used only when tests explicitly inject or request an isolated mock. */
export function createMemoryKeyringBackend(initial: ReadonlyMap<string, string> = new Map()): OsKeyringBackend {
  const store = new Map(initial)
  return {
    kind: 'memory',
    available: true,
    get: ref => Promise.resolve(store.get(ref)),
    set: (ref, value) => { store.set(ref, value); return Promise.resolve() },
    unset: ref => { store.delete(ref); return Promise.resolve() },
    listRefs: () => Promise.resolve(new Map(store)),
  }
}

export function createUnavailableKeyringBackend(reason: string): OsKeyringBackend {
  const fail = (): Promise<never> => Promise.reject(new Error(reason))
  return {
    kind: 'unavailable',
    available: false,
    reason,
    get: async () => undefined,
    set: fail,
    unset: async () => undefined,
    listRefs: async () => new Map(),
  }
}

interface WinCredentialNative {
  credRead: (targetName: string, type: number, flags: number, outPtr: unknown[]) => boolean
  credWrite: (credential: Record<string, unknown>, flags: number) => boolean
  credDelete: (targetName: string, type: number, flags: number) => boolean
  credEnumerate: (filter: string, flags: number, countOut: number[], listOut: unknown[]) => boolean
  credFree: (ptr: unknown) => void
  decodeCred: (ptr: unknown) => {
    TargetName?: string | null
    CredentialBlobSize?: number
    CredentialBlob?: unknown
  }
  decodePtrArray: (ptr: unknown, count: number) => unknown[]
  decodeBlob: (ptr: unknown, size: number) => Uint8Array
}

let cachedWinNative: WinCredentialNative | Error | undefined

function loadWinCredentialNative(): WinCredentialNative | Error {
  if (cachedWinNative !== undefined) return cachedWinNative
  try {
    const req = createRequire(import.meta.url)
    const koffi = req('koffi') as {
      struct: (name: string, fields: Record<string, unknown>) => unknown
      pointer: (type: unknown) => unknown
      load: (dll: string) => { func: (sig: string) => (...args: unknown[]) => unknown }
      decode: (ptr: unknown, type: unknown, length?: number) => unknown
    }
    const CREDENTIALW = koffi.struct('FORGE_CREDENTIALW', {
      Flags: 'uint32',
      Type: 'uint32',
      TargetName: 'str16',
      Comment: 'str16',
      LastWritten: 'uint64',
      CredentialBlobSize: 'uint32',
      CredentialBlob: 'uint8*',
      Persist: 'uint32',
      AttributeCount: 'uint32',
      Attributes: 'void*',
      TargetAlias: 'str16',
      UserName: 'str16',
    })
    const advapi = koffi.load('advapi32.dll')
    const CredReadW = advapi.func('bool __stdcall CredReadW(str16 TargetName, uint32 Type, uint32 Flags, _Out_ void **Credential)')
    const CredWriteW = advapi.func('bool __stdcall CredWriteW(FORGE_CREDENTIALW *Credential, uint32 Flags)')
    const CredDeleteW = advapi.func('bool __stdcall CredDeleteW(str16 TargetName, uint32 Type, uint32 Flags)')
    const CredEnumerateW = advapi.func('bool __stdcall CredEnumerateW(str16 Filter, uint32 Flags, _Out_ uint32 *Count, _Out_ void ***Credentials)')
    const CredFree = advapi.func('void __stdcall CredFree(void *Buffer)')
    cachedWinNative = {
      credRead: (targetName, type, flags, outPtr) => Boolean(CredReadW(targetName, type, flags, outPtr)),
      credWrite: (credential, flags) => Boolean(CredWriteW(credential, flags)),
      credDelete: (targetName, type, flags) => Boolean(CredDeleteW(targetName, type, flags)),
      credEnumerate: (filter, flags, countOut, listOut) => Boolean(CredEnumerateW(filter, flags, countOut, listOut)),
      credFree: (ptr) => { CredFree(ptr) },
      decodeCred: ptr => koffi.decode(ptr, CREDENTIALW) as {
        TargetName?: string | null
        CredentialBlobSize?: number
        CredentialBlob?: unknown
      },
      decodePtrArray: (ptr, count) => koffi.decode(ptr, 'void*', count) as unknown[],
      decodeBlob: (ptr, size) => koffi.decode(ptr, 'uint8', size) as Uint8Array,
    }
    return cachedWinNative
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    cachedWinNative = new Error(`Windows Credential Manager native bridge unavailable (${detail})`)
    return cachedWinNative
  }
}

const CRED_TYPE_GENERIC = 1
const CRED_PERSIST_LOCAL_MACHINE = 2

function createWindowsCredentialManagerBackend(): OsKeyringBackend {
  const native = loadWinCredentialNative()
  if (native instanceof Error) return createUnavailableKeyringBackend(native.message)

  const readSecret = (ptr: unknown): string | undefined => {
    const cred = native.decodeCred(ptr)
    const size = cred.CredentialBlobSize ?? 0
    if (size === 0 || !cred.CredentialBlob) return undefined
    const bytes = native.decodeBlob(cred.CredentialBlob, size)
    return Buffer.from(bytes).toString('utf8')
  }

  return {
    kind: 'windows-credential-manager',
    available: true,
    async get(ref) {
      const outPtr: unknown[] = [null]
      if (!native.credRead(`${WINDOWS_TARGET_PREFIX}${ref}`, CRED_TYPE_GENERIC, 0, outPtr)) return undefined
      try {
        return readSecret(outPtr[0])
      } finally {
        if (outPtr[0] !== null && outPtr[0] !== undefined) native.credFree(outPtr[0])
      }
    },
    async set(ref, value) {
      const blob = Buffer.from(value, 'utf8')
      const ok = native.credWrite({
        Flags: 0,
        Type: CRED_TYPE_GENERIC,
        TargetName: `${WINDOWS_TARGET_PREFIX}${ref}`,
        Comment: 'FORGE API Credential',
        LastWritten: 0n,
        CredentialBlobSize: blob.length,
        CredentialBlob: blob,
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        AttributeCount: 0,
        Attributes: null,
        TargetAlias: null,
        UserName: ref,
      }, 0)
      if (!ok) {
        throw new Error(`Windows Credential Manager failed to store credential "${ref}"`)
      }
    },
    async unset(ref) {
      native.credDelete(`${WINDOWS_TARGET_PREFIX}${ref}`, CRED_TYPE_GENERIC, 0)
    },
    async listRefs() {
      const entries = new Map<string, string>()
      const countOut = [0]
      const listOut: unknown[] = [null]
      if (!native.credEnumerate(`${WINDOWS_TARGET_PREFIX}*`, 0, countOut, listOut)) return entries
      try {
        const count = countOut[0] ?? 0
        if (count <= 0 || listOut[0] === null || listOut[0] === undefined) return entries
        const ptrs = native.decodePtrArray(listOut[0], count)
        for (const itemPtr of ptrs) {
          if (!itemPtr) continue
          const cred = native.decodeCred(itemPtr)
          const target = cred.TargetName ?? ''
          if (!target.startsWith(WINDOWS_TARGET_PREFIX)) continue
          const ref = target.slice(WINDOWS_TARGET_PREFIX.length)
          const secret = readSecret(itemPtr)
          if (ref.length > 0 && secret !== undefined && secret.length > 0) entries.set(ref, secret)
        }
        return entries
      } finally {
        if (listOut[0] !== null && listOut[0] !== undefined) native.credFree(listOut[0])
      }
    },
  }
}

async function runSecretTool(args: string[], stdinValue?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return await new Promise((resolvePromise, reject) => {
    const child = spawn('secret-tool', args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    child.once('error', reject)
    child.once('close', code => { resolvePromise({ code: code ?? 1, stdout, stderr }) })
    if (stdinValue !== undefined) child.stdin.write(stdinValue)
    child.stdin.end()
  })
}

async function probeLinuxSecretService(): Promise<OsKeyringBackend> {
  if (!process.env.DBUS_SESSION_BUS_ADDRESS) {
    return createUnavailableKeyringBackend(
      'Linux Secret Service is unavailable (DBUS_SESSION_BUS_ADDRESS is not set). Start a desktop keyring session or configure environment variables directly.',
    )
  }
  try {
    await execFileAsync('secret-tool', ['lookup', 'service', KEYRING_SERVICE, 'kind', 'probe', 'name', 'probe'])
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { code?: number | string }
    // Exit status 1 just means "not found", which confirms secret-tool + D-Bus responded.
    if (err.code === 'ENOENT') {
      return createUnavailableKeyringBackend(
        'Linux Secret Service helper "secret-tool" is not installed. Install libsecret-tools or configure environment variables directly.',
      )
    }
    if (typeof err.code !== 'number') {
      return createUnavailableKeyringBackend(
        `Linux Secret Service is unavailable (${err.message}).`,
      )
    }
  }
  return {
    kind: 'linux-secret-service',
    available: true,
    async get(ref) {
      const res = await runSecretTool(['lookup', 'service', KEYRING_SERVICE, 'kind', 'ref', 'name', ref])
      if (res.code !== 0) return undefined
      const value = res.stdout.replace(/\r?\n$/u, '')
      return value.length > 0 ? value : undefined
    },
    async set(ref, value) {
      const res = await runSecretTool(
        ['store', `--label=${KEYRING_SERVICE}: ${ref}`, 'service', KEYRING_SERVICE, 'kind', 'ref', 'name', ref],
        value,
      )
      if (res.code !== 0) {
        throw new Error(`Linux Secret Service failed to store credential "${ref}": ${res.stderr.trim() || `exit ${String(res.code)}`}`)
      }
    },
    async unset(ref) {
      await runSecretTool(['clear', 'service', KEYRING_SERVICE, 'kind', 'ref', 'name', ref])
    },
    async listRefs() {
      const entries = new Map<string, string>()
      const res = await runSecretTool(['search', '--all', '--unlock', 'service', KEYRING_SERVICE, 'kind', 'ref'])
      if (res.code !== 0 && res.stdout.trim() === '') return entries
      let currentName: string | undefined
      let currentSecret: string | undefined
      const flush = () => {
        if (currentName !== undefined && currentName.length > 0 && currentSecret !== undefined && currentSecret.length > 0) {
          entries.set(currentName, currentSecret)
        }
        currentName = undefined
        currentSecret = undefined
      }
      for (const rawLine of res.stdout.split(/\r?\n/u)) {
        const line = rawLine.trim()
        if (line.startsWith('[')) {
          flush()
          continue
        }
        if (line.startsWith('attribute.name = ')) currentName = line.slice('attribute.name = '.length)
        else if (line.startsWith('secret = ')) currentSecret = line.slice('secret = '.length)
      }
      flush()
      return entries
    },
  }
}

/**
 * Resolve the active OS-backed credential backend for the current platform.
 * @param platform - OS platform override (primarily for tests).
 * @returns configured OS keyring backend, or an unavailable stub detailing why.
 */
export async function resolveOsKeyringBackend(platform: NodeJS.Platform = process.platform): Promise<OsKeyringBackend> {
  if (process.env.DSH_CREDENTIALS_KEYRING_MODE === 'memory-test') {
    return createMemoryKeyringBackend()
  }
  if (platform === 'win32') return createWindowsCredentialManagerBackend()
  if (platform === 'linux') return await probeLinuxSecretService()
  return createUnavailableKeyringBackend(
    `OS secure credential storage is not configured for platform "${platform}".`,
  )
}

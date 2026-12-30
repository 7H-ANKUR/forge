/** Persistent NDJSON JSON-RPC client managing the native Rust `forge-skills-engine` binary. */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  RankedSkillCandidate,
  SkillIngestReport,
  SkillRouteResponse,
  SkillRouterConfig,
  SkillRoutingMode,
  SkillSearchResult,
  SkillSourceType,
  SkillTrustLevel,
  VaultSkillDetail,
  VaultSkillSummary,
} from './types.ts'

interface PendingCall {
  readonly resolve: (value: unknown) => void
  readonly reject: (reason: unknown) => void
  readonly timer: ReturnType<typeof setTimeout>
}

export interface RustWorkerOptions {
  readonly dbPath: string
  readonly cacheRoot: string
  readonly binaryPath?: string | undefined
  readonly requestTimeoutMs?: number | undefined
}

const DEFAULT_TIMEOUT_MS = 120_000

/** Locate the compiled `forge-skills-engine` binary across source checkouts and packaged bundles. */
export function resolveSkillsEngineBinary(explicitPath?: string): string {
  if (explicitPath !== undefined && explicitPath.trim() !== '') return explicitPath
  const fromEnv = process.env.FORGE_SKILLS_ENGINE_BIN
  if (fromEnv !== undefined && fromEnv.trim() !== '') return fromEnv

  const exeName = process.platform === 'win32' ? 'forge-skills-engine.exe' : 'forge-skills-engine'
  const here = dirname(fileURLToPath(import.meta.url))
  const execDir = dirname(process.execPath)
  const primaryRuntime = process.env.DSH_PRIMARY_RUNTIME
  const resourcesPath: unknown = Reflect.get(process, 'resourcesPath')
  const candidates = [
    // Packaged Desktop app resources first when set (works under ELECTRON_RUN_AS_NODE=1 too)
    ...(typeof resourcesPath === 'string'
      ? [
        join(resourcesPath, 'bin', exeName),
        join(resourcesPath, 'runtime', exeName),
        join(resourcesPath, exeName),
      ]
      : []),
    ...(primaryRuntime !== undefined && primaryRuntime !== ''
      ? [resolve(primaryRuntime, '../../bin', exeName)]
      : []),
    join(execDir, 'resources', 'bin', exeName),
    resolve(execDir, '../Resources/bin', exeName),
    resolve(here, '../../../../../bin', exeName),
    resolve(here, '../../../../../../bin', exeName),
    // Repo checkout: packages/skill/forge-skills/src or lib -> native/forge-skills-engine/target/release
    resolve(here, '../../../../native/forge-skills-engine/target/release', exeName),
    resolve(here, '../../../../native/forge-skills-engine/target/debug', exeName),
    resolve(here, '../../../../../native/forge-skills-engine/target/release', exeName),
    resolve(here, '../../../../../native/forge-skills-engine/target/debug', exeName),
    resolve(process.cwd(), 'native/forge-skills-engine/target/release', exeName),
    resolve(process.cwd(), 'native/forge-skills-engine/target/debug', exeName),
  ]

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return exeName
}

/** Locate the repository's shipped built-in gap `skills/` directory when present. */
export function resolveBuiltinGapSkillsDir(): string | undefined {
  const fromEnv = process.env.FORGE_BUILTIN_SKILLS_DIR
  if (fromEnv !== undefined && fromEnv.trim() !== '' && existsSync(fromEnv)) return fromEnv
  const here = dirname(fileURLToPath(import.meta.url))
  const execDir = dirname(process.execPath)
  const primaryRuntime = process.env.DSH_PRIMARY_RUNTIME
  const resourcesPath: unknown = Reflect.get(process, 'resourcesPath')
  const candidates = [
    ...(typeof resourcesPath === 'string' ? [join(resourcesPath, 'skills')] : []),
    ...(primaryRuntime !== undefined && primaryRuntime !== ''
      ? [resolve(primaryRuntime, '../../skills')]
      : []),
    join(execDir, 'resources', 'skills'),
    resolve(execDir, '../Resources/skills'),
    resolve(here, '../../../../../skills'),
    resolve(here, '../../../../../../skills'),
    resolve(here, '../../../../skills'),
    resolve(process.cwd(), 'skills'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

/** Persistent child-process RPC bridge to the Rust `forge-skills-engine`. */
export class RustSkillsWorker {
  private child: ChildProcessWithoutNullStreams | undefined
  private buffer = ''
  private nextId = 1
  private disposed = false
  private readonly pending = new Map<number, PendingCall>()
  private readonly binary: string
  private readonly timeoutMs: number

  constructor(private readonly options: RustWorkerOptions) {
    this.binary = resolveSkillsEngineBinary(options.binaryPath)
    this.timeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private ensureChild(): ChildProcessWithoutNullStreams {
    if (this.disposed) {
      throw new Error('forge-skills: Rust skills worker has been disposed')
    }
    if (this.child !== undefined && this.child.exitCode === null && !this.child.killed) {
      return this.child
    }

    const child = spawn(
      this.binary,
      ['--db', this.options.dbPath, 'serve-stdio', '--cache-root', this.options.cacheRoot],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
    )

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk
      while (true) {
        const nl = this.buffer.indexOf('\n')
        if (nl < 0) break
        const line = this.buffer.slice(0, nl).trim()
        this.buffer = this.buffer.slice(nl + 1)
        if (line === '') continue
        this.handleLine(line)
      }
    })

    child.once('error', (error) => {
      this.failAllPending(new Error(`forge-skills: failed to spawn Rust engine (${this.binary}): ${error.message}`))
      if (this.child === child) this.child = undefined
    })

    child.once('exit', (code, signal) => {
      this.failAllPending(
        new Error(`forge-skills: Rust engine exited unexpectedly (code=${String(code)}, signal=${String(signal)})`),
      )
      if (this.child === child) this.child = undefined
    })

    this.child = child
    return child
  }

  private handleLine(line: string): void {
    let parsed: { id?: unknown; ok?: boolean; result?: unknown; error?: string }
    try {
      parsed = JSON.parse(line) as { id?: unknown; ok?: boolean; result?: unknown; error?: string }
    } catch {
      return
    }
    if (typeof parsed.id !== 'number') return
    const entry = this.pending.get(parsed.id)
    if (entry === undefined) return
    this.pending.delete(parsed.id)
    clearTimeout(entry.timer)
    if (parsed.ok) entry.resolve(parsed.result)
    else entry.reject(new Error(parsed.error ?? 'Unknown Rust skills engine error'))
  }

  private failAllPending(reason: Error): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(reason)
      this.pending.delete(id)
    }
  }

  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const child = this.ensureChild()
    const id = this.nextId++
    return new Promise<T>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectPromise(new Error(`forge-skills: RPC timeout waiting for "${method}"`))
      }, this.timeoutMs)

      this.pending.set(id, {
        resolve: resolvePromise as (value: unknown) => void,
        reject: rejectPromise,
        timer,
      })

      const payload = `${JSON.stringify({ id, method, params })}\n`
      child.stdin.write(payload, 'utf8', (err) => {
        if (err) {
          const entry = this.pending.get(id)
          if (entry !== undefined) {
            this.pending.delete(id)
            clearTimeout(entry.timer)
            entry.reject(err)
          }
        }
      })
    })
  }

  async dispose(): Promise<void> {
    this.disposed = true
    const child = this.child
    this.child = undefined
    this.failAllPending(new Error('forge-skills: worker disposed'))
    if (child === undefined) return
    try {
      child.stdin.end()
    } catch {
      // Ignore already-closed stdin
    }
    await new Promise<void>((done) => {
      if (child.exitCode !== null) {
        done()
        return
      }
      const killTimer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // Ignore kill failures on already-exited child
        }
        done()
      }, 1500)
      child.once('exit', () => {
        clearTimeout(killTimer)
        done()
      })
    })
  }

  ping(): Promise<{ status: string; engine: string }> {
    return this.call('ping')
  }

  list(filter?: string, includeDisabled = true): Promise<VaultSkillSummary[]> {
    return this.call('list', { filter: filter ?? null, include_disabled: includeDisabled })
  }

  search(query: string, limit = 15, includeDisabled = false): Promise<SkillSearchResult[]> {
    return this.call('search', { query, limit, include_disabled: includeDisabled })
  }

  get(nameOrId: string): Promise<VaultSkillDetail | null> {
    return this.call('get', { name_or_id: nameOrId })
  }

  loadResource(nameOrId: string, relativePath: string): Promise<{ content: string }> {
    return this.call('load_resource', { name_or_id: nameOrId, relative_path: relativePath })
  }

  ingestDir(
    path: string,
    sourceType: SkillSourceType = 'local',
    sourceRepository?: string,
    sourceRevision?: string,
  ): Promise<SkillIngestReport> {
    return this.call('ingest_dir', {
      path,
      source_type: sourceType,
      source_repository: sourceRepository ?? null,
      source_revision: sourceRevision ?? null,
    })
  }

  ingestGit(url: string, sourceType: SkillSourceType = 'official_catalog', cacheName?: string): Promise<SkillIngestReport> {
    return this.call('ingest_git', {
      url,
      source_type: sourceType,
      cache_name: cacheName ?? null,
    })
  }

  reload(dirs: readonly string[], builtinDir?: string): Promise<SkillIngestReport[]> {
    return this.call('reload', { dirs, builtin_dir: builtinDir ?? null })
  }

  reloadSkill(nameOrId: string): Promise<SkillIngestReport> {
    return this.call('reload_skill', { name_or_id: nameOrId })
  }

  setEnabled(nameOrId: string, enabled: boolean): Promise<{ updated: boolean }> {
    return this.call('set_enabled', { name_or_id: nameOrId, enabled })
  }

  setTrust(nameOrId: string, trustLevel: SkillTrustLevel): Promise<{ updated: boolean }> {
    return this.call('set_trust', { name_or_id: nameOrId, trust_level: trustLevel })
  }

  remove(nameOrId: string): Promise<{ removed: number }> {
    return this.call('remove', { name_or_id: nameOrId })
  }

  getMode(
    projectRoot?: string,
  ): Promise<{ mode: SkillRoutingMode; global_mode?: SkillRoutingMode; project_mode?: SkillRoutingMode | null }> {
    return this.call('get_mode', { project_root: projectRoot ?? null })
  }

  setMode(mode: SkillRoutingMode, projectRoot?: string): Promise<{ mode: SkillRoutingMode }> {
    return this.call('set_mode', { mode, project_root: projectRoot ?? null })
  }

  clearMode(projectRoot: string): Promise<{ mode: SkillRoutingMode }> {
    return this.call('clear_mode', { project_root: projectRoot })
  }

  pinSkill(name: string, pinned: boolean, projectRoot?: string): Promise<{ pinned_skills: string[] }> {
    return this.call('pin_skill', { name, pinned, project_root: projectRoot ?? null })
  }

  blockSkill(name: string, blocked: boolean, projectRoot?: string): Promise<{ blocked_skills: string[] }> {
    return this.call('block_skill', { name, blocked, project_root: projectRoot ?? null })
  }

  getRouterConfig(): Promise<SkillRouterConfig> {
    return this.call('get_router_config')
  }

  setRouterConfig(config: SkillRouterConfig): Promise<SkillRouterConfig> {
    return this.call('set_router_config', config as unknown as Record<string, unknown>)
  }

  route(request: {
    query: string
    project_root?: string | null
    active_files?: readonly string[]
    manual_skills?: readonly string[]
    excluded_skills?: readonly string[]
    approved_skills?: readonly string[]
    mode_override?: SkillRoutingMode | null
    include_bodies?: boolean
  }): Promise<SkillRouteResponse> {
    return this.call('route', {
      active_files: [],
      manual_skills: [],
      excluded_skills: [],
      approved_skills: [],
      include_bodies: true,
      ...request,
    })
  }

  recordActivation(skillId: string, manual: boolean, success = true): Promise<{ ok: boolean }> {
    return this.call('record_activation', { skill_id: skillId, manual, success })
  }

  sessionGet(sessionId: string): Promise<{
    manual_skills: string[]
    approved_skills: string[]
    excluded_skills: string[]
  }> {
    return this.call('session_get', { session_id: sessionId })
  }

  sessionSetSkill(
    sessionId: string,
    skillName: string,
    state: 'manual' | 'approved' | 'excluded',
  ): Promise<{ ok: boolean }> {
    return this.call('session_set_skill', { session_id: sessionId, skill_name: skillName, state })
  }

  sessionDeleteSkill(sessionId: string, skillName: string): Promise<{ ok: boolean }> {
    return this.call('session_delete_skill', { session_id: sessionId, skill_name: skillName })
  }
}

export type { RankedSkillCandidate }

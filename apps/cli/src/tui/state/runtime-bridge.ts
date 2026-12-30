/**
 * Real FORGE runtime bridge for the full-screen Terminal UI & Live Swarm Monitor.
 *
 * Connects strictly to existing FORGE services (`provider.ts`, `RustSkillsWorker`,
 * `ProjectMemoryStore`, `runProfile`, `ctx.agents`, `ctx.subagents`, `ctx.agentTeams`).
 * Never fabricates agents, messages, models, tokens, or approvals.
 */

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { loadLayeredEnv } from '@deepseek-ai/dsh-app-boot'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { RustSkillsWorker, resolveBuiltinGapSkillsDir } from '@deepseek-ai/dsh-forge-skills'
import { computeProjectIdentity, ProjectMemoryStore } from '@deepseek-ai/dsh-forge-memory-store'
import {
  createCliCredentials,
  FORGE_CLI_PROVIDERS,
  listProvidersSummary,
  saveCliProvider,
  testProviderEndpoint,
  type ProviderProtocol,
} from '../../provider.ts'
import { runProfile, type RunProfileOptions } from '../../profile-boot.ts'
import type { LiveCommandDescriptor } from './commands.ts'
import type {
  ExecutionMode,
  SwarmActivityEntry,
  SwarmAgentEntry,
  SwarmAgentState,
  SwarmTaskEntry,
  TuiDiffFileSummary,
  TuiMemoryEntry,
  TuiModelEntry,
  TuiSessionItem,
  TuiSkillEntry,
  TuiToolCall,
  TuiUsageSummary,
} from './types.ts'

const execFileAsync = promisify(execFile)

export interface RuntimeCallbacks {
  onChange(): void
  onStreamDelta(messageId: string, delta: string): void
  onAssistantMessage(messageId: string, fullText: string, modelLabel?: string): void
  onTurnState?(busy: boolean, label?: string): void
  onToolEvent(tool: TuiToolCall): void
  onSwarmActivity(entry: SwarmActivityEntry): void
  onSwarmRefresh(): void
  onApprovalRequest(req: {
    id: string
    toolName: string
    target: string
    reason: string
    risk: 'low' | 'medium' | 'high'
    resolve: (decision: 'allow-once' | 'allow-session' | 'deny') => void
  }): void
  onPlanReview?(req: {
    plan: string
    approveLabel: string
    rejectLabel: string
    resolve: (decision: { approved: boolean; feedback?: string }) => void
  }): void
  onCommandsChanged?(descriptors: readonly LiveCommandDescriptor[]): void
  onCommandEvent?(event: { phase: 'run' | 'done'; commandId: string; name?: string; args?: string; kind?: 'success' | 'error'; text?: string }): void
  onNotice(message: string): void
}

export interface RegistryCommandExecutionResult {
  readonly executed: boolean
  readonly commandId?: string
  readonly kind?: 'success' | 'error'
  readonly text?: string
  readonly cancelled?: boolean
}

export interface InitialRuntimeSnapshot {
  readonly branch: string | null
  readonly provider: string
  readonly model: string
  readonly models: TuiModelEntry[]
  readonly skills: TuiSkillEntry[]
  readonly memories: TuiMemoryEntry[]
  readonly diffFiles: TuiDiffFileSummary[]
  readonly sessions: TuiSessionItem[]
}

/** Untyped narrow helpers to invoke existing Cordis services without duplicating host types. */
interface DynamicAgent {
  session: {
    id: string
    header?: { cwd?: string; origin?: string }
    append?: (type: string, data: Record<string, unknown>) => void
    events?: readonly { seq: number; time?: number; type: string; data?: Record<string, unknown> }[]
  }
  inbox?: {
    append?: (target: 'next-turn' | 'next-step', msg: unknown) => void
  }
  cancel?: () => void
}

interface DynamicAgentHandle {
  agent: DynamicAgent
  dispose?: () => Promise<void>
}

interface DynamicContext extends Context {
  get(name: string): unknown
}

async function runReadOnlyGit(cwd: string, args: readonly string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', [...args], {
      cwd,
      timeout: 5000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    })
    return stdout
  } catch {
    return null
  }
}

export class ForgeTuiRuntimeBridge {
  private workspaceRoot: string
  private readonly home: string
  private readonly callbacks: RuntimeCallbacks
  private readonly profileOptions: Pick<RunProfileOptions, 'packageManager'>

  private ctx: DynamicContext | null = null
  private shutdownFn: (() => Promise<void>) | null = null
  private rootAgent: DynamicAgent | null = null
  private rootAgentDispose: (() => Promise<void>) | null = null
  private bootingPromise: Promise<DynamicContext> | null = null
  private eventDisposers: Array<() => void> = []
  private activitySeq = 0
  private activeAbort: AbortController | null = null
  private activeCommandAbort: AbortController | null = null
  private disposed = false

  constructor(
    workspaceRoot: string,
    callbacks: RuntimeCallbacks,
    profileOptions: Pick<RunProfileOptions, 'packageManager'> = {},
  ) {
    this.workspaceRoot = resolve(workspaceRoot)
    this.home = resolveDshHome()
    this.callbacks = callbacks
    this.profileOptions = profileOptions
  }

  /** Change active workspace directory cleanly for `/cd`. */
  setWorkspaceRoot(nextDir: string): string {
    const resolved = resolve(this.workspaceRoot, nextDir)
    if (!existsSync(resolved)) {
      throw new Error(`Directory not found: ${resolved}`)
    }
    this.workspaceRoot = resolved
    return resolved
  }

  /** Fast non-blocking initial read of local workspace, providers, skills, memory, and diffs. */
  async loadInitialSnapshot(): Promise<InitialRuntimeSnapshot> {
    const [branchRaw, providerInfo, skills, memories, diffFiles] = await Promise.all([
      runReadOnlyGit(this.workspaceRoot, ['branch', '--show-current']),
      this.readProviders(),
      this.readSkills(),
      this.readMemories(),
      this.readDiffFiles(),
    ])
    const branch = branchRaw?.trim() ? branchRaw.trim() : null
    return {
      branch,
      provider: providerInfo.provider,
      model: providerInfo.model,
      models: providerInfo.models,
      skills,
      memories,
      diffFiles,
      sessions: [],
    }
  }

  async readProviders(): Promise<{ provider: string; model: string; models: TuiModelEntry[] }> {
    let creds: Awaited<ReturnType<typeof createCliCredentials>> | undefined
    try {
      creds = await createCliCredentials(this.home)
      const summary = await listProvidersSummary(this.home, creds)
      const models: TuiModelEntry[] = []
      for (const p of summary.providers) {
        const local = p.id === 'ollama' || p.id === 'lmstudio' || p.id === 'vllm' || p.id === 'llama-cpp'
        const configured = p.credentialConfigured || local
        if (!configured && p.models.length === 0) continue
        const modelIds = p.models.length > 0
          ? p.models
          : p.defaultModel
            ? [p.defaultModel]
            : []
        for (const modelId of modelIds) {
          models.push({
            id: modelId,
            provider: p.id,
            label: `${p.id}/${modelId}`,
            local,
            connected: configured,
            reasoningSupported: /o1|o3|o4|r1|claude|gemini-2\.5|sonnet-4|sonnet-5/iu.test(modelId),
          })
        }
      }
      const defProviderEntry = summary.defaultProvider
        ? summary.providers.find(p => p.id === summary.defaultProvider)
        : undefined
      const defHasCred = defProviderEntry !== undefined && (defProviderEntry.credentialConfigured || defProviderEntry.id === 'ollama')
      const activeProvider = defHasCred && summary.defaultProvider ? summary.defaultProvider : 'Select model'
      const activeModel = defHasCred && summary.defaultModel ? summary.defaultModel : 'Select model'
      return { provider: activeProvider, model: activeModel, models }
    } catch {
      return { provider: 'Select model', model: 'Select model', models: [] }
    } finally {
      await creds?.dispose()
    }
  }

  /** Test connectivity & fetch all accessible models for a built-in or custom provider. */
  async testAndDiscoverProvider(options: {
    readonly providerId: string
    readonly baseURL: string
    readonly api: ProviderProtocol
    readonly apiKey: string
  }): Promise<{ readonly ok: boolean; readonly models: readonly string[]; readonly error?: string }> {
    let creds: Awaited<ReturnType<typeof createCliCredentials>> | undefined
    try {
      let effectiveKey = options.apiKey.trim()
      if (!effectiveKey) {
        creds = await createCliCredentials(this.home)
        const preset = FORGE_CLI_PROVIDERS.find(p => p.id === options.providerId)
        const keyRef = preset?.keyRef ?? `${options.providerId.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`
        effectiveKey = (await creds.resolve(keyRef)) ?? ''
      }
      return await testProviderEndpoint({
        baseURL: options.baseURL,
        api: options.api,
        ...(effectiveKey ? { apiKey: effectiveKey } : {}),
      })
    } catch (error) {
      return { ok: false, models: [], error: error instanceof Error ? error.message : String(error) }
    } finally {
      await creds?.dispose()
    }
  }

  /** Persist API key in OS keyring + all discovered models + default selection across CLI & Desktop. */
  async saveConnectedProvider(options: {
    readonly routeId: string
    readonly displayName: string
    readonly api: ProviderProtocol
    readonly baseURL: string
    readonly apiKey: string
    readonly models: readonly string[]
    readonly defaultModel: string
  }): Promise<{
    readonly ok: boolean
    readonly error?: string
    readonly provider?: string
    readonly model?: string
    readonly models?: TuiModelEntry[]
  }> {
    let creds: Awaited<ReturnType<typeof createCliCredentials>> | undefined
    try {
      creds = await createCliCredentials(this.home)
      const saved = await saveCliProvider({
        home: this.home,
        credentials: creds,
        routeId: options.routeId,
        displayName: options.displayName,
        api: options.api,
        baseURL: options.baseURL,
        apiKey: options.apiKey,
        models: options.models,
        defaultModel: options.defaultModel,
        setAsDefault: true,
      })
      const refreshed = await this.readProviders()
      return {
        ok: true,
        provider: saved.routeId,
        model: saved.defaultModel ?? options.defaultModel,
        models: refreshed.models,
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      await creds?.dispose()
    }
  }

  async readSkills(): Promise<TuiSkillEntry[]> {
    const dbPath = join(this.home, 'skill-vault', 'index.sqlite')
    if (!existsSync(dbPath)) return []
    const worker = new RustSkillsWorker({
      dbPath,
      cacheRoot: join(this.home, 'skill-vault'),
    })
    try {
      await worker.ping()
      const gapDir = resolveBuiltinGapSkillsDir()
      if (gapDir && existsSync(gapDir)) {
        await worker.ingestDir(gapDir, 'builtin', 'builtin://forge').catch(() => undefined)
      }
      const list = await worker.list(undefined, true)
      return list.map(s => ({
        name: s.name,
        description: s.description,
        source: s.source_type,
        enabled: s.enabled,
        trust: s.trust_level,
      }))
    } catch {
      return []
    } finally {
      await worker.dispose()
    }
  }

  async readMemories(): Promise<TuiMemoryEntry[]> {
    const baseDir = join(this.home, 'forge-memory')
    try {
      const id = computeProjectIdentity(this.workspaceRoot, { storageBaseDir: baseDir })
      if (!existsSync(id.dbPath)) return []
      const store = new ProjectMemoryStore({ identity: id })
      try {
        const items = store.listMemories({ limit: 50 })
        return items.map(m => ({
          id: m.id,
          type: m.memoryType,
          title: m.title,
          validity: m.validityStatus,
          content: m.content,
        }))
      } finally {
        await store.close()
      }
    } catch {
      return []
    }
  }

  async readDiffFiles(): Promise<TuiDiffFileSummary[]> {
    const [statusOut, numstatOut] = await Promise.all([
      runReadOnlyGit(this.workspaceRoot, ['status', '--porcelain']),
      runReadOnlyGit(this.workspaceRoot, ['diff', '--numstat']),
    ])
    if (!statusOut) return []
    const stats = new Map<string, { added: number; deleted: number }>()
    for (const line of (numstatOut ?? '').split(/\r?\n/u)) {
      const parts = line.split('\t')
      if (parts.length < 3) continue
      const file = (parts[2] ?? '').trim().replaceAll('\\', '/')
      if (!file) continue
      stats.set(file, {
        added: parts[0] === '-' ? 0 : Number.parseInt(parts[0] ?? '0', 10) || 0,
        deleted: parts[1] === '-' ? 0 : Number.parseInt(parts[1] ?? '0', 10) || 0,
      })
    }
    const files: TuiDiffFileSummary[] = []
    for (const line of statusOut.split(/\r?\n/u)) {
      if (line.length < 4) continue
      const code = line.slice(0, 2).trim() || 'M'
      const file = line.slice(3).trim().replaceAll('\\', '/')
      const s = stats.get(file)
      files.push({
        path: file,
        status: code === '??' ? 'untracked' : code,
        added: s?.added ?? 0,
        deleted: s?.deleted ?? 0,
      })
    }
    return files
  }

  async readFileDiff(relPath: string): Promise<string> {
    if (!relPath || isAbsolute(relPath) || relPath.includes('\0')) {
      return 'Invalid file path.'
    }
    const abs = resolve(this.workspaceRoot, relPath)
    const rel = relative(this.workspaceRoot, abs)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
      return 'Path escapes workspace root.'
    }
    const diff = await runReadOnlyGit(this.workspaceRoot, ['diff', '--', rel])
    if (diff && diff.trim().length > 0) return diff
    return '(No unstaged diff — file may be untracked, staged, or binary.)'
  }

  /** Lazily boot the real FORGE Cordis runtime sharing `$DSH_HOME` with Desktop & Web. */
  async ensureRuntime(): Promise<DynamicContext> {
    if (this.ctx) return this.ctx
    if (this.bootingPromise) return this.bootingPromise

    this.bootingPromise = (async () => {
      const booted = await runProfile({
        environment: loadLayeredEnv('dsh'),
        profile: 'web',
        patchFiles: [],
        args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
        ...this.profileOptions,
      })
      const ctx = booted.ctx
      const shutdown = async () => { await booted.shutdown.shutdown(0) }
      try {
        this.subscribeRuntimeEvents(ctx)
        this.ctx = ctx
        this.shutdownFn = shutdown
        await this.ensureRootAgent(ctx)
        this.publishLiveCommands()
        this.callbacks.onSwarmRefresh()
        return ctx
      } catch (error) {
        for (const d of this.eventDisposers.splice(0)) {
          try { d() } catch {}
        }
        this.ctx = null
        this.rootAgent = null
        this.rootAgentDispose = null
        this.shutdownFn = null
        await shutdown().catch(() => undefined)
        throw error
      }
    })()

    try {
      return await this.bootingPromise
    } catch (error) {
      this.bootingPromise = null
      throw error
    }
  }

  private async ensureRootAgent(ctx: DynamicContext): Promise<DynamicAgent | null> {
    if (this.rootAgent) return this.rootAgent
    const agents = ctx.get('agents') as {
      create?: (opts: {
        sessionId: string
        meta?: { cwd?: string; agentPreset?: string }
        setup?: (agentCtx: unknown) => Promise<void>
      }) => Promise<DynamicAgentHandle | DynamicAgent>
      list?: () => DynamicAgent[]
    } | undefined
    if (!agents) return null
    const existing = agents.list?.().find(a => a.session.header?.origin !== 'subagent')
    if (existing) {
      this.rootAgent = existing
      return existing
    }
    if (typeof agents.create === 'function') {
      const presets = ctx.get('agentPresets') as {
        resolve?: (id?: string) => Promise<{ id: string }>
        mount?: (agentCtx: unknown, id: string) => Promise<unknown>
      } | undefined
      let agentPreset: string | undefined
      let setup: ((agentCtx: unknown) => Promise<void>) | undefined
      if (presets?.resolve && presets.mount) {
        const resolved = await presets.resolve(undefined)
        agentPreset = resolved.id
        const presetId = resolved.id
        setup = async (agentCtx: unknown) => {
          await presets.mount?.(agentCtx, presetId)
        }
      }
      const created = await agents.create({
        sessionId: randomUUID(),
        meta: {
          cwd: this.workspaceRoot,
          ...(agentPreset ? { agentPreset } : {}),
        },
        ...(setup ? { setup } : {}),
      })
      if ('agent' in created) {
        this.rootAgent = created.agent
        this.rootAgentDispose = typeof created.dispose === 'function' ? created.dispose.bind(created) : null
        return created.agent
      }
      this.rootAgent = created
      return this.rootAgent
    }
    return null
  }

  private subscribeRuntimeEvents(ctx: DynamicContext): void {
    const on = (event: string, listener: (...args: unknown[]) => unknown): void => {
      const dispose = (ctx.on as unknown as (name: string, fn: (...a: unknown[]) => unknown) => () => void)(event, listener)
      if (typeof dispose === 'function') this.eventDisposers.push(dispose)
    }

    // Live command discovery when plugins or skills register/unregister commands.
    on('commands/change', () => {
      this.publishLiveCommands()
    })

    // Register listener on the `user-questions/request` Cordis waterfall via `ctx.on`
    // (NOT `ctx.waterfall`, which dispatches the event instead of listening).
    on('user-questions/request', async (request: unknown, next: unknown) => {
      const req = request as {
        questions?: Array<{
          id: string
          header?: string
          question?: string
          detail?: string
          options?: Array<{ label: string; description?: string }>
          intent?: { kind: string; approve?: string; reject?: string; callId?: string }
        }>
        signal?: AbortSignal
      }
      const passThrough = async (): Promise<unknown> =>
        typeof next === 'function' ? (next as () => Promise<unknown>)() : undefined

      const q = req.questions?.[0]
      if (!q || !q.intent) return passThrough()

      if (q.intent.kind === 'plan-review' && this.callbacks.onPlanReview) {
        const approveLabel = q.intent.approve ?? q.options?.[0]?.label ?? 'Approve plan'
        const rejectLabel = q.options?.find(o => o.label !== approveLabel)?.label ?? 'Keep planning'
        return new Promise((resolveAnswer, rejectAnswer) => {
          const onAbort = (): void => {
            rejectAnswer(new Error('Plan review cancelled'))
          }
          req.signal?.addEventListener('abort', onAbort, { once: true })
          this.callbacks.onPlanReview?.({
            plan: q.detail ?? q.question ?? '# Plan',
            approveLabel,
            rejectLabel,
            resolve: (decision) => {
              req.signal?.removeEventListener('abort', onAbort)
              if (decision.approved) {
                resolveAnswer({ answers: [{ id: q.id, selected: [approveLabel] }] })
              } else {
                resolveAnswer({
                  answers: [{
                    id: q.id,
                    selected: [rejectLabel],
                    ...(decision.feedback ? { custom: decision.feedback } : {}),
                  }],
                })
              }
            },
          })
        })
      }

      if (q.intent.kind === 'approval') {
        const approveLabel = q.intent.approve ?? 'Allow once'
        const rejectLabel = q.intent.reject ?? 'Deny'
        return new Promise((resolveAnswer, rejectAnswer) => {
          const onAbort = (): void => {
            rejectAnswer(new Error('Approval request cancelled'))
          }
          req.signal?.addEventListener('abort', onAbort, { once: true })
          this.callbacks.onApprovalRequest({
            id: q.id,
            toolName: q.header ?? 'Tool approval',
            target: q.detail ?? q.question ?? '',
            reason: q.question ?? 'Permission required',
            risk: 'medium',
            resolve: (decision) => {
              req.signal?.removeEventListener('abort', onAbort)
              resolveAnswer({
                answers: [{
                  id: q.id,
                  selected: [decision === 'deny' ? rejectLabel : approveLabel],
                }],
              })
            },
          })
        })
      }

      return passThrough()
    })

    on('subagent/start', (info: unknown) => {
      const row = info as { id?: string; provider?: string; parentSessionId?: string; local?: boolean }
      this.pushActivity({
        agentId: row.id ?? 'unknown',
        agentName: row.id ?? 'subagent',
        kind: 'lifecycle',
        summary: `Started subagent (${row.provider ?? 'local'})`,
        detail: `parent=${row.parentSessionId ?? 'lead'} local=${String(row.local ?? true)}`,
      })
      this.callbacks.onSwarmRefresh()
    })

    on('subagent/end', (info: unknown) => {
      const row = info as { id?: string; reason?: string; provider?: string }
      this.pushActivity({
        agentId: row.id ?? 'unknown',
        agentName: row.id ?? 'subagent',
        kind: 'lifecycle',
        summary: `Subagent finished (${row.reason ?? 'done'})`,
        detail: `provider=${row.provider ?? 'local'} reason=${row.reason ?? 'completed'}`,
      })
      this.callbacks.onSwarmRefresh()
    })

    on('session/event', (session: unknown, event: unknown) => {
      const sess = session as { id?: string }
      const ev = event as { type?: string; time?: number; data?: Record<string, unknown> }
      if (!ev.type) return
      const agentId = sess.id ?? 'lead'
      const textOf = (value: unknown, fallback = ''): string =>
        typeof value === 'string'
          ? value
          : typeof value === 'number' || typeof value === 'boolean'
            ? String(value)
            : fallback
      if (ev.type === 'tool/call') {
        const name = textOf(ev.data?.['name'], 'tool')
        const target = textOf(ev.data?.['path']) || textOf(ev.data?.['command'])
        const callId = textOf(ev.data?.['id'], `${String(Date.now())}-${name}`)
        this.callbacks.onToolEvent({
          id: callId,
          name,
          target,
          status: 'running',
          startedAt: ev.time ?? Date.now(),
          summary: `${name}${target ? ` ${target}` : ''}`,
          expanded: false,
        })
        this.pushActivity({
          agentId,
          agentName: agentId === this.rootAgent?.session.id ? 'coordinator' : agentId.slice(0, 12),
          kind: 'tool',
          summary: `Running ${name}${target ? ` · ${target}` : ''}`,
          detail: JSON.stringify(ev.data ?? {}, null, 2),
          toolName: name,
          ...(target ? { target } : {}),
        })
      } else if (ev.type === 'tool/result') {
        const name = textOf(ev.data?.['name'], 'tool')
        const failed = Boolean(ev.data?.['isError'] ?? ev.data?.['error'])
        const callId = textOf(ev.data?.['id'], `${String(Date.now())}-${name}`)
        const detailText = textOf(ev.data?.['summary']) || textOf(ev.data?.['result']) || textOf(ev.data?.['error'])
        this.callbacks.onToolEvent({
          id: callId,
          name,
          target: '',
          status: failed ? 'failed' : 'completed',
          startedAt: ev.time ?? Date.now(),
          summary: failed ? `${name} failed` : `${name} completed`,
          outputPreview: detailText.slice(0, 2000),
          expanded: false,
        })
        this.pushActivity({
          agentId,
          agentName: agentId === this.rootAgent?.session.id ? 'coordinator' : agentId.slice(0, 12),
          kind: failed ? 'error' : 'tool',
          summary: `${name} ${failed ? 'failed' : 'completed'}`,
          detail: detailText,
          toolName: name,
        })
      } else if (ev.type === 'turn/start') {
        this.callbacks.onTurnState?.(true, 'Thinking…')
      } else if (ev.type === 'turn/end') {
        this.callbacks.onTurnState?.(false, '')
      } else if (ev.type === 'assistant/message') {
        const raw: unknown = ev.data?.['message'] ?? ev.data
        const msgObj = typeof raw === 'object' && raw !== null
          ? raw as { id?: unknown; model?: unknown; content?: unknown }
          : undefined
        const content = Array.isArray(msgObj?.content) ? msgObj.content : []
        const text = content
          .filter((part): part is { type?: unknown; text: string } =>
            typeof part === 'object' && part !== null
            && (part as { type?: unknown }).type === 'text'
            && typeof (part as { text?: unknown }).text === 'string')
          .map(part => part.text)
          .join('')
          .trim()
        if (text) {
          const id = typeof msgObj?.id === 'string' ? msgObj.id : `assistant-${String(ev.time ?? Date.now())}`
          const model = typeof msgObj?.model === 'string' ? msgObj.model : undefined
          this.callbacks.onAssistantMessage(id, text, model)
        }
      } else if (ev.type === 'command/run') {
        const commandId = textOf(ev.data?.['commandId'])
        const name = textOf(ev.data?.['name'])
        const args = textOf(ev.data?.['args'])
        this.callbacks.onCommandEvent?.({ phase: 'run', commandId, name, args })
        this.pushActivity({
          agentId,
          agentName: agentId === this.rootAgent?.session.id ? 'coordinator' : agentId.slice(0, 12),
          kind: 'lifecycle',
          summary: `Command /${name}${args.trim() ? ` ${args.trim()}` : ''}`,
          detail: `commandId=${commandId}`,
        })
      } else if (ev.type === 'command/done') {
        const commandId = textOf(ev.data?.['commandId'])
        const kind = ev.data?.['kind'] === 'error' ? 'error' : 'success'
        const text = textOf(ev.data?.['text'])
        this.callbacks.onCommandEvent?.({ phase: 'done', commandId, kind, text })
      } else if (ev.type === 'team/task' || ev.type === 'team/mode') {
        this.callbacks.onSwarmRefresh()
      }
    })
  }

  private getCommandsService(): {
    list?: (agent: DynamicAgent) => readonly LiveCommandDescriptor[]
    find?: (agent: DynamicAgent, name: string) => LiveCommandDescriptor | undefined
    execute?: (
      agent: DynamicAgent,
      line: string,
      attachments: readonly unknown[],
      signal: AbortSignal,
    ) => Promise<{ commandId: string; result: { kind: 'success' | 'error'; text?: string } } | undefined>
  } | undefined {
    return this.ctx?.get('commands') as {
      list?: (agent: DynamicAgent) => readonly LiveCommandDescriptor[]
      find?: (agent: DynamicAgent, name: string) => LiveCommandDescriptor | undefined
      execute?: (
        agent: DynamicAgent,
        line: string,
        attachments: readonly unknown[],
        signal: AbortSignal,
      ) => Promise<{ commandId: string; result: { kind: 'success' | 'error'; text?: string } } | undefined>
    } | undefined
  }

  /** Publish latest effective command descriptors from `ctx.commands.list(agent)`. */
  private publishLiveCommands(): void {
    const list = this.listCommands()
    if (list.length > 0 || this.ctx?.get('commands') !== undefined) {
      this.callbacks.onCommandsChanged?.(list)
    }
  }

  /** Read live command descriptors from `ctx.commands.list(rootAgent)`. */
  listCommands(): readonly LiveCommandDescriptor[] {
    const service = this.getCommandsService()
    if (!service?.list || !this.rootAgent) return []
    try {
      return service.list(this.rootAgent)
    } catch {
      return []
    }
  }

  /** Look up one live command via `ctx.commands.find(rootAgent, name)`. */
  findCommand(name: string): LiveCommandDescriptor | undefined {
    const service = this.getCommandsService()
    if (!service?.find || !this.rootAgent) return undefined
    try {
      return service.find(this.rootAgent, name)
    } catch {
      return undefined
    }
  }

  /**
   * Execute a slash command through the real `ctx.commands.execute` plane.
   * Preserves `command/run`/`command/done`, cancellation, agent scoping, and error outcomes.
   */
  async executeRegistryCommand(line: string, externalSignal?: AbortSignal): Promise<RegistryCommandExecutionResult> {
    const ctx = await this.ensureRuntime()
    const root = await this.ensureRootAgent(ctx)
    const service = this.getCommandsService()
    if (!root || !service?.execute) {
      return {
        executed: true,
        kind: 'error',
        text: 'Command registry (ctx.commands) is unavailable in this runtime profile.',
      }
    }

    const abort = new AbortController()
    this.activeCommandAbort = abort
    const onExternalAbort = (): void => { abort.abort(externalSignal?.reason) }
    if (externalSignal) {
      if (externalSignal.aborted) abort.abort(externalSignal.reason)
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }

    try {
      const outcome = await service.execute(root, line, [], abort.signal)
      if (outcome === undefined) {
        return { executed: false }
      }
      return {
        executed: true,
        commandId: outcome.commandId,
        kind: outcome.result.kind,
        ...(outcome.result.text !== undefined ? { text: outcome.result.text } : {}),
      }
    } catch (error: unknown) {
      if (abort.signal.aborted) {
        return { executed: true, kind: 'error', text: 'Command cancelled.', cancelled: true }
      }
      return {
        executed: true,
        kind: 'error',
        text: error instanceof Error ? error.message : String(error),
      }
    } finally {
      externalSignal?.removeEventListener('abort', onExternalAbort)
      if (this.activeCommandAbort === abort) this.activeCommandAbort = null
    }
  }

  /** Read real Model Hub INR usage summary when `ctx.forgeModelHub` is mounted. */
  async readModelHubUsage(): Promise<TuiUsageSummary | null> {
    const hub = this.ctx?.get('forgeModelHub') as {
      overview?: () => Promise<{
        usageSummary?: { dailyInr?: number; totalRequests?: number; localRequests?: number }
        budgetStatus?: { level?: string }
      }>
    } | undefined
    if (!hub?.overview) return null
    try {
      const ov = await hub.overview()
      if (!ov.usageSummary) return null
      return {
        dailyInr: ov.usageSummary.dailyInr ?? 0,
        totalRequests: ov.usageSummary.totalRequests ?? 0,
        localRequests: ov.usageSummary.localRequests ?? 0,
        budgetLevel: ov.budgetStatus?.level ?? 'unknown',
      }
    } catch {
      return null
    }
  }

  /** Read live root sessions from `ctx.agents.list()` (never fabricated). */
  readSessions(): TuiSessionItem[] {
    const agents = this.ctx?.get('agents') as {
      list?: () => DynamicAgent[]
    } | undefined
    if (!agents?.list) return []
    try {
      return agents.list()
        .filter(a => a.session.header?.origin !== 'subagent')
        .map(a => ({
          id: a.session.id,
          title: a.session.header?.cwd ? `${a.session.id.slice(0, 8)} · ${a.session.header.cwd}` : a.session.id,
          updatedAt: Date.now(),
          ...(a.session.header?.cwd ? { cwd: a.session.header.cwd } : {}),
        }))
    } catch {
      return []
    }
  }

  /** Refuse subagent stop honestly when base policy sets `interrupt: false`. */
  stopSubagent(targetId: string, interruptEnabled: boolean): { ok: boolean; message: string } {
    if (!interruptEnabled) {
      return {
        ok: false,
        message: `Cannot stop "${targetId}": subagent interruption is disabled by base policy (tool-subagent-control interrupt: false).`,
      }
    }
    return {
      ok: false,
      message: `Interrupt API is not exposed for "${targetId}" in this runtime.`,
    }
  }

  private pushActivity(input: Omit<SwarmActivityEntry, 'id' | 'seq' | 'timestamp'>): void {
    this.activitySeq += 1
    this.callbacks.onSwarmActivity({
      id: `act-${String(this.activitySeq)}`,
      seq: this.activitySeq,
      timestamp: Date.now(),
      ...input,
    })
  }

  /** Collect real subagent roster, Team mode flag, and shared tasks from live Cordis services. */
  async readSwarmSnapshot(defaultProvider: string, defaultModel: string): Promise<{
    agents: SwarmAgentEntry[]
    tasks: SwarmTaskEntry[]
    teamAvailable: boolean
    teamEnabled: boolean
    interruptEnabled: boolean
    error: string | null
  }> {
    if (!this.ctx || !this.rootAgent) {
      return {
        agents: [
          {
            id: 'lead',
            name: 'coordinator',
            role: 'Lead session agent',
            parentId: null,
            provider: defaultProvider,
            model: defaultModel,
            backend: 'in-process',
            local: true,
            continuable: true,
            state: 'inactive',
            currentTask: 'Ready — submit a prompt to start the runtime',
            lastActivity: 'not started yet',
            lastActivityAt: Date.now(),
            paletteIndex: 0,
          },
        ],
        tasks: [],
        teamAvailable: false,
        teamEnabled: false,
        interruptEnabled: false,
        error: null,
      }
    }

    const ctx = this.ctx
    const root = this.rootAgent
    const subagents = ctx.get('subagents') as {
      listDescendants?: (rootId: string) => Promise<Array<{
        id: string
        parentId: string
        path?: string
        name?: string
        label?: string
        provider?: string
        mode?: string
        state?: string
      }>>
    } | undefined

    const agents: SwarmAgentEntry[] = [
      {
        id: root.session.id,
        name: 'coordinator',
        role: 'Lead session agent',
        parentId: null,
        provider: defaultProvider,
        model: defaultModel,
        backend: 'in-process',
        local: true,
        continuable: true,
        state: 'running',
        currentTask: 'Coordinating current session',
        lastActivity: 'active',
        lastActivityAt: Date.now(),
        paletteIndex: 0,
      },
    ]

    let error: string | null = null
    if (subagents?.listDescendants) {
      try {
        const children = await subagents.listDescendants(root.session.id)
        for (let i = 0; i < children.length; i++) {
          const c = children[i]
          if (!c) continue
          const mappedState: SwarmAgentState = c.state === 'running'
            ? 'running'
            : c.state === 'waiting'
              ? 'waiting'
              : c.state === 'failed'
                ? 'failed'
                : c.state === 'completed'
                  ? 'completed'
                  : c.mode === 'unknown'
                    ? 'unavailable'
                    : 'inactive'
          agents.push({
            id: c.id,
            name: c.path ?? c.name ?? c.id.slice(0, 12),
            role: c.label ?? 'Subagent',
            parentId: c.parentId,
            provider: c.provider ?? 'in-process',
            model: defaultModel,
            backend: c.provider ?? 'local',
            local: c.mode !== 'one-shot',
            continuable: c.mode !== 'one-shot' && c.mode !== 'unknown',
            state: mappedState,
            currentTask: c.label ?? 'No task label recorded',
            lastActivity: mappedState,
            lastActivityAt: Date.now(),
            paletteIndex: (i + 1) % 4,
          })
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
      }
    }

    const teams = ctx.get('agentTeams') as {
      isEnabled?: (agent: DynamicAgent) => boolean
      listTasks?: (agent: DynamicAgent) => Array<{
        id: string
        revision: number
        subject: string
        description: string
        status: 'pending' | 'in_progress' | 'completed' | 'deleted'
        ownerId?: string
        ownerName?: string
        blockedBy: string[]
        writeScopes: string[]
        ready: boolean
        writeScopeWarnings: string[]
      }>
    } | undefined

    const teamAvailable = teams !== undefined && typeof teams.isEnabled === 'function'
    let teamEnabled = false
    let tasks: SwarmTaskEntry[] = []
    if (teamAvailable && teams.isEnabled) {
      try {
        teamEnabled = teams.isEnabled(root)
        if (teamEnabled && typeof teams.listTasks === 'function') {
          tasks = teams.listTasks(root).map(t => ({
            id: t.id,
            revision: t.revision,
            subject: t.subject,
            description: t.description,
            status: t.status,
            ...(t.ownerId ? { ownerId: t.ownerId } : {}),
            ...(t.ownerName ? { ownerName: t.ownerName } : {}),
            blockedBy: t.blockedBy,
            writeScopes: t.writeScopes,
            ready: t.ready,
            writeScopeWarnings: t.writeScopeWarnings,
          }))
        }
      } catch (err) {
        error = error ?? (err instanceof Error ? err.message : String(err))
      }
    }

    return {
      agents,
      tasks,
      teamAvailable,
      teamEnabled,
      // Standard dsh-base disables tool-subagent-control `interrupt: false`.
      interruptEnabled: false,
      error,
    }
  }

  /** Toggle real session-scoped Team mode via `ctx.agentTeams.setEnabled`. */
  async setTeamEnabled(enabled: boolean): Promise<{ ok: boolean; error?: string }> {
    try {
      const ctx = await this.ensureRuntime()
      const root = await this.ensureRootAgent(ctx)
      const teams = ctx.get('agentTeams') as {
        setEnabled?: (agent: DynamicAgent, enabled: boolean) => Promise<void>
      } | undefined
      if (!teams?.setEnabled || !root) {
        return { ok: false, error: 'Agent Teams service is not mounted in this composition.' }
      }
      await teams.setEnabled(root, enabled)
      this.pushActivity({
        agentId: root.session.id,
        agentName: 'coordinator',
        kind: 'task',
        summary: `Team mode ${enabled ? 'enabled' : 'disabled'} for this session`,
        detail: `Session ${root.session.id}`,
      })
      this.callbacks.onSwarmRefresh()
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Send a real authorized inter-agent message via `ctx.subagents.sendMessage`. */
  async sendAgentMessage(targetId: string, text: string): Promise<{ ok: boolean; error?: string }> {
    const trimmed = text.trim()
    if (!trimmed) return { ok: false, error: 'Message cannot be empty.' }
    try {
      const ctx = await this.ensureRuntime()
      const root = await this.ensureRootAgent(ctx)
      const subagents = ctx.get('subagents') as {
        sendMessage?: (
          sender: DynamicAgent,
          targetSessionId: string,
          content: Array<{ type: 'text'; text: string }>,
          options: { signal: AbortSignal },
        ) => Promise<unknown>
      } | undefined
      if (!subagents?.sendMessage || !root) {
        return { ok: false, error: 'Subagent messaging service is unavailable.' }
      }
      await subagents.sendMessage(root, targetId, [{ type: 'text', text: trimmed }], {
        signal: AbortSignal.timeout(15_000),
      })
      this.pushActivity({
        agentId: root.session.id,
        agentName: 'coordinator',
        kind: 'message',
        summary: `@${targetId.slice(0, 12)} ${trimmed.slice(0, 80)}`,
        detail: trimmed,
        recipientName: targetId,
      })
      this.callbacks.onSwarmRefresh()
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Read current routing mode from live `ctx.forgeModelHub` when mounted. */
  async readRoutingMode(): Promise<'manual' | 'auto' | 'budget' | 'performance' | 'local_first' | null> {
    const hub = this.ctx?.get('forgeModelHub') as {
      overview?: () => Promise<{ routing?: { mode?: string } }>
    } | undefined
    if (!hub?.overview) return null
    try {
      const ov = await hub.overview()
      const mode = ov.routing?.mode
      if (mode === 'manual' || mode === 'auto' || mode === 'budget' || mode === 'performance' || mode === 'local_first') {
        return mode
      }
      return null
    } catch {
      return null
    }
  }

  /** Submit a real user prompt into the live runtime via `ctx.agents` / `runProfile`. */
  async submitPrompt(
    prompt: string,
    mode: ExecutionMode,
    _modelLabel: string,
    reasoningEffort: string | null = null,
  ): Promise<void> {
    const text = prompt
    const abort = new AbortController()
    this.activeAbort = abort

    try {
      const ctx = await this.ensureRuntime()
      const root = await this.ensureRootAgent(ctx)
      if (!root) {
        throw new Error('Could not initialize root agent session.')
      }

      const modeMap: Record<ExecutionMode, string> = {
        Build: 'workspace-write',
        Plan: 'read-only',
        'Read Only': 'read-only',
      }
      root.session.append?.('sandbox/mode', { mode: modeMap[mode] })
      if (reasoningEffort) {
        root.session.append?.('agent/effort', { effort: reasoningEffort })
      }

      this.pushActivity({
        agentId: root.session.id,
        agentName: 'coordinator',
        kind: 'message',
        summary: `Prompt submitted (${mode}${reasoningEffort ? ` · ${reasoningEffort}` : ''}): ${prompt.slice(0, 64)}`,
        detail: prompt,
      })

      const { createUserMessage } = await import('@deepseek-ai/dsh-llm')
      const msg = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
      if (typeof root.inbox?.append === 'function') {
        root.inbox.append('next-turn', msg)
      } else {
        throw new Error('Root agent does not expose inbox.append() in this profile.')
      }
    } catch (error) {
      if (abort.signal.aborted) {
        this.callbacks.onNotice('Operation cancelled.')
        return
      }
      throw error
    } finally {
      if (this.activeAbort === abort) this.activeAbort = null
    }
  }

  cancelActive(): void {
    this.activeAbort?.abort()
    this.activeCommandAbort?.abort()
    this.rootAgent?.cancel?.()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.activeAbort?.abort()
    this.activeCommandAbort?.abort()
    for (const d of this.eventDisposers.splice(0)) {
      try { d() } catch {}
    }
    if (this.rootAgentDispose) {
      await this.rootAgentDispose().catch(() => undefined)
      this.rootAgentDispose = null
    }
    if (this.shutdownFn) {
      await this.shutdownFn().catch(() => undefined)
      this.shutdownFn = null
    }
    this.ctx = null
    this.rootAgent = null
  }
}

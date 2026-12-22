/**
 * Long-running code graph indexing job coordinator with deduplication,
 * AbortController cancellation, reconnect-safe progress streaming, and clean disposal.
 * @module @deepseek-ai/dsh-api-forge-controller
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { IndexWorkspaceOptions, IndexWorkspaceSummary } from '@deepseek-ai/dsh-forge-code-graph'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { mapForgeError, unavailableServiceError } from './errors.ts'
import type { ForgeIndexJobView } from './types.ts'

interface InternalIndexJob {
  view: ForgeIndexJobView
  controller: AbortController
  promise: Promise<ForgeIndexJobView>
}

export interface StartIndexJobInput {
  projectRoot: string
  projectId: string
  forceFullReindex?: boolean
  maxFileSizeBytes?: number
  extraIgnoredDirs?: string[]
}

/** Coordinates shared background indexing jobs across Desktop, Web, and CLI callers. */
export class ForgeIndexJobManager {
  private readonly jobs = new Map<string, InternalIndexJob>()
  private readonly watchers = new Set<() => void>()
  private readonly lifetime = new AbortController()
  private disposed = false

  constructor(private readonly ctx: Context) {}

  /** Number of currently queued or running indexing jobs. */
  get activeCount(): number {
    let count = 0
    for (const job of this.jobs.values()) {
      if (job.view.status === 'queued' || job.view.status === 'running') count += 1
    }
    return count
  }

  /** List jobs, optionally filtered by `projectId`, newest first. */
  list(projectId?: string): ForgeIndexJobView[] {
    const out: ForgeIndexJobView[] = []
    for (const job of this.jobs.values()) {
      if (projectId !== undefined && job.view.projectId !== projectId) continue
      out.push({ ...job.view })
    }
    return out.sort((a, b) => b.createdAt - a.createdAt)
  }

  /** Retrieve a single job snapshot by id. */
  get(jobId: string): ForgeIndexJobView | undefined {
    const job = this.jobs.get(jobId)
    return job ? { ...job.view } : undefined
  }

  /** Wait for a job to settle and return its final snapshot. */
  async waitFor(jobId: string): Promise<ForgeIndexJobView> {
    const job = this.jobs.get(jobId)
    if (!job) {
      throw new RemoteError('forge/not-found', `Index job "${jobId}" not found.`, {
        resource: 'index-job',
        id: jobId,
      })
    }
    return job.promise
  }

  /**
   * Start (or coalesce into an already-running non-forced job for the same project)
   * a background code graph indexing job using the shared `ctx.forgeCodeGraph` singleton.
   */
  start(input: StartIndexJobInput): ForgeIndexJobView {
    if (this.disposed) {
      throw new RemoteError('forge/rejected', 'ForgeIndexJobManager is disposed.', {
        subsystem: 'code-graph',
        code: 'DISPOSED',
      })
    }

    const codeGraph = this.ctx.get('forgeCodeGraph')
    if (!codeGraph) {
      throw unavailableServiceError('forgeCodeGraph')
    }

    const forceFull = input.forceFullReindex ?? false
    if (!forceFull) {
      for (const existing of this.jobs.values()) {
        if (
          existing.view.projectId === input.projectId
          && (existing.view.status === 'queued' || existing.view.status === 'running')
        ) {
          return { ...existing.view }
        }
      }
    }

    const jobId = `idx-${randomUUID()}`
    const controller = new AbortController()
    const createdAt = Date.now()
    const initialView: ForgeIndexJobView = {
      jobId,
      projectId: input.projectId,
      projectRoot: input.projectRoot,
      status: 'running',
      phase: 'scanning-and-indexing',
      forceFullReindex: forceFull,
      createdAt,
      startedAt: createdAt,
      finishedAt: null,
    }

    const options: IndexWorkspaceOptions = {
      signal: controller.signal,
      forceFullReindex: forceFull,
      ...(input.maxFileSizeBytes !== undefined ? { maxFileSizeBytes: input.maxFileSizeBytes } : {}),
      ...(input.extraIgnoredDirs !== undefined ? { extraIgnoredDirs: input.extraIgnoredDirs } : {}),
    }

    const internal: InternalIndexJob = {
      view: initialView,
      controller,
      promise: Promise.resolve(initialView),
    }

    this.jobs.set(jobId, internal)
    this.notifyWatchers()

    internal.promise = codeGraph.indexProject(input.projectRoot, options).then(
      (summary: IndexWorkspaceSummary) => {
        if (controller.signal.aborted) {
          internal.view = {
            ...internal.view,
            status: 'cancelled',
            phase: 'cancelled',
            finishedAt: Date.now(),
          }
        } else {
          internal.view = {
            ...internal.view,
            status: 'completed',
            phase: 'completed',
            finishedAt: Date.now(),
            summary,
          }
        }
        this.notifyWatchers()
        return { ...internal.view }
      },
      (error: unknown) => {
        if (controller.signal.aborted) {
          internal.view = {
            ...internal.view,
            status: 'cancelled',
            phase: 'cancelled',
            finishedAt: Date.now(),
          }
        } else {
          const mapped = mapForgeError('code-graph', error)
          internal.view = {
            ...internal.view,
            status: 'failed',
            phase: 'failed',
            finishedAt: Date.now(),
            error: mapped.message,
          }
        }
        this.notifyWatchers()
        return { ...internal.view }
      },
    )

    return { ...initialView }
  }

  /** Request cancellation of an active indexing job. Returns `true` if cancellation was triggered. */
  cancel(jobId: string): { jobId: string; cancelled: boolean; status: ForgeIndexJobView['status'] } {
    const job = this.jobs.get(jobId)
    if (!job) {
      throw new RemoteError('forge/not-found', `Index job "${jobId}" not found.`, {
        resource: 'index-job',
        id: jobId,
      })
    }
    if (job.view.status === 'queued' || job.view.status === 'running') {
      job.controller.abort('cancelled-by-caller')
      job.view = {
        ...job.view,
        status: 'cancelled',
        phase: 'cancelled',
        finishedAt: Date.now(),
      }
      this.notifyWatchers()
      return { jobId, cancelled: true, status: 'cancelled' }
    }
    return { jobId, cancelled: false, status: job.view.status }
  }

  /** Stream job snapshots on subscription and after every state transition. */
  async *watch(signal: AbortSignal, projectId?: string): AsyncIterable<ForgeIndexJobView[]> {
    const ended = AbortSignal.any([signal, this.lifetime.signal])
    let wake = Promise.withResolvers<void>()
    let dirty = true
    const notify = (): void => {
      dirty = true
      wake.resolve()
    }
    this.watchers.add(notify)
    ended.addEventListener('abort', notify, { once: true })
    const aborted = (): boolean => ended.aborted
    try {
      while (!aborted()) {
        if (!dirty) await wake.promise
        if (aborted()) break
        dirty = false
        wake = Promise.withResolvers<void>()
        yield this.list(projectId)
      }
    } finally {
      this.watchers.delete(notify)
      ended.removeEventListener('abort', notify)
    }
  }

  /** Cancel all in-flight jobs, end watchers, and await settlement for safe runtime shutdown. */
  async disposeAll(): Promise<number> {
    this.disposed = true
    let cancelled = 0
    const pending: Promise<ForgeIndexJobView>[] = []
    for (const job of this.jobs.values()) {
      if (job.view.status === 'queued' || job.view.status === 'running') {
        job.controller.abort('runtime-shutdown')
        cancelled += 1
      }
      pending.push(job.promise)
    }
    this.lifetime.abort('runtime-shutdown')
    await Promise.allSettled(pending)
    this.notifyWatchers()
    return cancelled
  }

  private notifyWatchers(): void {
    for (const notify of this.watchers) {
      notify()
    }
  }
}

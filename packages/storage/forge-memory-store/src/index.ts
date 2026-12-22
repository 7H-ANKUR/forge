/**
 * FORGE isolated per-project SQLite storage service (`ctx.forgeMemoryStore`).
 *
 * Manages per-project `memory.sqlite` stores keyed by deterministic SHA-256 of
 * canonical root path + normalized Git remote URL, enforcing WAL mode, strict
 * surrogate IDs, and single-writer serialized transactions.
 *
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { computeProjectIdentity } from './identity.ts'
import { ProjectMemoryRepository } from './memory-repository.ts'
import { ProjectMemoryStore } from './store.ts'
import type { MemoryJournalMode, ProjectIdentity } from './types.ts'

export type * from './types.ts'
export type { ProjectMemoryStore } from './store.ts'
export { ProjectMemoryRepository } from './memory-repository.ts'
export {
  computeMemoryFingerprint,
  validateMemoryEvidence,
  validateMemoryInput,
} from './evidence-validator.ts'
export {
  assertNoSecretsInMemoryText,
  computeShannonEntropy,
  isSensitiveMemoryPath,
  scanMemoryTextForSecrets,
} from './secret-filter.ts'
export {
  DEFAULT_CODE_GRAPH_TOKEN_BUDGET,
  DEFAULT_COMBINED_TOKEN_BUDGET,
  DEFAULT_HYBRID_RANKING_WEIGHTS,
  DEFAULT_MEMORY_TOKEN_BUDGET,
  MAX_HYBRID_GRAPH_DEPTH,
  assembleCombinedContext,
  estimateContextTokens,
  formatBoundedMemoryContext,
  retrieveHybridMemories,
} from './hybrid-retrieval.ts'
export { FORGE_MEMORY_APPLICATION_ID, FORGE_MEMORY_SCHEMA_VERSION } from './schema.ts'
export { ForgeMemoryStoreError, type ForgeMemoryStoreErrorCode } from './error.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    forgeMemoryStore: ForgeMemoryStoreService
  }
}

/** Plugin configuration schema. */
export interface Config {
  /** Override base directory for project memory stores (defaults to `$DSH_HOME/forge-memory`). */
  storageBaseDir?: string
  /** SQLite journal mode (`wal` default on local disks). */
  journalMode?: MemoryJournalMode
}

const ForgeMemoryStoreConfig: z<Config> = z.object({
  storageBaseDir: z.string(),
  journalMode: z.union(['wal', 'delete', 'truncate', 'persist'] as const).default('wal'),
})

/** Cordis service managing cached per-project `memory.sqlite` instances. */
export class ForgeMemoryStoreService extends Service {
  static readonly inject: readonly string[] = []

  static readonly Config = ForgeMemoryStoreConfig

  private readonly baseDir: string
  private readonly journalMode: MemoryJournalMode
  private readonly stores = new Map<string, ProjectMemoryStore>()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'forgeMemoryStore')
    this.baseDir = config.storageBaseDir ?? join(resolveDshHome(), 'forge-memory')
    this.journalMode = config.journalMode ?? 'wal'
    ctx.effect(() => () => this.closeAll(), 'forge-memory-store.closeAll')
  }

  /** Compute deterministic project identity for a workspace root directory. */
  resolveIdentity(rootPath: string, remoteUrlOverride?: string | null): ProjectIdentity {
    return computeProjectIdentity(rootPath, {
      ...(remoteUrlOverride !== undefined ? { remoteUrl: remoteUrlOverride } : {}),
      storageBaseDir: this.baseDir,
    })
  }

  /** Open or reuse the isolated `ProjectMemoryStore` for a project root directory. */
  async openProject(rootPath: string, remoteUrlOverride?: string | null): Promise<ProjectMemoryStore> {
    const identity = this.resolveIdentity(rootPath, remoteUrlOverride)
    const existing = this.stores.get(identity.projectId)
    if (existing) {
      await existing.ensureProject()
      return existing
    }
    const store = new ProjectMemoryStore({
      identity,
      journalMode: this.journalMode,
    })
    await store.ensureProject()
    this.stores.set(identity.projectId, store)
    return store
  }

  /** Open or reuse the isolated `ProjectMemoryRepository` backed by the same `memory.sqlite`. */
  async openMemoryRepository(rootPath: string, remoteUrlOverride?: string | null): Promise<ProjectMemoryRepository> {
    const store = await this.openProject(rootPath, remoteUrlOverride)
    return new ProjectMemoryRepository(store)
  }

  /** Close a specific cached project store if open. */
  async closeProject(projectId: string): Promise<void> {
    const store = this.stores.get(projectId)
    if (!store) return
    this.stores.delete(projectId)
    await store.close()
  }

  /** Close all open per-project SQLite handles gracefully. */
  async closeAll(): Promise<void> {
    const all = Array.from(this.stores.values())
    this.stores.clear()
    await Promise.all(all.map(store => store.close()))
  }
}

export default ForgeMemoryStoreService

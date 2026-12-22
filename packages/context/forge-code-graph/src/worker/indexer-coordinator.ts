/**
 * Coordinates workspace scanning, incremental diffing, worker-thread AST parsing,
 * cross-file relationship resolution, single-writer SQLite persistence, debounced watching,
 * and interrupted-job crash recovery.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { watch, type FSWatcher } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type GraphFileInput,
  type GraphRelationshipInput,
  type GraphSymbolInput,
  type ProjectMemoryStore,
} from '@deepseek-ai/dsh-forge-memory-store'
import { ForgeCodeGraphError } from '../error.ts'
import { extractAstFromSource } from '../extractor/ast-extractor.ts'
import type { ExtractedFileAst } from '../extractor/types.ts'
import { PARSER_ENGINE_VERSION, TreeSitterParserManager } from '../parser/parser-manager.ts'
import {
  buildGlobalSymbolMap,
  loadTsconfigPaths,
  resolveFileRelationships,
  type IndexedFileSymbols,
  type ProjectResolutionSnapshot,
} from '../resolver/index.ts'
import {
  computeIncrementalDiff,
  detectCodeLanguage,
  isSensitiveFilePath,
  scanWorkspaceFiles,
  type ScannedSourceFile,
} from '../scanner/index.ts'
import { ParseWorkerPool, SerializedGraphWriter } from './writer-queue.ts'

export interface IndexWorkspaceOptions {
  /** Override max file size in bytes (default 1 MiB). */
  maxFileSizeBytes?: number | undefined
  /** Extra directories to skip during scan. */
  extraIgnoredDirs?: readonly string[] | undefined
  /** Optional cancellation token. */
  signal?: AbortSignal | undefined
  /** Force full re-parse of all files even when hashes match. */
  forceFullReindex?: boolean | undefined
}

export interface IndexWorkspaceSummary {
  projectId: string
  jobId: string
  filesScanned: number
  filesAdded: number
  filesModified: number
  filesRenamed: number
  filesDeleted: number
  filesSkippedUnchanged: number
  filesWithParseErrors: number
  symbolsWritten: number
  relationshipsWritten: number
  interruptedJobsRecovered: number
  durationMs: number
}

export interface WatchWorkspaceOptions {
  debounceMs?: number
  onIndexed?: (summary: IndexWorkspaceSummary) => void
  onError?: (error: Error) => void
}

const COMMIT_CHUNK_SIZE = 100

/** Manages incremental indexing lifecycle and file-watch updates for one workspace. */
export class CodeGraphIndexer {
  private readonly workerPool: ParseWorkerPool
  private readonly inlineParser: TreeSitterParserManager
  private activeRun: Promise<IndexWorkspaceSummary> | null = null
  private pendingRerun = false
  private watcher: FSWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly rootDir: string,
    private readonly store: ProjectMemoryStore,
    options?: {
      concurrency?: number | undefined
      grammarsDir?: string | undefined
    },
  ) {
    this.workerPool = new ParseWorkerPool({
      concurrency: options?.concurrency,
      grammarsDir: options?.grammarsDir,
    })
    this.inlineParser = new TreeSitterParserManager({ grammarsDir: options?.grammarsDir })
  }

  /**
   * Execute an incremental (or full) index run, coalescing overlapping requests safely.
   */
  async indexWorkspace(options?: IndexWorkspaceOptions): Promise<IndexWorkspaceSummary> {
    if (this.activeRun && !options?.forceFullReindex) {
      this.pendingRerun = true
      return this.activeRun
    }

    const run = this.executeIndexRun(options)
    this.activeRun = run
    try {
      const result = await run
      if (this.pendingRerun && !options?.signal?.aborted) {
        this.pendingRerun = false
        return await this.executeIndexRun({
          maxFileSizeBytes: options?.maxFileSizeBytes,
          extraIgnoredDirs: options?.extraIgnoredDirs,
          signal: options?.signal,
        })
      }
      return result
    } finally {
      this.activeRun = null
      this.pendingRerun = false
    }
  }

  private async executeIndexRun(options?: IndexWorkspaceOptions): Promise<IndexWorkspaceSummary> {
    const startMs = Date.now()
    const interruptedJobsRecovered = await this.store.markInterruptedJobs()
    const job = await this.store.startIndexJob()
    const writer = new SerializedGraphWriter(this.store)

    let filesScanned = 0
    let filesIndexed = 0
    let filesRemoved = 0

    try {
      if (options?.signal?.aborted) {
        throw new ForgeCodeGraphError('INDEXING_CANCELLED', 'Indexing cancelled before workspace scan')
      }

      const scan = scanWorkspaceFiles(this.rootDir, {
        ...(options?.maxFileSizeBytes !== undefined ? { maxFileSizeBytes: options.maxFileSizeBytes } : {}),
        ...(options?.extraIgnoredDirs !== undefined ? { extraIgnoredDirs: options.extraIgnoredDirs } : {}),
      })
      filesScanned = scan.files.length

      const actualStoredFiles = this.store.listFiles()
      const storedFiles = options?.forceFullReindex ? [] : actualStoredFiles
      const diff = computeIncrementalDiff(scan.files, storedFiles)
      const scannedPathSet = new Set(scan.files.map(f => f.relativePath))
      const forceDeletedPaths = options?.forceFullReindex
        ? actualStoredFiles.filter(f => !scannedPathSet.has(f.relativePath)).map(f => f.relativePath)
        : []

      if (
        !options?.forceFullReindex
        && diff.added.length === 0
        && diff.modified.length === 0
        && diff.deletedPaths.length === 0
        && diff.renames.length === 0
      ) {
        await this.store.finishIndexJob(job.id, {
          status: 'completed',
          filesScanned,
          filesIndexed: 0,
          filesRemoved: 0,
        })
        return {
          projectId: this.store.identity.projectId,
          jobId: job.id,
          filesScanned,
          filesAdded: 0,
          filesModified: 0,
          filesRenamed: 0,
          filesDeleted: 0,
          filesSkippedUnchanged: diff.unchanged.length,
          filesWithParseErrors: 0,
          symbolsWritten: 0,
          relationshipsWritten: 0,
          interruptedJobsRecovered,
          durationMs: Date.now() - startMs,
        }
      }

      const scannedByPath = new Map<string, ScannedSourceFile>()
      for (const file of scan.files) {
        scannedByPath.set(file.relativePath, file)
      }

      const affectedOldPaths = new Set<string>(diff.deletedPaths)
      for (const mod of diff.modified) affectedOldPaths.add(mod.relativePath)
      for (const ren of diff.renames) affectedOldPaths.add(ren.rename.oldRelativePath)
      const dependentPaths = new Set(writer.findDependentFilePaths(affectedOldPaths))
      // Include test files and unresolved-local importers when implementation files were added or renamed
      if (diff.added.length > 0 || diff.renames.length > 0) {
        for (const unresolvedPath of writer.findUnresolvedLocalImporterPaths()) {
          dependentPaths.add(unresolvedPath)
        }
        for (const file of scan.files) {
          if (/(?:test|spec)/i.test(file.relativePath)) {
            dependentPaths.add(file.relativePath)
          }
        }
      }

      const filesToParse: ScannedSourceFile[] = [...diff.added, ...diff.modified]
      const seenParsePaths = new Set(filesToParse.map(f => f.relativePath))
      for (const ren of diff.renames) {
        if (!seenParsePaths.has(ren.scanned.relativePath)) {
          filesToParse.push(ren.scanned)
          seenParsePaths.add(ren.scanned.relativePath)
        }
      }
      for (const depPath of dependentPaths) {
        if (seenParsePaths.has(depPath)) continue
        const scannedDep = scannedByPath.get(depPath)
        if (scannedDep) {
          filesToParse.push(scannedDep)
          seenParsePaths.add(depPath)
        }
      }

      const parsedResults = await this.workerPool.parseFiles(
        filesToParse.map(f => ({
          relativePath: f.relativePath,
          absolutePath: f.absolutePath,
          language: f.language,
        })),
        options?.signal,
      )

      const astByPath = new Map<string, ExtractedFileAst>()
      let filesWithParseErrors = 0
      for (const item of parsedResults) {
        if (item.ok && item.ast) {
          astByPath.set(item.relativePath, item.ast)
          if (item.ast.hasParseErrors) filesWithParseErrors += 1
        } else if (!item.ok) {
          filesWithParseErrors += 1
        }
      }

      // Build unified project symbol snapshot combining unchanged DB files and freshly parsed ASTs
      const knownFiles = new Set(scan.files.map(f => f.relativePath))
      const filesByPath = new Map<string, IndexedFileSymbols>()
      const renamedNewByOld = new Map<string, string>(
        diff.renames.map(r => [r.rename.oldRelativePath, r.rename.newRelativePath]),
      )
      const deletedSet = new Set(diff.deletedPaths)

      for (const stored of storedFiles) {
        if (deletedSet.has(stored.relativePath)) continue
        const mappedPath = renamedNewByOld.get(stored.relativePath) ?? stored.relativePath
        if (astByPath.has(mappedPath)) continue
        const syms = this.store.listSymbolsByFileId(stored.id)
        const symbolInputs: GraphSymbolInput[] = syms.map(s => ({
          symbolType: s.symbolType,
          name: s.name,
          qualifiedName: s.qualifiedName,
          signature: s.signature,
          startLine: s.startLine,
          endLine: s.endLine,
          startCol: s.startCol,
          endCol: s.endCol,
          isExported: s.isExported,
          contentHash: s.contentHash,
        }))
        filesByPath.set(mappedPath, {
          relativePath: mappedPath,
          language: (detectCodeLanguage(mappedPath) ?? 'typescript'),
          symbols: symbolInputs,
        })
      }

      for (const [relPath, ast] of astByPath) {
        filesByPath.set(relPath, {
          relativePath: relPath,
          language: ast.language,
          symbols: ast.symbols,
          exports: ast.exports,
        })
      }

      const snapshot: ProjectResolutionSnapshot = {
        knownFiles,
        filesByPath,
        tsconfig: loadTsconfigPaths(scan.canonicalRoot),
      }
      const globalMap = buildGlobalSymbolMap(filesByPath)

      const allRelationships: GraphRelationshipInput[] = []
      const replaceRelationshipsForPaths: string[] = []
      for (const [relPath, ast] of astByPath) {
        replaceRelationshipsForPaths.push(relPath)
        allRelationships.push(...resolveFileRelationships(ast, snapshot, globalMap))
      }

      // First commit deletions & in-place renames so surrogate IDs stay intact before file/symbol upserts
      const pathsToDelete = options?.forceFullReindex ? forceDeletedPaths : diff.deletedPaths
      if (pathsToDelete.length > 0 || diff.renames.length > 0) {
        const structuralRes = await writer.commitBatch({
          deletedPaths: pathsToDelete,
          renames: options?.forceFullReindex ? [] : diff.renames.map(r => r.rename),
        })
        filesRemoved += structuralRes.filesDeleted
      }

      // Re-upsert added/modified/renamed files in bounded transactional chunks
      const fileInputs: GraphFileInput[] = []
      const renamePathSet = new Set(diff.renames.map(r => r.scanned.relativePath))
      for (const f of [...diff.added, ...diff.modified, ...diff.renames.map(r => r.scanned)]) {
        const ast = astByPath.get(f.relativePath)
        if (!ast) continue
        fileInputs.push({
          relativePath: f.relativePath,
          language: f.language,
          contentHash: f.contentHash,
          sizeBytes: f.sizeBytes,
          lineCount: f.lineCount,
          mtimeMs: f.mtimeMs,
          symbols: ast.symbols,
        })
      }

      let symbolsWritten = 0
      for (let i = 0; i < fileInputs.length; i += COMMIT_CHUNK_SIZE) {
        if (options?.signal?.aborted) {
          throw new ForgeCodeGraphError('INDEXING_CANCELLED', 'Indexing cancelled during file commit')
        }
        const chunk = fileInputs.slice(i, i + COMMIT_CHUNK_SIZE)
        const res = await writer.commitBatch({ upsertedFiles: chunk })
        filesIndexed += res.filesUpserted
        symbolsWritten += res.symbolsUpserted
      }

      // Ensure dependent unchanged files whose edges were re-resolved exist cleanly and rewrite their outgoing edges
      let relationshipsWritten = 0
      if (replaceRelationshipsForPaths.length > 0) {
        const relRes = await writer.commitBatch({
          replaceRelationshipsForPaths,
          relationships: allRelationships,
        })
        relationshipsWritten = relRes.relationshipsWritten
      }

      // Avoid double-counting renamed files in filesIndexed metric if desired: track actual modified+added+renamed
      const nonRenameUpserts = diff.added.length + diff.modified.length
      void renamePathSet

      await this.store.finishIndexJob(job.id, {
        status: 'completed',
        filesScanned,
        filesIndexed: nonRenameUpserts + diff.renames.length,
        filesRemoved,
      })

      await this.store.recordIndexVersion({
        parserVersion: PARSER_ENGINE_VERSION,
        gitHead: this.store.readGitHead(),
      })

      return {
        projectId: this.store.identity.projectId,
        jobId: job.id,
        filesScanned,
        filesAdded: diff.added.length,
        filesModified: diff.modified.length,
        filesRenamed: diff.renames.length,
        filesDeleted: pathsToDelete.length,
        filesSkippedUnchanged: Math.max(0, diff.unchanged.length - dependentPaths.size),
        filesWithParseErrors,
        symbolsWritten,
        relationshipsWritten,
        interruptedJobsRecovered,
        durationMs: Date.now() - startMs,
      }
    } catch (error: unknown) {
      const isCancelled = error instanceof ForgeCodeGraphError && error.code === 'INDEXING_CANCELLED'
      await this.store
        .finishIndexJob(job.id, {
          status: isCancelled ? 'cancelled' : 'failed',
          filesScanned,
          filesIndexed,
          filesRemoved,
          errorMessage: error instanceof Error ? error.message : String(error),
        })
        .catch(() => {
          // Best-effort job state persistence on abort/error path.
        })
      throw error
    }
  }

  /** Helper to parse one ad-hoc file on host if needed by direct diagnostics. */
  async parseSingleFile(relativePath: string, absolutePath: string): Promise<ExtractedFileAst | null> {
    const lang = detectCodeLanguage(relativePath)
    if (!lang) return null
    const content = await readFile(absolutePath, 'utf8')
    return extractAstFromSource(this.inlineParser, {
      relativePath,
      language: lang,
      sourceCode: content,
    })
  }

  /** Start a debounced recursive workspace file watcher triggering incremental re-indexes. */
  startWatching(options?: WatchWorkspaceOptions): void {
    if (this.watcher) return
    const debounceMs = options?.debounceMs ?? 400
    try {
      this.watcher = watch(
        this.rootDir,
        { recursive: true, persistent: false },
        (_eventType, filename) => {
          if (typeof filename === 'string') {
            const norm = filename.replace(/\\/g, '/')
            if (
              norm.includes('.git/')
              || norm.startsWith('.git')
              || norm.includes('node_modules/')
              || norm.includes('.desktop-build/')
              || isSensitiveFilePath(norm)
            ) {
              return
            }
            if (!detectCodeLanguage(norm)) return
          }
          if (this.debounceTimer) clearTimeout(this.debounceTimer)
          this.debounceTimer = setTimeout(() => {
            this.debounceTimer = null
            void this.indexWorkspace()
              .then(summary => options?.onIndexed?.(summary))
              .catch((err: unknown) => {
                options?.onError?.(err instanceof Error ? err : new Error(String(err)))
              })
          }, debounceMs)
        },
      )
      void join(this.rootDir)
    } catch (error: unknown) {
      options?.onError?.(error instanceof Error ? error : new Error(String(error)))
    }
  }

  /** Stop file watching cleanly. */
  stopWatching(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.watcher) {
      this.watcher.close()
      this.watcher = null
    }
  }

  /** Dispose watcher, worker threads, and inline parsers. */
  async dispose(): Promise<void> {
    this.stopWatching()
    await this.workerPool.dispose()
    this.inlineParser.dispose()
  }
}

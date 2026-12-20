/**
 * Incremental workspace diffing and strict 1-to-1 unique-hash rename pairing.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import type { FileRecord, FileRenameInput } from '@deepseek-ai/dsh-forge-memory-store'
import type { ScannedSourceFile } from './file-walker.ts'

/** Minimum byte length required before pairing two unique matching hashes as a rename. */
export const MIN_RENAME_BYTES = 64

/** Delta computed between current workspace scan and previously persisted SQLite files. */
export interface IncrementalDiffResult {
  unchanged: ScannedSourceFile[]
  added: ScannedSourceFile[]
  modified: ScannedSourceFile[]
  deletedPaths: string[]
  renames: Array<{
    scanned: ScannedSourceFile
    rename: FileRenameInput
  }>
}

/**
 * Compute added, modified, deleted, unchanged, and strictly renamed files.
 * Identical content hashes shared across >= 2 deleted or >= 2 added files NEVER trigger false rename matching.
 */
export function computeIncrementalDiff(
  scannedFiles: readonly ScannedSourceFile[],
  storedFiles: readonly FileRecord[],
): IncrementalDiffResult {
  const storedByPath = new Map<string, FileRecord>()
  for (const stored of storedFiles) {
    storedByPath.set(stored.relativePath, stored)
  }

  const scannedByPath = new Map<string, ScannedSourceFile>()
  for (const file of scannedFiles) {
    scannedByPath.set(file.relativePath, file)
  }

  const unchanged: ScannedSourceFile[] = []
  const modified: ScannedSourceFile[] = []
  const addedCandidates: ScannedSourceFile[] = []
  const deletedCandidates: FileRecord[] = []

  for (const file of scannedFiles) {
    const existing = storedByPath.get(file.relativePath)
    if (!existing) {
      addedCandidates.push(file)
      continue
    }
    if (existing.contentHash === file.contentHash) {
      unchanged.push(file)
    } else {
      modified.push(file)
    }
  }

  for (const stored of storedFiles) {
    if (!scannedByPath.has(stored.relativePath)) {
      deletedCandidates.push(stored)
    }
  }

  const deletedByHash = new Map<string, FileRecord[]>()
  for (const del of deletedCandidates) {
    const list = deletedByHash.get(del.contentHash)
    if (list) list.push(del)
    else deletedByHash.set(del.contentHash, [del])
  }

  const addedByHash = new Map<string, ScannedSourceFile[]>()
  for (const add of addedCandidates) {
    const list = addedByHash.get(add.contentHash)
    if (list) list.push(add)
    else addedByHash.set(add.contentHash, [add])
  }

  const matchedDeleted = new Set<string>()
  const matchedAdded = new Set<string>()
  const renames: IncrementalDiffResult['renames'] = []

  for (const [hash, adds] of addedByHash) {
    if (adds.length !== 1) continue
    const dels = deletedByHash.get(hash)
    if (!dels || dels.length !== 1) continue
    const scanned = adds[0]
    const previous = dels[0]
    if (!scanned || !previous) continue
    if (scanned.sizeBytes < MIN_RENAME_BYTES) continue
    if (scanned.language !== previous.language) continue

    matchedAdded.add(scanned.relativePath)
    matchedDeleted.add(previous.relativePath)
    renames.push({
      scanned,
      rename: {
        oldRelativePath: previous.relativePath,
        newRelativePath: scanned.relativePath,
        contentHash: scanned.contentHash,
        sizeBytes: scanned.sizeBytes,
        lineCount: scanned.lineCount,
        mtimeMs: scanned.mtimeMs,
      },
    })
  }

  const added = addedCandidates.filter(file => !matchedAdded.has(file.relativePath))
  const deletedPaths = deletedCandidates
    .filter(file => !matchedDeleted.has(file.relativePath))
    .map(file => file.relativePath)

  return {
    unchanged,
    added,
    modified,
    deletedPaths,
    renames,
  }
}

/**
 * Bounded, symlink-safe project workspace scanner for FORGE Code Graph.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'
import { IgnoreMatcher } from './ignore-rules.ts'
import { isSensitiveFilePath } from './secrets.ts'

/** Supported programming languages in Phase 4. */
export type SupportedCodeLanguage = 'typescript' | 'tsx' | 'javascript' | 'python'

/** One validated source file candidate returned by the scanner. */
export interface ScannedSourceFile {
  relativePath: string
  absolutePath: string
  language: SupportedCodeLanguage
  contentHash: string
  sizeBytes: number
  lineCount: number
  mtimeMs: number
}

/** Diagnostic counts collected during a workspace scan. */
export interface ScanWorkspaceResult {
  canonicalRoot: string
  files: ScannedSourceFile[]
  skippedBinary: number
  skippedOversized: number
  skippedSensitive: number
  skippedSymlinkEscape: number
  skippedUnsupported: number
}

export interface ScanWorkspaceOptions {
  /** Maximum file size in bytes to read and index (default 1 MiB). */
  maxFileSizeBytes?: number
  /** Extra directory names to exclude in addition to `.gitignore` and defaults. */
  extraIgnoredDirs?: readonly string[]
}

const DEFAULT_MAX_FILE_BYTES = 1024 * 1024

/** Map a file extension to its Tree-sitter parser language, or null when unsupported. */
export function detectCodeLanguage(filePath: string): SupportedCodeLanguage | null {
  const ext = extname(filePath).toLowerCase()
  switch (ext) {
    case '.ts':
    case '.mts':
    case '.cts':
      return 'typescript'
    case '.tsx':
      return 'tsx'
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
      return 'javascript'
    case '.py':
    case '.pyw':
      return 'python'
    default:
      return null
  }
}

function isWithinRoot(canonicalRoot: string, candidateRealPath: string): boolean {
  const normRoot = canonicalRoot.replace(/\\/g, '/')
  const normTarget = candidateRealPath.replace(/\\/g, '/')
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget
  if (cmpTarget === cmpRoot) return true
  const prefix = cmpRoot.endsWith('/') ? cmpRoot : `${cmpRoot}/`
  return cmpTarget.startsWith(prefix)
}

function isProbablyBinary(buf: Buffer): boolean {
  const inspectLen = Math.min(buf.length, 8192)
  for (let i = 0; i < inspectLen; i += 1) {
    if (buf[i] === 0) return true
  }
  return false
}

function countLines(buf: Buffer): number {
  if (buf.length === 0) return 0
  let lines = 1
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 10) lines += 1
  }
  return lines
}

/**
 * Traverse `rootDir`, applying `.gitignore`, symlink escape containment, binary checks,
 * size limits, and sensitive credential file exclusions.
 */
export function scanWorkspaceFiles(rootDir: string, options?: ScanWorkspaceOptions): ScanWorkspaceResult {
  const maxBytes = options?.maxFileSizeBytes ?? DEFAULT_MAX_FILE_BYTES
  const canonicalRoot = realpathSync.native(resolve(rootDir))
  const ignore = new IgnoreMatcher(canonicalRoot, options?.extraIgnoredDirs)
  const files: ScannedSourceFile[] = []
  const visitedDirs = new Set<string>()

  let skippedBinary = 0
  let skippedOversized = 0
  let skippedSensitive = 0
  let skippedSymlinkEscape = 0
  let skippedUnsupported = 0

  const walk = (absDir: string, relDir: string): void => {
    let realDir: string
    try {
      realDir = realpathSync.native(absDir)
    } catch {
      // Dangling directory symlink is unsafe to traverse.
      return
    }
    if (!isWithinRoot(canonicalRoot, realDir)) {
      skippedSymlinkEscape += 1
      return
    }
    const visitKey = process.platform === 'win32' ? realDir.toLowerCase() : realDir
    if (visitedDirs.has(visitKey)) return
    visitedDirs.add(visitKey)

    ignore.loadDirectoryIgnore(realDir, relDir)

    const entries = readdirSync(realDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const entryRel = relDir ? `${relDir}/${entry.name}` : entry.name
      const entryAbs = join(realDir, entry.name)

      let lstat: ReturnType<typeof lstatSync>
      try {
        lstat = lstatSync(entryAbs)
      } catch {
        // Vanished file during walk is ignored safely.
        continue
      }

      let isDir = lstat.isDirectory()
      let effectiveAbs = entryAbs
      let effectiveSize = lstat.size
      let symlinkTargetRel: string | null = null
      if (lstat.isSymbolicLink()) {
        let resolvedLink: string
        let targetStat: ReturnType<typeof lstatSync>
        try {
          resolvedLink = realpathSync.native(entryAbs)
          if (!isWithinRoot(canonicalRoot, resolvedLink)) {
            skippedSymlinkEscape += 1
            continue
          }
          targetStat = lstatSync(resolvedLink)
        } catch {
          // Broken or vanished symlink cannot resolve safely inside repository; skip it.
          skippedSymlinkEscape += 1
          continue
        }
        isDir = targetStat.isDirectory()
        effectiveAbs = resolvedLink
        effectiveSize = targetStat.size
        symlinkTargetRel = relative(canonicalRoot, resolvedLink).replace(/\\/g, '/')
      }

      if (ignore.isIgnored(entryRel, entry.name, isDir)) {
        continue
      }
      if (symlinkTargetRel !== null && symlinkTargetRel !== '') {
        const targetSegments = symlinkTargetRel.split('/')
        let targetAcc = ''
        for (let i = 0; i < targetSegments.length - 1; i += 1) {
          const seg = targetSegments[i]
          if (!seg) continue
          targetAcc = targetAcc ? `${targetAcc}/${seg}` : seg
          ignore.loadDirectoryIgnore(join(canonicalRoot, targetAcc), targetAcc)
        }
        if (ignore.isIgnored(symlinkTargetRel, basename(symlinkTargetRel), isDir)) {
          continue
        }
      }

      if (isDir) {
        walk(effectiveAbs, entryRel)
        continue
      }

      if (isSensitiveFilePath(entryRel) || (symlinkTargetRel !== null && isSensitiveFilePath(symlinkTargetRel))) {
        skippedSensitive += 1
        continue
      }

      const language = detectCodeLanguage(entryRel)
      if (!language) {
        skippedUnsupported += 1
        continue
      }

      if (effectiveSize > maxBytes) {
        skippedOversized += 1
        continue
      }

      let buf: Buffer
      try {
        buf = readFileSync(effectiveAbs)
      } catch {
        // Transient unreadable file during scan is skipped rather than aborting the repo.
        continue
      }

      if (buf.length > maxBytes) {
        skippedOversized += 1
        continue
      }
      if (isProbablyBinary(buf)) {
        skippedBinary += 1
        continue
      }

      const contentHash = createHash('sha256').update(buf).digest('hex')
      files.push({
        relativePath: entryRel,
        absolutePath: effectiveAbs,
        language,
        contentHash,
        sizeBytes: buf.length,
        lineCount: countLines(buf),
        mtimeMs: Math.trunc(lstat.mtimeMs),
      })
    }
  }

  walk(canonicalRoot, '')

  return {
    canonicalRoot: canonicalRoot.replace(/\\/g, '/'),
    files,
    skippedBinary,
    skippedOversized,
    skippedSensitive,
    skippedSymlinkEscape,
    skippedUnsupported,
  }
}

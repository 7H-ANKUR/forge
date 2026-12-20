/**
 * Deterministic TS/JS and Python module path resolver + external package classifier.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { existsSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join, posix } from 'node:path'
import type { SupportedCodeLanguage } from '../scanner/index.ts'

export type ResolvedModuleTarget =
  | { kind: 'file'; relativePath: string }
  | { kind: 'external_module'; moduleName: string; ecosystem: string }

export interface TsconfigPathMapping {
  readonly prefix: string
  readonly suffix: string
  readonly targets: readonly string[]
}

export interface TsconfigPathsConfig {
  readonly baseUrl: string
  readonly mappings: readonly TsconfigPathMapping[]
}

const TS_JS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const NODE_BUILTIN_SET = new Set(builtinModules.map(m => m.replace(/^node:/, '')))
const PYTHON_STDLIB_SET = new Set([
  'abc',
  'argparse',
  'asyncio',
  'collections',
  'contextlib',
  'copy',
  'csv',
  'dataclasses',
  'datetime',
  'enum',
  'functools',
  'hashlib',
  'http',
  'importlib',
  'inspect',
  'io',
  'itertools',
  'json',
  'logging',
  'math',
  'os',
  'pathlib',
  'pickle',
  're',
  'shutil',
  'sqlite3',
  'subprocess',
  'sys',
  'tempfile',
  'threading',
  'time',
  'typing',
  'unittest',
  'urllib',
  'uuid',
])

function stripJsonComments(raw: string): string {
  return raw
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/,\s*([}\]])/g, '$1')
}

/** Load optional `tsconfig.json` path mappings safely without executing arbitrary code. */
export function loadTsconfigPaths(projectRoot: string): TsconfigPathsConfig {
  const tsconfigPath = join(projectRoot, 'tsconfig.json')
  if (!existsSync(tsconfigPath)) {
    return { baseUrl: '', mappings: [] }
  }
  try {
    const parsed = JSON.parse(stripJsonComments(readFileSync(tsconfigPath, 'utf8'))) as {
      compilerOptions?: {
        baseUrl?: string
        paths?: Record<string, string[]>
      }
    }
    const baseUrl = (parsed.compilerOptions?.baseUrl ?? '')
      .replace(/\\/g, '/')
      .replace(/^\.\//, '')
      .replace(/\/+$/, '')
    const mappings: TsconfigPathMapping[] = []
    const rawPaths = parsed.compilerOptions?.paths ?? {}
    for (const [pattern, targets] of Object.entries(rawPaths)) {
      if (!Array.isArray(targets)) continue
      const starIdx = pattern.indexOf('*')
      if (starIdx === -1) {
        mappings.push({ prefix: pattern, suffix: '', targets })
      } else {
        mappings.push({
          prefix: pattern.slice(0, starIdx),
          suffix: pattern.slice(starIdx + 1),
          targets,
        })
      }
    }
    return { baseUrl, mappings }
  } catch {
    // Malformed or complex tsconfig.json falls back cleanly to standard relative resolution.
    return { baseUrl: '', mappings: [] }
  }
}

function normalizePosixClean(p: string): string {
  return posix.normalize(p).replace(/^\/+/, '')
}

function resolveCandidateFile(candidate: string, knownFiles: ReadonlySet<string>): string | null {
  const clean = normalizePosixClean(candidate)
  if (!clean || clean.startsWith('..')) return null
  if (knownFiles.has(clean)) return clean

  // Handle TS ESM `./foo.js` -> `./foo.ts` / `./foo.tsx` convention
  const jsExtMatch = /^(.*)\.(m?js|cjs)$/u.exec(clean)
  if (jsExtMatch) {
    const stem = jsExtMatch[1]
    for (const ext of ['.ts', '.tsx', '.mts', '.cts']) {
      if (knownFiles.has(`${stem}${ext}`)) return `${stem}${ext}`
    }
  }

  for (const ext of TS_JS_EXTENSIONS) {
    if (knownFiles.has(`${clean}${ext}`)) return `${clean}${ext}`
  }

  for (const ext of TS_JS_EXTENSIONS) {
    const indexPath = `${clean}/index${ext}`
    if (knownFiles.has(indexPath)) return indexPath
  }

  return null
}

function extractNpmPackageName(specifier: string): string {
  if (specifier.startsWith('node:')) return specifier
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/')
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier
  }
  return specifier.split('/')[0] ?? specifier
}

/** Resolve TS/TSX/JS import specifiers to workspace file or external package node. */
export function resolveTsJsImport(
  fromRelativePath: string,
  specifier: string,
  knownFiles: ReadonlySet<string>,
  tsconfig?: TsconfigPathsConfig,
): ResolvedModuleTarget {
  const dir = posix.dirname(fromRelativePath)
  const relDir = dir === '.' ? '' : dir

  if (specifier.startsWith('./') || specifier.startsWith('../') || specifier === '.' || specifier === '..') {
    const joined = relDir ? `${relDir}/${specifier}` : specifier
    const resolved = resolveCandidateFile(joined, knownFiles)
    if (resolved) {
      return { kind: 'file', relativePath: resolved }
    }
    return {
      kind: 'external_module',
      moduleName: specifier,
      ecosystem: 'unresolved-local',
    }
  }

  if (tsconfig && tsconfig.mappings.length > 0) {
    for (const mapping of tsconfig.mappings) {
      if (!specifier.startsWith(mapping.prefix) || !specifier.endsWith(mapping.suffix)) continue
      const wildcard = specifier.slice(mapping.prefix.length, specifier.length - mapping.suffix.length)
      for (const rawTarget of mapping.targets) {
        const replaced = rawTarget.replace('*', wildcard)
        const withBase = tsconfig.baseUrl ? `${tsconfig.baseUrl}/${replaced}` : replaced
        const resolved = resolveCandidateFile(withBase, knownFiles)
        if (resolved) {
          return { kind: 'file', relativePath: resolved }
        }
      }
    }
  }

  if (tsconfig?.baseUrl) {
    const baseResolved = resolveCandidateFile(`${tsconfig.baseUrl}/${specifier}`, knownFiles)
    if (baseResolved) {
      return { kind: 'file', relativePath: baseResolved }
    }
  }

  const pkgName = extractNpmPackageName(specifier)
  const barePkg = pkgName.replace(/^node:/, '')
  const ecosystem = specifier.startsWith('node:') || NODE_BUILTIN_SET.has(barePkg) ? 'node' : 'npm'
  return {
    kind: 'external_module',
    moduleName: pkgName,
    ecosystem,
  }
}

function resolvePythonCandidatePath(modSlashPath: string, knownFiles: ReadonlySet<string>): string | null {
  const clean = normalizePosixClean(modSlashPath)
  if (!clean || clean.startsWith('..')) return null
  if (knownFiles.has(`${clean}.py`)) return `${clean}.py`
  if (knownFiles.has(`${clean}/__init__.py`)) return `${clean}/__init__.py`
  if (knownFiles.has(`src/${clean}.py`)) return `src/${clean}.py`
  if (knownFiles.has(`src/${clean}/__init__.py`)) return `src/${clean}/__init__.py`
  return null
}

/** Resolve Python `import` / `from ... import` specifiers to workspace file or PyPI/stdlib node. */
export function resolvePythonImport(
  fromRelativePath: string,
  specifier: string,
  knownFiles: ReadonlySet<string>,
): ResolvedModuleTarget {
  const trimmed = specifier.trim()
  let leadingDots = 0
  while (leadingDots < trimmed.length && trimmed[leadingDots] === '.') {
    leadingDots += 1
  }

  if (leadingDots > 0) {
    let baseDir = posix.dirname(fromRelativePath)
    if (baseDir === '.') baseDir = ''
    for (let up = 1; up < leadingDots; up += 1) {
      if (!baseDir) {
        baseDir = '..'
        break
      }
      baseDir = posix.dirname(baseDir)
      if (baseDir === '.') baseDir = ''
    }
    const remainder = trimmed.slice(leadingDots).replace(/\./g, '/')
    if (baseDir !== '..') {
      const candidate = remainder ? (baseDir ? `${baseDir}/${remainder}` : remainder) : baseDir
      const resolved = candidate ? resolvePythonCandidatePath(candidate, knownFiles) : null
      if (resolved) {
        return { kind: 'file', relativePath: resolved }
      }
    }
    return {
      kind: 'external_module',
      moduleName: trimmed,
      ecosystem: 'unresolved-local',
    }
  }

  const slashMod = trimmed.replace(/\./g, '/')
  const resolved = resolvePythonCandidatePath(slashMod, knownFiles)
  if (resolved) {
    return { kind: 'file', relativePath: resolved }
  }

  const topPkg = trimmed.split('.')[0] ?? trimmed
  return {
    kind: 'external_module',
    moduleName: topPkg,
    ecosystem: PYTHON_STDLIB_SET.has(topPkg) ? 'python-stdlib' : 'pypi',
  }
}

/** Unified import specifier resolver across supported FORGE Code Graph languages. */
export function resolveModuleSpecifier(
  language: SupportedCodeLanguage,
  fromRelativePath: string,
  specifier: string,
  knownFiles: ReadonlySet<string>,
  tsconfig?: TsconfigPathsConfig,
): ResolvedModuleTarget {
  if (language === 'python') {
    return resolvePythonImport(fromRelativePath, specifier, knownFiles)
  }
  return resolveTsJsImport(fromRelativePath, specifier, knownFiles, tsconfig)
}

/**
 * Hierarchical `.gitignore`, `.git/info/exclude`, and default directory ignore matcher.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const DEFAULT_IGNORED_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  '.pnpm-store',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  'target',
  '.desktop-build',
  '.forge',
  '.DS_Store',
])

interface IgnoreRule {
  readonly baseDir: string
  readonly negated: boolean
  readonly dirOnly: boolean
  readonly regex: RegExp
}

function escapeRegexChar(ch: string): string {
  return /[\\^$.*+?()[\]{}|]/u.test(ch) ? `\\${ch}` : ch
}

function compileGitignorePattern(rawPattern: string, baseDir: string): IgnoreRule | null {
  let pattern = rawPattern.trim()
  if (!pattern || pattern.startsWith('#')) return null

  let negated = false
  if (pattern.startsWith('!')) {
    negated = true
    pattern = pattern.slice(1)
  } else if (pattern.startsWith('\\#') || pattern.startsWith('\\!')) {
    pattern = pattern.slice(1)
  }

  let dirOnly = false
  if (pattern.endsWith('/')) {
    dirOnly = true
    pattern = pattern.slice(0, -1)
  }
  if (!pattern) return null

  const anchored = pattern.startsWith('/') || pattern.includes('/')
  if (pattern.startsWith('/')) {
    pattern = pattern.slice(1)
  }

  let expr = anchored ? '^' : '(?:^|.*/)'
  let i = 0
  while (i < pattern.length) {
    if (pattern[i] === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        expr += '(?:.*/)?'
        i += 3
        continue
      }
      expr += '.*'
      i += 2
      continue
    }
    if (pattern[i] === '*') {
      expr += '[^/]*'
      i += 1
      continue
    }
    if (pattern[i] === '?') {
      expr += '[^/]'
      i += 1
      continue
    }
    const ch = pattern[i] ?? ''
    expr += escapeRegexChar(ch)
    i += 1
  }
  expr += dirOnly ? '(?:$|/)' : '$'

  return {
    baseDir,
    negated,
    dirOnly,
    regex: new RegExp(expr, 'u'),
  }
}

/** Parse one `.gitignore`-formatted file relative to `baseDir` (normalized posix path, `''` for root). */
export function parseIgnoreFile(content: string, baseDir: string): IgnoreRule[] {
  const rules: IgnoreRule[] = []
  for (const line of content.split(/\r?\n/u)) {
    const compiled = compileGitignorePattern(line, baseDir)
    if (compiled) rules.push(compiled)
  }
  return rules
}

interface AncestorIgnoreScope {
  readonly prefix: string
  readonly rules: readonly IgnoreRule[]
}

function findEnclosingGitRoot(startDir: string): string | null {
  let current = resolve(startDir)
  while (true) {
    if (existsSync(join(current, '.git'))) {
      return current
    }
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

function safeReadIgnoreFile(filePath: string, baseDir: string): IgnoreRule[] {
  if (!existsSync(filePath)) return []
  try {
    return parseIgnoreFile(readFileSync(filePath, 'utf8'), baseDir)
  } catch {
    // Unreadable ignore files leave remaining rules intact without failing the scan.
    return []
  }
}

/** Stateful scoped ignore evaluator supporting ancestor and nested `.gitignore` files during traversal. */
export class IgnoreMatcher {
  private readonly extraIgnoredDirs: ReadonlySet<string>
  private readonly rulesByDir = new Map<string, readonly IgnoreRule[]>()
  private readonly ancestorScopes: readonly AncestorIgnoreScope[]
  private readonly excludeScope: AncestorIgnoreScope | null

  constructor(rootDir: string, extraIgnoredDirs?: readonly string[]) {
    this.extraIgnoredDirs = new Set(extraIgnoredDirs ?? [])
    const resolvedRoot = resolve(rootDir)
    const gitRoot = findEnclosingGitRoot(resolvedRoot)

    if (gitRoot) {
      const rootPrefix = relative(gitRoot, resolvedRoot).replace(/\\/g, '/')
      const gitExclude = join(gitRoot, '.git', 'info', 'exclude')
      const excludeRules = safeReadIgnoreFile(gitExclude, '')
      this.excludeScope = excludeRules.length > 0 ? { prefix: rootPrefix, rules: excludeRules } : null

      const chain: string[] = []
      const resolvedGitRoot = resolve(gitRoot)
      if (resolvedRoot !== resolvedGitRoot) {
        let cursor = dirname(resolvedRoot)
        while (cursor !== resolvedRoot) {
          chain.push(cursor)
          if (cursor === resolvedGitRoot) break
          const parent = dirname(cursor)
          if (parent === cursor) break
          cursor = parent
        }
        chain.reverse()
      }

      const scopes: AncestorIgnoreScope[] = []
      for (const ancestorDir of chain) {
        const rules = safeReadIgnoreFile(join(ancestorDir, '.gitignore'), '')
        if (rules.length === 0) continue
        const prefix = relative(ancestorDir, resolvedRoot).replace(/\\/g, '/')
        scopes.push({ prefix, rules })
      }
      this.ancestorScopes = scopes
    } else {
      const gitExclude = join(resolvedRoot, '.git', 'info', 'exclude')
      const excludeRules = safeReadIgnoreFile(gitExclude, '')
      this.excludeScope = excludeRules.length > 0 ? { prefix: '', rules: excludeRules } : null
      this.ancestorScopes = []
    }
  }

  /** Load `.gitignore` inside `relDir` (use `''` for root) if present. */
  loadDirectoryIgnore(absDir: string, relDir: string): void {
    if (this.rulesByDir.has(relDir)) return
    this.rulesByDir.set(relDir, safeReadIgnoreFile(join(absDir, '.gitignore'), relDir))
  }

  /** Check whether a basename or repository-relative path should be skipped. */
  isIgnored(relativePath: string, name: string, isDir: boolean): boolean {
    if (isDir && (DEFAULT_IGNORED_DIRS.has(name) || this.extraIgnoredDirs.has(name))) {
      return true
    }

    let ignored = false
    if (this.excludeScope) {
      const relToGitRoot = this.excludeScope.prefix ? `${this.excludeScope.prefix}/${relativePath}` : relativePath
      for (const rule of this.excludeScope.rules) {
        if (this.matchesRule(rule, relToGitRoot, isDir)) {
          ignored = !rule.negated
        }
      }
    }

    for (const scope of this.ancestorScopes) {
      const relToAncestor = scope.prefix ? `${scope.prefix}/${relativePath}` : relativePath
      for (const rule of scope.rules) {
        if (this.matchesRule(rule, relToAncestor, isDir)) {
          ignored = !rule.negated
        }
      }
    }

    const segments = relativePath.split('/')
    const candidateDirs: string[] = ['']
    let acc = ''
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i]
      if (!seg) continue
      acc = acc ? `${acc}/${seg}` : seg
      candidateDirs.push(acc)
    }

    for (const dir of candidateDirs) {
      const rules = this.rulesByDir.get(dir)
      if (!rules) continue
      const subPath = dir ? relativePath.slice(dir.length + 1) : relativePath
      for (const rule of rules) {
        if (this.matchesRule(rule, subPath, isDir)) {
          ignored = !rule.negated
        }
      }
    }

    return ignored
  }

  private matchesRule(rule: IgnoreRule, relToRuleBase: string, isDir: boolean): boolean {
    if (rule.dirOnly && !isDir && !relToRuleBase.includes('/')) {
      return false
    }
    return rule.regex.test(relToRuleBase)
  }
}

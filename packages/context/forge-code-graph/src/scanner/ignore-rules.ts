/**
 * Hierarchical `.gitignore`, `.git/info/exclude`, and default directory ignore matcher.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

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

/** Stateful scoped ignore evaluator supporting nested `.gitignore` files during traversal. */
export class IgnoreMatcher {
  private readonly extraIgnoredDirs: ReadonlySet<string>
  private readonly rulesByDir = new Map<string, readonly IgnoreRule[]>()
  private readonly excludeRules: readonly IgnoreRule[]

  constructor(rootDir: string, extraIgnoredDirs?: readonly string[]) {
    this.extraIgnoredDirs = new Set(extraIgnoredDirs ?? [])
    const gitExclude = join(rootDir, '.git', 'info', 'exclude')
    if (existsSync(gitExclude)) {
      try {
        this.excludeRules = parseIgnoreFile(readFileSync(gitExclude, 'utf8'), '')
      } catch {
        // Unreadable .git/info/exclude leaves default rules active without failing the scan.
        this.excludeRules = []
      }
    } else {
      this.excludeRules = []
    }
  }

  /** Load `.gitignore` inside `relDir` (use `''` for root) if present. */
  loadDirectoryIgnore(absDir: string, relDir: string): void {
    if (this.rulesByDir.has(relDir)) return
    const gitignorePath = join(absDir, '.gitignore')
    if (!existsSync(gitignorePath)) {
      this.rulesByDir.set(relDir, [])
      return
    }
    try {
      this.rulesByDir.set(relDir, parseIgnoreFile(readFileSync(gitignorePath, 'utf8'), relDir))
    } catch {
      // Unreadable nested .gitignore leaves parent ignore rules intact.
      this.rulesByDir.set(relDir, [])
    }
  }

  /** Check whether a basename or repository-relative path should be skipped. */
  isIgnored(relativePath: string, name: string, isDir: boolean): boolean {
    if (isDir && (DEFAULT_IGNORED_DIRS.has(name) || this.extraIgnoredDirs.has(name))) {
      return true
    }

    let ignored = false
    for (const rule of this.excludeRules) {
      if (this.matchesRule(rule, relativePath, isDir)) {
        ignored = !rule.negated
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

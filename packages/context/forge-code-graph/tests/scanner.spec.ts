import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  MIN_RENAME_BYTES,
  computeIncrementalDiff,
  containsSecretLiteral,
  isSensitiveFilePath,
  redactSourceSecrets,
  scanWorkspaceFiles,
} from '../src/scanner/index.ts'
import type { FileRecord } from '@deepseek-ai/dsh-forge-memory-store'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('forge-code-graph scanner & secret protection', () => {
  it('excludes .gitignore, nested .gitignore, binary, oversized, and sensitive credential files', () => {
    const repo = makeTempDir('forge-scan-')
    mkdirSync(join(repo, 'src', 'sub'), { recursive: true })
    mkdirSync(join(repo, 'ignored-dir'), { recursive: true })

    writeFileSync(join(repo, '.gitignore'), 'ignored-dir/\n*.generated.ts\n')
    writeFileSync(join(repo, 'src', 'sub', '.gitignore'), 'secret-notes.ts\n')

    writeFileSync(join(repo, 'src', 'app.ts'), 'export function main(): number { return 1 }\n')
    writeFileSync(join(repo, 'src', 'sub', 'helper.py'), 'def help_me():\n    return 42\n')
    writeFileSync(join(repo, 'src', 'sub', 'secret-notes.ts'), 'export const note = 1\n')
    writeFileSync(join(repo, 'src', 'types.generated.ts'), 'export type X = string\n')
    writeFileSync(join(repo, 'ignored-dir', 'skip.ts'), 'export const skip = true\n')

    // Sensitive files
    writeFileSync(join(repo, '.env'), 'OPENAI_API_KEY=sk-1234567890abcdef\n')
    writeFileSync(join(repo, '.env.production'), 'DB_PASS=supersecret\n')
    writeFileSync(join(repo, 'src', 'private.pem'), '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n')
    writeFileSync(join(repo, 'credentials.json'), '{"token":"secret"}\n')

    // Binary file with NUL byte disguised with .ts extension
    writeFileSync(join(repo, 'src', 'binary.ts'), Buffer.from([0x65, 0x78, 0x00, 0x70]))
    // Oversized file (over custom threshold)
    writeFileSync(join(repo, 'src', 'huge.ts'), 'export const a = 1;\n'.repeat(200))

    const result = scanWorkspaceFiles(repo, { maxFileSizeBytes: 512 })
    const relPaths = result.files.map(f => f.relativePath)

    expect(relPaths).toEqual(['src/app.ts', 'src/sub/helper.py'])
    expect(result.skippedBinary).toBe(1)
    expect(result.skippedOversized).toBe(1)
    expect(result.skippedSensitive).toBe(4)
  })

  it('rejects symlinks escaping the repository root', (testCtx) => {
    const base = makeTempDir('forge-sym-')
    const repo = join(base, 'repo')
    const outside = join(base, 'outside')
    mkdirSync(join(repo, 'src'), { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(repo, 'src', 'ok.ts'), 'export const ok = true\n')
    writeFileSync(join(outside, 'leak.ts'), 'export const leak = true\n')

    try {
      symlinkSync(join(outside, 'leak.ts'), join(repo, 'src', 'escape-link.ts'), 'file')
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException | null)?.code === 'EPERM') {
        testCtx.skip('Windows file symlinks require Developer Mode or elevated privilege (EPERM)')
        return
      }
      throw error
    }

    const result = scanWorkspaceFiles(repo)
    expect(result.files.map(f => f.relativePath)).toEqual(['src/ok.ts'])
    expect(result.skippedSymlinkEscape).toBe(1)
  })

  it('rejects in-repo symlinks targeting sensitive, gitignored, or oversized files', (testCtx) => {
    const repo = makeTempDir('forge-sym-sensitive-')
    mkdirSync(join(repo, 'src'), { recursive: true })
    mkdirSync(join(repo, 'zzz'), { recursive: true })
    writeFileSync(join(repo, '.gitignore'), 'ignored-target.ts\n')
    writeFileSync(join(repo, 'zzz', '.gitignore'), 'nested-ignored.ts\n')
    writeFileSync(join(repo, 'src', 'ok.ts'), 'export const ok = true\n')
    writeFileSync(join(repo, '.env'), 'OPENAI_API_KEY=sk-1234567890abcdef\n')
    writeFileSync(join(repo, 'src', 'ignored-target.ts'), 'export const hidden = true\n')
    writeFileSync(join(repo, 'zzz', 'nested-ignored.ts'), 'export const nestedHidden = true\n')
    writeFileSync(join(repo, 'src', 'big.ts'), 'export const a = 1;\n'.repeat(100))

    try {
      symlinkSync(join(repo, '.env'), join(repo, 'src', 'env-alias.ts'), 'file')
      symlinkSync(join(repo, 'src', 'ignored-target.ts'), join(repo, 'src', 'ignored-alias.ts'), 'file')
      symlinkSync(join(repo, 'zzz', 'nested-ignored.ts'), join(repo, 'src', 'nested-ignored-alias.ts'), 'file')
      symlinkSync(join(repo, 'src', 'big.ts'), join(repo, 'src', 'big-alias.ts'), 'file')
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException | null)?.code === 'EPERM') {
        testCtx.skip('Windows file symlinks require Developer Mode or elevated privilege (EPERM)')
        return
      }
      throw error
    }

    const result = scanWorkspaceFiles(repo, { maxFileSizeBytes: 256 })
    expect(result.files.map(f => f.relativePath)).toEqual(['src/ok.ts'])
    expect(result.skippedSensitive).toBe(2)
    expect(result.skippedOversized).toBe(2)
  })

  it('scrubs in-source API keys, tokens, DB credentials, and PEM blocks while preserving normal signatures', () => {
    expect(isSensitiveFilePath('.env.local')).toBe(true)
    expect(isSensitiveFilePath('keys/prod.key')).toBe(true)
    expect(isSensitiveFilePath('src/auth.ts')).toBe(false)

    const dirtySource = [
      'const API_KEY = "sk-proj-1234567890abcdef123456";',
      'const GOOGLE_KEY = "AIzaSyD1234567890123456789012345";',
      'const GH = "ghp_1234567890abcdef1234567890abcd";',
      'const DB_URL = "postgres://admin:mySecretPass@db.internal:5432/prod";',
      'const SECRET_TOKEN = "very_secret_value_here";',
      'export function verifyToken(token: string): boolean {',
    ].join('\n')

    expect(containsSecretLiteral(dirtySource)).toBe(true)
    const clean = redactSourceSecrets(dirtySource)
    expect(clean).not.toContain('sk-proj-')
    expect(clean).not.toContain('AIzaSyD')
    expect(clean).not.toContain('ghp_1234')
    expect(clean).not.toContain('mySecretPass')
    expect(clean).not.toContain('very_secret_value_here')
    expect(clean).toContain('[REDACTED_SECRET]')
    expect(clean).toContain('[REDACTED_CREDENTIALS]@')
    expect(clean).toContain('export function verifyToken(token: string): boolean {')
  })

  it('pairs unique >=64B hash moves as renames and refuses false renames when identical hashes collide', () => {
    const uniqueBody = 'export function uniqueAuthHelper(input: string): string { return input.trim().toLowerCase() }\n'
    expect(Buffer.byteLength(uniqueBody)).toBeGreaterThanOrEqual(MIN_RENAME_BYTES)

    const stored: FileRecord[] = [
      {
        id: 'file:1',
        projectId: 'p1',
        relativePath: 'src/old-unique.ts',
        language: 'typescript',
        contentHash: 'hash-unique',
        sizeBytes: Buffer.byteLength(uniqueBody),
        lineCount: 1,
        mtimeMs: 1000,
        indexedAt: 1000,
      },
      // Two tiny / identical stub files sharing the same hash
      {
        id: 'file:2',
        projectId: 'p1',
        relativePath: 'src/a/index.ts',
        language: 'typescript',
        contentHash: 'hash-dup',
        sizeBytes: 120,
        lineCount: 2,
        mtimeMs: 1000,
        indexedAt: 1000,
      },
      {
        id: 'file:3',
        projectId: 'p1',
        relativePath: 'src/b/index.ts',
        language: 'typescript',
        contentHash: 'hash-dup',
        sizeBytes: 120,
        lineCount: 2,
        mtimeMs: 1000,
        indexedAt: 1000,
      },
    ]

    const diff = computeIncrementalDiff(
      [
        {
          relativePath: 'src/new-unique.ts',
          absolutePath: '/tmp/new-unique.ts',
          language: 'typescript',
          contentHash: 'hash-unique',
          sizeBytes: Buffer.byteLength(uniqueBody),
          lineCount: 1,
          mtimeMs: 2000,
        },
        {
          relativePath: 'src/c/index.ts',
          absolutePath: '/tmp/c/index.ts',
          language: 'typescript',
          contentHash: 'hash-dup',
          sizeBytes: 120,
          lineCount: 2,
          mtimeMs: 2000,
        },
        {
          relativePath: 'src/d/index.ts',
          absolutePath: '/tmp/d/index.ts',
          language: 'typescript',
          contentHash: 'hash-dup',
          sizeBytes: 120,
          lineCount: 2,
          mtimeMs: 2000,
        },
      ],
      stored,
    )

    expect(diff.renames).toHaveLength(1)
    expect(diff.renames[0]?.rename.oldRelativePath).toBe('src/old-unique.ts')
    expect(diff.renames[0]?.rename.newRelativePath).toBe('src/new-unique.ts')
    expect(diff.added.map(f => f.relativePath)).toEqual(['src/c/index.ts', 'src/d/index.ts'])
    expect(diff.deletedPaths).toEqual(['src/a/index.ts', 'src/b/index.ts'])
  })

  it('respects ancestor .gitignore and .git/info/exclude up to git root while preserving nested precedence and standalone lib/', () => {
    const repoRoot = makeTempDir('forge-ancestor-ignore-')
    const pkgDir = join(repoRoot, 'packages', 'sample')
    mkdirSync(join(repoRoot, '.git', 'info'), { recursive: true })
    mkdirSync(join(pkgDir, 'src'), { recursive: true })
    mkdirSync(join(pkgDir, 'lib'), { recursive: true })

    // Repo root ignores lib/, *.generated.ts, and .git/info/exclude ignores excluded.ts
    writeFileSync(join(repoRoot, '.gitignore'), 'lib/\n*.generated.ts\n')
    writeFileSync(join(repoRoot, '.git', 'info', 'exclude'), 'excluded.ts\n')

    // Nested package .gitignore re-includes one generated file and adds a local ignore
    writeFileSync(join(pkgDir, '.gitignore'), '!keep.generated.ts\nlocal-skip.ts\n')

    writeFileSync(join(pkgDir, 'src', 'main.ts'), 'export const main = 1\n')
    writeFileSync(join(pkgDir, 'src', 'skip.generated.ts'), 'export const skip = 1\n')
    writeFileSync(join(pkgDir, 'src', 'keep.generated.ts'), 'export const keep = 1\n')
    writeFileSync(join(pkgDir, 'src', 'excluded.ts'), 'export const excl = 1\n')
    writeFileSync(join(pkgDir, 'src', 'local-skip.ts'), 'export const local = 1\n')
    writeFileSync(join(pkgDir, 'lib', 'compiled.js'), 'export const compiled = 1\n')

    const nestedResult = scanWorkspaceFiles(pkgDir)
    expect(nestedResult.files.map(f => f.relativePath)).toEqual(['src/keep.generated.ts', 'src/main.ts'])

    // Standalone repo without ancestor .gitignore must still index authored source under lib/
    const standalone = makeTempDir('forge-standalone-lib-')
    mkdirSync(join(standalone, 'lib'), { recursive: true })
    writeFileSync(join(standalone, 'lib', 'authored.ts'), 'export const authored = 1\n')
    const standaloneResult = scanWorkspaceFiles(standalone)
    expect(standaloneResult.files.map(f => f.relativePath)).toEqual(['lib/authored.ts'])
  })
})

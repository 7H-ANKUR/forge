/**
 * Reproducible Windows directory-junction security verification for FORGE Code Graph.
 * Verifies outside-root escape rejection, cycle termination, in-repo sensitive-file exclusion,
 * in-repo .gitignore target exclusion, and safe non-recursive junction cleanup.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

if (process.platform !== 'win32') {
  console.log(JSON.stringify({ skipped: true, reason: `junction test is win32-only (platform=${process.platform})` }))
  process.exit(0)
}

const here = resolve(import.meta.dirname)
const builtWalkerPath = resolve(here, '..', 'lib', 'types', 'scanner', 'file-walker.js')
if (!existsSync(builtWalkerPath)) {
  console.error(`Missing built scanner at ${builtWalkerPath}. Run tsc -b packages/context/forge-code-graph first.`)
  process.exit(1)
}

const { scanWorkspaceFiles } = await import(pathToFileURL(builtWalkerPath).href)

const base = mkdtempSync(join(tmpdir(), 'forge-junction-verify-'))
const repo = join(base, 'repo')
const outside = join(base, 'outside')
const inRepoSecretsDir = join(repo, 'secrets-dir')
const inRepoIgnoredDir = join(repo, 'ignored-target')
const inRepoNestedParentDir = join(repo, 'zzz')
const inRepoNestedIgnoredDir = join(inRepoNestedParentDir, 'nested-ignored')

const escapeJunction = join(repo, 'src', 'escape-dir')
const loopJunction = join(repo, 'src', 'loop-dir')
const secretsJunction = join(repo, 'src', 'secrets-alias')
const ignoredJunction = join(repo, 'src', 'ignored-alias')
const nestedIgnoredJunction = join(repo, 'aaa', 'nested-ignored-alias')

const safeRemoveJunction = (linkPath) => {
  if (!existsSync(linkPath)) return
  try {
    unlinkSync(linkPath)
  } catch {
    rmSync(linkPath, { recursive: false, force: true })
  }
}

try {
  mkdirSync(join(repo, 'src'), { recursive: true })
  mkdirSync(join(repo, 'aaa'), { recursive: true })
  mkdirSync(inRepoSecretsDir, { recursive: true })
  mkdirSync(inRepoIgnoredDir, { recursive: true })
  mkdirSync(inRepoNestedIgnoredDir, { recursive: true })
  mkdirSync(outside, { recursive: true })

  writeFileSync(join(repo, '.gitignore'), 'ignored-target/\n')
  writeFileSync(join(inRepoNestedParentDir, '.gitignore'), 'nested-ignored/\n')
  writeFileSync(join(repo, 'src', 'ok.ts'), 'export const ok = true\n')
  writeFileSync(join(inRepoSecretsDir, '.env'), 'OPENAI_API_KEY=sk-test1234567890abcdef\n')
  writeFileSync(join(inRepoIgnoredDir, 'secret-gen.ts'), 'export const gen = 1\n')
  writeFileSync(join(inRepoNestedIgnoredDir, 'nested-gen.ts'), 'export const nested = 1\n')
  writeFileSync(join(outside, 'leak.ts'), 'export const leak = true\n')

  symlinkSync(outside, escapeJunction, 'junction')
  symlinkSync(repo, loopJunction, 'junction')
  symlinkSync(inRepoSecretsDir, secretsJunction, 'junction')
  symlinkSync(inRepoIgnoredDir, ignoredJunction, 'junction')
  symlinkSync(inRepoNestedIgnoredDir, nestedIgnoredJunction, 'junction')

  const res = scanWorkspaceFiles(repo)
  const files = res.files.map(f => f.relativePath)

  const report = {
    platform: process.platform,
    files,
    skippedSymlinkEscape: res.skippedSymlinkEscape,
    skippedSensitive: res.skippedSensitive,
    leakedOutsideFile: files.some(p => p.includes('leak.ts') || p.includes('escape-dir')),
    leakedEnvFile: files.some(p => p.includes('.env')),
    leakedIgnoredTarget: files.some(p => p.includes('secret-gen.ts') || p.includes('ignored-alias')),
    leakedNestedIgnoredTarget: files.some(p => p.includes('nested-gen.ts') || p.includes('nested-ignored-alias')),
    outsideTargetStillExists: existsSync(join(outside, 'leak.ts')),
    cycleTerminated: true,
  }

  console.log(JSON.stringify(report, null, 2))

  if (
    report.leakedOutsideFile
    || report.leakedEnvFile
    || report.leakedIgnoredTarget
    || report.leakedNestedIgnoredTarget
    || report.skippedSymlinkEscape < 1
    || report.skippedSensitive < 1
    || !report.outsideTargetStillExists
    || files.length !== 1
    || files[0] !== 'src/ok.ts'
  ) {
    process.exitCode = 1
  }
} finally {
  safeRemoveJunction(escapeJunction)
  safeRemoveJunction(loopJunction)
  safeRemoveJunction(secretsJunction)
  safeRemoveJunction(ignoredJunction)
  safeRemoveJunction(nestedIgnoredJunction)
  rmSync(base, { recursive: true, force: true })
}

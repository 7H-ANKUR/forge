import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listWorkspaceGitChanges, readWorkspaceGitDiff } from '../src/diffs.ts'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd: string, args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'pipe', windowsHide: true })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('forge-code-graph read-only Git diffs', () => {
  it('returns isGitRepo=false for a non-git directory', async () => {
    const dir = makeTempDir('forge-nogit-')
    writeFileSync(join(dir, 'hello.ts'), 'export const x = 1\n', 'utf8')
    const res = await listWorkspaceGitChanges(dir)
    expect(res.isGitRepo).toBe(false)
    expect(res.files).toEqual([])
    expect(res.error).toBeNull()
  })

  it('lists modified, staged, and untracked files with real line counts and unified diffs', async () => {
    const dir = makeTempDir('forge-git-')
    git(dir, ['init', '-b', 'main'])
    git(dir, ['config', 'user.email', 'test@forge.local'])
    git(dir, ['config', 'user.name', 'FORGE Test'])

    writeFileSync(join(dir, 'a.ts'), 'export const a = 1\nexport const b = 2\n', 'utf8')
    writeFileSync(join(dir, 'c.ts'), 'export const c = 3\n', 'utf8')
    git(dir, ['add', 'a.ts', 'c.ts'])
    git(dir, ['commit', '-m', 'init'])

    // Modify unstaged a.ts
    writeFileSync(join(dir, 'a.ts'), 'export const a = 10\nexport const b = 2\nexport const d = 4\n', 'utf8')
    // Stage change to c.ts
    writeFileSync(join(dir, 'c.ts'), 'export const c = 30\n', 'utf8')
    git(dir, ['add', 'c.ts'])
    // Add untracked file
    writeFileSync(join(dir, 'newfile.ts'), 'export const created = true\n', 'utf8')

    const status = await listWorkspaceGitChanges(dir)
    expect(status.isGitRepo).toBe(true)
    expect(status.branch).toBe('main')
    expect(status.error).toBeNull()

    const byPath = new Map(status.files.map(f => [f.relativePath, f]))
    expect(byPath.get('a.ts')?.unstaged).toBe(true)
    expect(byPath.get('a.ts')?.addedLines).toBeGreaterThanOrEqual(2)
    expect(byPath.get('c.ts')?.staged).toBe(true)
    expect(byPath.get('newfile.ts')?.kind).toBe('untracked')

    const unstagedDiff = await readWorkspaceGitDiff(dir, 'a.ts', false)
    expect(unstagedDiff.error).toBeNull()
    expect(unstagedDiff.diff).toContain('-export const a = 1')
    expect(unstagedDiff.diff).toContain('+export const a = 10')

    const stagedDiff = await readWorkspaceGitDiff(dir, 'c.ts', true)
    expect(stagedDiff.error).toBeNull()
    expect(stagedDiff.diff).toContain('-export const c = 3')
    expect(stagedDiff.diff).toContain('+export const c = 30')

    const untrackedDiff = await readWorkspaceGitDiff(dir, 'newfile.ts', false)
    expect(untrackedDiff.error).toBeNull()
    expect(untrackedDiff.diff).toContain('+export const created = true')
  })

  it('rejects path traversal and absolute paths outside the workspace', async () => {
    const dir = makeTempDir('forge-git-sec-')
    git(dir, ['init'])

    const traversal = await readWorkspaceGitDiff(dir, '../secret.txt', false)
    expect(traversal.diff).toBe('')
    expect(traversal.error).toMatch(/escapes workspace|Invalid/i)

    const abs = await readWorkspaceGitDiff(dir, join(dir, 'a.ts'), false)
    expect(abs.diff).toBe('')
    expect(abs.error).toMatch(/Invalid/i)
  })
})

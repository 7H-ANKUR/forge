// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { CodeGraphPage } from '../src/client/CodeGraphPage.tsx'
import { DiffsPage } from '../src/client/DiffsPage.tsx'
import { en } from '../src/client/locales.ts'
import { buildCanvasGraph, ForgeCodeGraphController } from '../src/client/store.ts'

afterEach(() => {
  cleanup()
})

const SAMPLE_OVERVIEW = {
  projectId: 'proj-1',
  fileCount: 12,
  symbolCount: 48,
  externalModuleCount: 2,
  relationshipCount: 31,
  topDirectories: [
    { moduleDirectory: 'src/auth', fileCount: 4, symbolCount: 18, externalDependencies: ['express'] },
    { moduleDirectory: 'src/db', fileCount: 3, symbolCount: 12, externalDependencies: ['node:sqlite'] },
  ],
  hubFiles: [
    { relativePath: 'src/auth/verify.ts', symbolCount: 7, inDegree: 4, outDegree: 2 },
    { relativePath: 'src/db/client.ts', symbolCount: 5, inDegree: 3, outDegree: 1 },
  ],
  externalDependencies: ['express', 'node:sqlite'],
  cyclesCount: 1,
}

function makeMockCtx() {
  const ctx = new Context()
  const remote = {
    forgeCodeGraph: {
      overview: vi.fn(async () => ({ ok: true as const, value: SAMPLE_OVERVIEW })),
      cycles: vi.fn(async () => ({ ok: true as const, value: [{ files: ['src/auth/verify.ts', 'src/db/client.ts'] }] })),
      indexWorkspace: vi.fn(async () => ({ ok: true as const, value: { indexedFiles: 12 } })),
      findSymbols: vi.fn(async () => ({
        ok: true as const,
        value: [{
          id: 'sym-1',
          name: 'verifyToken',
          qualifiedName: 'verifyToken',
          symbolType: 'function',
          relativePath: 'src/auth/verify.ts',
          language: 'typescript',
          startLine: 10,
          endLine: 28,
          signature: 'function verifyToken(token: string): boolean',
          isExported: true,
        }],
      })),
      deps: vi.fn(async () => ({
        ok: true as const,
        value: {
          target: 'src/auth/verify.ts',
          matchedNodeLabels: ['src/auth/verify.ts'],
          dependencies: [{
            nodeId: 'ext:express',
            nodeKind: 'external_module',
            label: 'express',
            relativePath: null,
            depth: 1,
            relationshipType: 'IMPORTS',
            edgeOrigin: 'EXTRACTED',
            resolutionStatus: 'resolved',
            confidence: 1,
            evidence: 'import express',
            viaNodeLabel: 'src/auth/verify.ts',
            startLine: 1,
            endLine: 1,
          }],
          externalModules: ['express'],
          truncated: false,
        },
      })),
      impact: vi.fn(async () => ({
        ok: true as const,
        value: {
          target: 'src/auth/verify.ts',
          matchedNodeLabels: ['src/auth/verify.ts'],
          dependents: [{
            nodeId: 'file:src/api/server.ts',
            nodeKind: 'file',
            label: 'src/api/server.ts',
            relativePath: 'src/api/server.ts',
            depth: 1,
            relationshipType: 'CALLS',
            edgeOrigin: 'INFERRED',
            resolutionStatus: 'inferred',
            confidence: 0.72,
            evidence: 'verifyToken()',
            viaNodeLabel: 'src/auth/verify.ts',
            startLine: 22,
            endLine: 22,
          }],
          affectedFiles: ['src/api/server.ts'],
          affectedTests: ['tests/auth.spec.ts'],
          truncated: false,
        },
      })),
      path: vi.fn(async () => ({
        ok: true as const,
        value: { from: 'src/auth/verify.ts', to: 'src/db/client.ts', found: true, steps: [] },
      })),
      boundaries: vi.fn(async () => ({ ok: true as const, value: SAMPLE_OVERVIEW.topDirectories })),
      gitChanges: vi.fn(async () => ({
        ok: true as const,
        value: {
          isGitRepo: true,
          branch: 'main',
          files: [{
            relativePath: 'src/auth/verify.ts',
            oldPath: null,
            kind: 'modified' as const,
            staged: false,
            unstaged: true,
            addedLines: 4,
            deletedLines: 1,
          }],
          error: null,
        },
      })),
      gitFileDiff: vi.fn(async () => ({
        ok: true as const,
        value: {
          relativePath: 'src/auth/verify.ts',
          staged: false,
          diff: '@@ -1,2 +1,3 @@\n-export const a = 1\n+export const a = 2\n',
          truncated: false,
          error: null,
        },
      })),
    },
  }
  Object.defineProperty(ctx, 'remote', { value: remote, configurable: true })
  return { ctx, remote }
}

describe('FORGE Phase 7 CodeGraphPage & DiffsPage', () => {
  it('loads overview graph, renders EXTRACTED & INFERRED provenance, searches symbols, and inspects deps/impact', async () => {
    const { ctx, remote } = makeMockCtx()
    const controller = new ForgeCodeGraphController(ctx)
    controller.syncProjectRoot('/workspace/demo')

    const useSnapshot = bindSnapshotSelector(controller.store)
    const t = makeTranslate(en)
    render(<CodeGraphPage controller={controller} useSnapshot={useSnapshot} t={t} />)

    await waitFor(() => {
      expect(screen.getAllByText('src/auth/verify.ts').length).toBeGreaterThan(0)
    })
    expect(remote.forgeCodeGraph.overview).toHaveBeenCalledWith('/workspace/demo')
    expect(screen.getAllByText('EXTRACTED').length).toBeGreaterThan(0)
    expect(screen.getAllByText('INFERRED').length).toBeGreaterThan(0)

    // Search symbols
    fireEvent.change(screen.getByPlaceholderText(en.searchPlaceholder), { target: { value: 'verify' } })
    fireEvent.click(screen.getByRole('button', { name: en.searchBtn }))
    await waitFor(() => {
      expect(screen.getByText('verifyToken')).toBeTruthy()
    })

    // Click symbol -> loads deps & impact
    fireEvent.click(screen.getByText('verifyToken'))
    await waitFor(() => {
      expect(remote.forgeCodeGraph.deps).toHaveBeenCalled()
      expect(remote.forgeCodeGraph.impact).toHaveBeenCalled()
    })

    // Toggle to Impact mode
    fireEvent.click(screen.getByRole('button', { name: /Impact \(1\)/ }))
    await waitFor(() => {
      expect(screen.getByText('tests/auth.spec.ts')).toBeTruthy()
    })

    // Provenance filter removes INFERRED edges cleanly in buildCanvasGraph
    const snap = controller.store.getSnapshot()
    const withInferred = buildCanvasGraph({ ...snap, showInferred: true })
    const withoutInferred = buildCanvasGraph({ ...snap, showInferred: false })
    expect(withInferred.edges.some(e => e.edgeOrigin === 'INFERRED')).toBe(true)
    expect(withoutInferred.edges.some(e => e.edgeOrigin === 'INFERRED')).toBe(false)
  })

  it('renders real Git changed files and unified diff with honest disclaimer', async () => {
    const { ctx, remote } = makeMockCtx()
    const controller = new ForgeCodeGraphController(ctx)
    controller.syncProjectRoot('/workspace/demo')

    const useSnapshot = bindSnapshotSelector(controller.store)
    const t = makeTranslate(en)
    render(<DiffsPage controller={controller} useSnapshot={useSnapshot} t={t} />)

    await waitFor(() => {
      expect(screen.getAllByText('src/auth/verify.ts').length).toBeGreaterThan(0)
      expect(screen.getByText('+export const a = 2')).toBeTruthy()
    })
    expect(remote.forgeCodeGraph.gitChanges).toHaveBeenCalledWith('/workspace/demo')
    expect(remote.forgeCodeGraph.gitFileDiff).toHaveBeenCalledWith('/workspace/demo', 'src/auth/verify.ts', false)
    expect(screen.getByText(en.disclaimerDiffs)).toBeTruthy()
  })

  it('shows honest empty state when no workspace is selected', () => {
    const { ctx } = makeMockCtx()
    const controller = new ForgeCodeGraphController(ctx)
    const useSnapshot = bindSnapshotSelector(controller.store)
    const t = makeTranslate(en)
    render(<CodeGraphPage controller={controller} useSnapshot={useSnapshot} t={t} />)
    expect(screen.getByText(en.noProject)).toBeTruthy()
  })
})

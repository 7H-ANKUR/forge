// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type {
  MemoryDetailDto,
  MemoryOverviewDto,
  MemoryRecordDto,
  MemorySearchResultDto,
  MemorySettingsDto,
  SessionMemoryStateDto,
} from '@deepseek-ai/dsh-api-remotes/client'
import * as UiForgeMemoryPlugin from '../src/client/index.ts'
import { en } from '../src/client/locales.ts'
import { MemoryPage } from '../src/client/MemoryPage.tsx'
import { SessionMemoryDock } from '../src/client/SessionMemoryDock.tsx'
import { classifyMemoryError, ForgeMemoryController } from '../src/client/store.ts'

afterEach(() => {
  cleanup()
})

const DEFAULT_SETTINGS: MemorySettingsDto = {
  projectId: 'proj-1',
  autoCapture: true,
  enableRetrieval: true,
  reviewBeforeSave: false,
  tokenBudget: 1200,
  maxResults: 8,
  updatedAt: 1700000000000,
}

const DECISION_MEM: MemoryRecordDto = {
  id: 'mem-dec-1',
  projectId: 'proj-1',
  memoryType: 'decision',
  title: 'Use isolated per-project SQLite memory stores',
  content: 'Each workspace stores code graph and project memories in its own memory.sqlite file.',
  summary: 'Isolated SQLite memory database per workspace.',
  rationale: 'Prevents cross-project leakage and keeps backups local.',
  alternatives: ['Single global SQLite database'],
  tradeoffs: ['Separate schema migrations per workspace'],
  relatedFiles: ['packages/storage/forge-memory-store/src/store.ts'],
  relatedSymbols: ['ProjectMemoryStore'],
  sessionId: null,
  sourceType: 'file',
  confidence: 0.92,
  validityStatus: 'valid',
  stalenessReason: null,
  contentHash: 'hash-1',
  createdAt: 1700000000000,
  updatedAt: 1700000100000,
  lastVerifiedAt: 1700000100000,
  evidenceCount: 1,
  primaryEvidence: {
    id: 'ev-1',
    memoryId: 'mem-dec-1',
    projectId: 'proj-1',
    sourceType: 'file',
    reference: 'packages/storage/forge-memory-store/src/store.ts',
    lineStart: 1,
    lineEnd: 30,
    fileHash: 'abc123',
    gitCommit: 'deadbeef',
    excerpt: 'export class ProjectMemoryStore',
    verified: true,
    isStale: false,
    staleReason: null,
    createdAt: 1700000000000,
    lastCheckedAt: 1700000100000,
  },
}

const STALE_MEM: MemoryRecordDto = {
  id: 'mem-sem-2',
  projectId: 'proj-1',
  memoryType: 'semantic',
  title: 'Auth middleware token format',
  content: 'Uses bearer headers validated at gateway boundary.',
  summary: 'Bearer token validation at gateway.',
  rationale: null,
  alternatives: [],
  tradeoffs: [],
  relatedFiles: ['src/auth.ts'],
  relatedSymbols: ['verifyToken'],
  sessionId: null,
  sourceType: 'file',
  confidence: 0.78,
  validityStatus: 'stale',
  stalenessReason: 'File content hash changed since verification',
  contentHash: 'hash-2',
  createdAt: 1700000000000,
  updatedAt: 1700000200000,
  lastVerifiedAt: 1700000000000,
  evidenceCount: 0,
  primaryEvidence: null,
}

const EPISODE_MEM: MemoryRecordDto = {
  id: 'mem-ep-3',
  projectId: 'proj-1',
  memoryType: 'episode',
  title: 'Resolved SQLite WAL locking test',
  content: 'Serialized writer queue fixed concurrent indexing flake.',
  summary: 'Serialized writer resolved WAL locking flake.',
  rationale: null,
  alternatives: [],
  tradeoffs: [],
  relatedFiles: ['src/writer.ts'],
  relatedSymbols: [],
  sessionId: 'sess-abc123456',
  sourceType: 'event',
  confidence: 0.85,
  validityStatus: 'needs_verification',
  stalenessReason: 'Awaiting verifiable file or commit evidence',
  contentHash: 'hash-3',
  createdAt: 1700000300000,
  updatedAt: 1700000300000,
  lastVerifiedAt: null,
  evidenceCount: 0,
  primaryEvidence: null,
}

const DECISION_DETAIL: MemoryDetailDto = {
  ...DECISION_MEM,
  evidence: DECISION_MEM.primaryEvidence ? [DECISION_MEM.primaryEvidence] : [],
}

const STALE_DETAIL: MemoryDetailDto = {
  ...STALE_MEM,
  evidence: [],
}

const SAMPLE_OVERVIEW: MemoryOverviewDto = {
  projectId: 'proj-1',
  displayName: 'forge-app',
  rootPath: '/repo/forge-app',
  totalCount: 3,
  semanticCount: 1,
  decisionCount: 1,
  episodeCount: 1,
  validCount: 1,
  staleCount: 1,
  needsVerificationCount: 1,
  invalidatedCount: 0,
  lastUpdatedAt: 1700000300000,
  lastVerifiedAt: 1700000100000,
  recentActivity: [
    {
      id: 'act-1',
      projectId: 'proj-1',
      memoryId: 'mem-dec-1',
      action: 'created',
      summary: 'Created decision: Use isolated per-project SQLite memory stores',
      timestamp: 1700000000000,
    },
    {
      id: 'act-2',
      projectId: 'proj-1',
      memoryId: 'mem-sem-2',
      action: 'marked_stale',
      summary: 'Marked stale: Auth middleware token format',
      timestamp: 1700000200000,
    },
  ],
  settings: DEFAULT_SETTINGS,
}

function makeMockRemote() {
  const memories = [DECISION_MEM, STALE_MEM, EPISODE_MEM]
  return {
    overview: vi.fn(async () => ({ ok: true as const, value: SAMPLE_OVERVIEW })),
    list: vi.fn(async (_root: string, filter?: { memoryType?: string; validityStatus?: string }) => {
      const items = memories.filter((m) => {
        if (filter?.memoryType && m.memoryType !== filter.memoryType) return false
        if (filter?.validityStatus && m.validityStatus !== filter.validityStatus) return false
        return true
      })
      return { ok: true as const, value: items }
    }),
    get: vi.fn(async (_root: string, id: string) => ({
      ok: true as const,
      value: id === 'mem-dec-1' ? DECISION_DETAIL : STALE_DETAIL,
    })),
    search: vi.fn(async (_root: string, query: string): Promise<{ ok: true; value: MemorySearchResultDto }> => ({
      ok: true,
      value: {
        query,
        hits: [{
          memory: DECISION_MEM,
          score: 0.91,
          trace: {
            memoryId: DECISION_MEM.id,
            ftsScore: 0.72,
            graphBoost: 0.25,
            recencyScore: 0.88,
            confidenceScore: 0.92,
            validityMultiplier: 1.0,
            finalScore: 0.91,
            matchedViaGraph: ['ProjectMemoryStore'],
          },
        }],
        totalCandidates: 1,
        tokenBudgetUsed: 240,
        tokenBudgetLimit: 1200,
        truncated: false,
        partial: true,
        note: 'Code graph unavailable; returned FTS matches only.',
      },
    })),
    remember: vi.fn(async (_root: string, input: { title: string; content: string; memoryType: 'semantic' | 'decision' | 'episode' }) => ({
      ok: true as const,
      value: {
        memory: {
          ...DECISION_DETAIL,
          id: 'mem-new-9',
          title: input.title,
          content: input.content,
          memoryType: input.memoryType,
        },
        deduplicated: false,
        rejectedEvidence: ['File not found: fake/path.ts'],
      },
    })),
    forget: vi.fn(async () => ({ ok: true as const, value: true })),
    recheckStale: vi.fn(async () => ({
      ok: true as const,
      value: {
        checkedCount: 3,
        validCount: 2,
        staleCount: 0,
        needsVerificationCount: 1,
        updatedMemoryIds: ['mem-sem-2'],
      },
    })),
    markForReview: vi.fn(async (_root: string, id: string) => ({
      ok: true as const,
      value: { ...(id === 'mem-dec-1' ? DECISION_DETAIL : STALE_DETAIL), validityStatus: 'needs_verification' as const },
    })),
    updateSettings: vi.fn(async (_root: string, patch: Partial<MemorySettingsDto>) => ({
      ok: true as const,
      value: { ...DEFAULT_SETTINGS, ...patch, updatedAt: 1700000500000 },
    })),
    sessionMemoryState: vi.fn(async () => ({
      ok: true as const,
      value: {
        sessionId: 'sess-1',
        projectRoot: '/repo/forge-app',
        retrievalEnabled: true,
        tokenBudgetLimit: 1200,
        tokenBudgetUsed: 240,
        lastQuery: 'SQLite',
        lastUpdatedAt: 1700000300000,
        memories: [{
          id: DECISION_MEM.id,
          title: DECISION_MEM.title,
          memoryType: DECISION_MEM.memoryType,
          validityStatus: DECISION_MEM.validityStatus,
          score: 0.91,
          sourceType: 'file',
        }],
      } satisfies SessionMemoryStateDto,
    })),
  }
}

function renderMemoryPage(remote = makeMockRemote(), projectRoot: string | null = '/repo/forge-app') {
  const ctx = new Context()
  const mockCtx = Object.assign(ctx, { remote: { forgeMemory: remote } })
  const controller = new ForgeMemoryController(mockCtx)
  controller.syncRuntimeContext({ projectRoot, sessionId: 'sess-1' })
  const t = makeTranslate(en)
  const snapshot = bindSnapshotSelector(controller.store)
  const rendered = render(<MemoryPage controller={controller} useSnapshot={snapshot} t={t} />)
  return { ...rendered, controller, remote }
}

describe('ui-forge-memory', () => {
  it('registers sidebar panel, main slot, navigation service, and chat dock in apply()', () => {
    const slots = {
      inject: vi.fn((_name: string, fn: () => unknown) => fn()),
      register: vi.fn(),
    }
    const ctx = {
      effect: vi.fn((fn: () => unknown) => fn()),
      locale: { register: vi.fn(() => () => {}), bind: vi.fn(() => makeTranslate(en)) },
      remote: { $on: vi.fn(() => () => {}), forgeMemory: makeMockRemote() },
      on: vi.fn(() => () => {}),
      layout: { selectPanel: vi.fn() },
      reflect: { provide: vi.fn(() => () => {}) },
      slots,
      get: vi.fn(() => undefined),
    }

    UiForgeMemoryPlugin.apply(ctx as never)
    expect(slots.inject).toHaveBeenCalledWith('sidebar.panellist', expect.any(Function))
    expect(slots.inject).toHaveBeenCalledWith('main', expect.any(Function))
    expect(slots.inject).toHaveBeenCalledWith('conversation.input.dock', expect.any(Function))
    expect(ctx.reflect.provide).toHaveBeenCalledWith('forgeMemoryNavigation', expect.any(Object))
  })

  it('classifies backend and database errors distinctly', () => {
    expect(classifyMemoryError('SQLite database is locked')).toBe('db_unavailable')
    expect(classifyMemoryError('cannot get property "remote.forgeMemory" without inject')).toBe('backend_unavailable')
    expect(classifyMemoryError('Validation failed')).toBe('generic')
  })

  it('renders live Overview counts, activity feed, and opens stale review', async () => {
    const { remote } = renderMemoryPage()
    await waitFor(() => {
      expect(screen.getByText('forge-app · /repo/forge-app')).toBeTruthy()
    })
    expect(screen.getByText('3')).toBeTruthy()
    expect(screen.getByText('Created decision: Use isolated per-project SQLite memory stores')).toBeTruthy()

    const reviewButtons = screen.getAllByRole('button', { name: 'Review stale (1)' })
    fireEvent.click(reviewButtons[0]!)
    await waitFor(() => {
      expect(remote.list).toHaveBeenCalledWith('/repo/forge-app', expect.objectContaining({ validityStatus: 'stale' }))
    })
    expect(screen.getByText('Auth middleware token format')).toBeTruthy()
  })

  it('supports dedicated natural-language search with trace chips and partial notice', async () => {
    const { remote } = renderMemoryPage()
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'All Memories' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('tab', { name: 'All Memories' }))

    const input = await screen.findByPlaceholderText(en.searchPlaceholder)
    fireEvent.change(input, { target: { value: 'Why did we select SQLite?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => {
      expect(remote.search).toHaveBeenCalledWith('/repo/forge-app', 'Why did we select SQLite?', 8)
    })
    expect(await screen.findByText('FTS 0.72')).toBeTruthy()
    expect(screen.getByText('Graph +0.25')).toBeTruthy()
    expect(screen.getByText('Via graph: ProjectMemoryStore')).toBeTruthy()
    expect(screen.getByText(en.searchPartial)).toBeTruthy()
  })

  it('opens Memory Details with verified evidence and missing-evidence warning, then runs actions', async () => {
    const { remote } = renderMemoryPage()
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'All Memories' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('tab', { name: 'All Memories' }))

    const decCard = await screen.findByText('Use isolated per-project SQLite memory stores')
    fireEvent.click(decCard)

    await waitFor(() => {
      expect(remote.get).toHaveBeenCalledWith('/repo/forge-app', 'mem-dec-1')
    })
    expect(screen.getByText('commit: deadbeef')).toBeTruthy()
    expect(screen.getByText('Verified')).toBeTruthy()

    // Click stale card lacking evidence -> shows warning
    fireEvent.click(screen.getByText('Auth middleware token format'))
    await waitFor(() => {
      expect(screen.getByText(en.missingEvidenceWarning)).toBeTruthy()
    })

    // Mark for review
    fireEvent.click(screen.getByRole('button', { name: 'Mark for review' }))
    await waitFor(() => {
      expect(remote.markForReview).toHaveBeenCalledWith('/repo/forge-app', 'mem-sem-2', expect.any(String))
    })

    // Forget confirmation modal — cancel does not delete, confirm calls forget
    fireEvent.click(screen.getByRole('button', { name: 'Forget memory' }))
    expect(await screen.findByText(en.forgetModalTitle)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(remote.forget).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Forget memory' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Forget permanently' }))
    await waitFor(() => {
      expect(remote.forget).toHaveBeenCalledWith('/repo/forge-app', 'mem-sem-2')
    })
  })

  it('validates Add Memory modal, submits remember(), and surfaces rejectedEvidence warnings', async () => {
    const { remote } = renderMemoryPage()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Add memory' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add memory' }))

    // Empty submit fails client validation without calling backend
    fireEvent.click(screen.getByRole('button', { name: 'Save memory' }))
    expect(screen.getByText(en.validationRequired)).toBeTruthy()
    expect(remote.remember).not.toHaveBeenCalled()

    fireEvent.change(screen.getByPlaceholderText(en.fieldTitlePlaceholder), {
      target: { value: 'New architecture note' },
    })
    fireEvent.change(screen.getByPlaceholderText(en.fieldContentPlaceholder), {
      target: { value: 'Keep memory store isolated per workspace.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save memory' }))

    await waitFor(() => {
      expect(remote.remember).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText(/File not found: fake\/path\.ts/u)).toBeTruthy()
  })

  it('saves per-project settings via updateSettings()', async () => {
    const { remote } = renderMemoryPage()
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Settings' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }))

    const budgetInput = await screen.findByLabelText(en.settingTokenBudget)
    fireEvent.change(budgetInput, { target: { value: '1800' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))

    await waitFor(() => {
      expect(remote.updateSettings).toHaveBeenCalledWith('/repo/forge-app', expect.objectContaining({
        tokenBudget: 1800,
      }))
    })
    expect(await screen.findByText(en.settingsSaved)).toBeTruthy()
  })

  it('renders empty-project and backend-unavailable states clearly', async () => {
    renderMemoryPage(makeMockRemote(), null)
    expect(await screen.findByText(en.noProjectTitle)).toBeTruthy()
    cleanup()

    const failingRemote = makeMockRemote()
    failingRemote.overview.mockResolvedValueOnce({
      ok: false,
      error: { code: 'unavailable', message: 'remote service unavailable' },
    } as never)
    renderMemoryPage(failingRemote, '/repo/forge-app')
    expect(await screen.findByText(en.errorBackendUnavailable)).toBeTruthy()
  })

  it('renders SessionMemoryDock with budget and opens clicked memory', async () => {
    const openMemory = vi.fn()
    const t = makeTranslate(en)
    render(
      <SessionMemoryDock
        sessionId={'sess-1' as never}
        openMemory={openMemory}
        t={t}
        subscribe={() => () => {}}
        getSessionMemoryState={async () => ({
          sessionId: 'sess-1',
          projectRoot: '/repo/forge-app',
          retrievalEnabled: true,
          tokenBudgetLimit: 1200,
          tokenBudgetUsed: 240,
          lastQuery: 'SQLite',
          lastUpdatedAt: 1700000300000,
          memories: [{
            id: DECISION_MEM.id,
            title: DECISION_MEM.title,
            memoryType: DECISION_MEM.memoryType,
            validityStatus: DECISION_MEM.validityStatus,
            score: 0.91,
            sourceType: 'file',
          }],
        })}
      />,
    )

    const chip = await screen.findByText(DECISION_MEM.title)
    expect(screen.getByText('240/1200 tok')).toBeTruthy()
    fireEvent.click(chip)
    expect(openMemory).toHaveBeenCalledWith(DECISION_MEM.id)
  })
})

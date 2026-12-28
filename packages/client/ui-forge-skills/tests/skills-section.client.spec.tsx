// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { VaultSkillDetail, VaultSkillSummary } from '@deepseek-ai/dsh-api-remotes/client'
import * as UiForgeSkillsPlugin from '../src/client/index.ts'
import { en } from '../src/client/locales.ts'
import { SkillsSection } from '../src/client/SkillsSection.tsx'
import { SessionSkillDock } from '../src/client/SessionSkillDock.tsx'
import { formatSkillDisplayName } from '../src/client/format.ts'
import { SkillsSettingsStore } from '../src/client/store.ts'

afterEach(() => {
  cleanup()
  delete (globalThis as Record<string, unknown>).__DSH_DIRECTORY_PICKER__
})

const SAMPLE_SKILLS: VaultSkillSummary[] = [
  {
    id: 'builtin:forge-codebase-exploration',
    name: 'forge-codebase-exploration',
    description: 'Explore repository architecture, trace symbol flows, and locate tests safely.',
    version: '1.0.0',
    license: 'MIT',
    compatibility: null,
    source_type: 'builtin',
    source_repository: null,
    source_path: '/app/skills/forge-codebase-exploration',
    source_revision: null,
    trust_level: 'builtin',
    content_hash: 'abc',
    token_estimate: 320,
    has_scripts: false,
    validation_status: 'valid',
    enabled: true,
    tags: ['architecture'],
    allowed_tools: [],
    activation_count: 3,
    manual_count: 1,
    auto_count: 2,
    last_used_at: null,
    created_at: 1,
    updated_at: 1,
  },
  {
    id: 'imported:nextjs-app-router',
    name: 'nextjs-app-router',
    description: 'Build and debug Next.js App Router applications.',
    version: '1.0.0',
    license: 'MIT',
    compatibility: null,
    source_type: 'official_catalog',
    source_repository: 'https://github.com/rmyndharis/antigravity-skills',
    source_path: '/cache/nextjs-app-router',
    source_revision: 'main',
    trust_level: 'imported_unreviewed',
    content_hash: 'def',
    token_estimate: 410,
    has_scripts: true,
    validation_status: 'warning',
    enabled: true,
    tags: ['nextjs'],
    allowed_tools: [],
    activation_count: 0,
    manual_count: 0,
    auto_count: 0,
    last_used_at: null,
    created_at: 1,
    updated_at: 1,
  },
]

const NEXTJS_DETAIL: VaultSkillDetail = {
  summary: SAMPLE_SKILLS[1]!,
  body_markdown: '# Next.js App Router\n\nUse Server Components by default.',
  positive_cues: ['Building Next.js App Router routes'],
  negative_cues: [],
  metadata: {},
  diagnostics: [],
  files: [
    {
      relative_path: 'references/app-router.md',
      kind: 'reference',
      size_bytes: 128,
      content_hash: 'h1',
      executable_flag: false,
    },
  ],
}

describe('SkillsSection & ui-forge-skills plugin', () => {
  it('declares remote.forgeSkills in Cordis inject so ctx.remote.forgeSkills never throws at runtime', async () => {
    expect(UiForgeSkillsPlugin.inject).toContain('remote.forgeSkills')

    const ctx = new Context()
    const registered: unknown[] = []
    ctx.provide('slots', {
      inject: (_name: string, fn: () => () => void) => fn(),
      register: (spec: unknown) => { registered.push(spec); return () => {} },
    } as never)
    ctx.provide('locale', {
      register: () => () => {},
      bind: () => (k: keyof typeof en) => en[k],
    } as never)
    const forgeSkills = {
      overview: vi.fn(async () => ({
        ok: true as const,
        value: {
          mode: 'auto' as const,
          totalCount: 2,
          enabledCount: 2,
          skills: SAMPLE_SKILLS,
          routerConfig: {
            max_selected_skills: 3,
            max_injected_tokens: 2500,
            min_relevance_score: 0.28,
            jaccard_diversity_threshold: 0.65,
            fts_candidate_limit: 24,
          },
        },
      })),
      list: vi.fn(async () => ({ ok: true as const, value: SAMPLE_SKILLS })),
    }
    ctx.provide('remote', { forgeSkills, $on: () => () => {} } as never)
    ctx.provide('remote.forgeSkills', forgeSkills as never)

    await ctx.plugin(UiForgeSkillsPlugin)
    expect(registered).toHaveLength(2)
    expect((registered as Array<{ name: string }>).map(entry => entry.name)).toEqual([
      'settings.section',
      'conversation.input.dock',
    ])
    await ctx.fiber.dispose()
  })

  it('supports every control: mode switch, browse/import, sync, reload, inspect + resource preview, trust, enable, and remove', async () => {
    const setMode = vi.fn(async () => ({ ok: true as const, value: 'suggest' as const }))
    const installSkill = vi.fn(async () => ({
      ok: true as const,
      value: {
        source_id: 'local:123',
        source_type: 'local' as const,
        discovered: 1,
        imported: 1,
        updated: 0,
        unchanged: 0,
        rejected: 0,
        warnings: 0,
        revision: null,
        license: 'MIT',
        rejections: [],
      },
    }))
    const syncAntigravity = vi.fn(async () => ({
      ok: true as const,
      value: {
        source_id: 'official_catalog:ag',
        source_type: 'official_catalog' as const,
        discovered: 305,
        imported: 305,
        updated: 0,
        unchanged: 0,
        rejected: 0,
        warnings: 0,
        revision: 'main',
        license: 'MIT',
        rejections: [],
      },
    }))
    const reload = vi.fn(async () => ({ ok: true as const, value: [] }))
    const setEnabled = vi.fn(async () => ({ ok: true as const, value: true }))
    const setTrust = vi.fn(async () => ({ ok: true as const, value: true }))
    const removeSkill = vi.fn(async () => ({ ok: true as const, value: 1 }))
    const get = vi.fn(async () => ({ ok: true as const, value: NEXTJS_DETAIL }))
    const loadResource = vi.fn(async () => ({ ok: true as const, value: '# App Router Reference\nDetails here.' }))

    const pick = vi.fn(async () => 'C:\\my-skills\\custom-skill\\SKILL.md')
    ;(globalThis as Record<string, unknown>).__DSH_DIRECTORY_PICKER__ = { pick }

    const fakeCtx = {
      remote: {
        forgeSkills: {
          overview: vi.fn(async () => ({
            ok: true as const,
            value: {
              mode: 'auto' as const,
              totalCount: 2,
              enabledCount: 2,
              skills: SAMPLE_SKILLS,
              routerConfig: {
                max_selected_skills: 3,
                max_injected_tokens: 2500,
                min_relevance_score: 0.28,
                jaccard_diversity_threshold: 0.65,
                fts_candidate_limit: 24,
              },
            },
          })),
          list: vi.fn(async () => ({ ok: true as const, value: SAMPLE_SKILLS })),
          get,
          loadResource,
          setMode,
          setEnabled,
          setTrust,
          removeSkill,
          installSkill,
          syncAntigravity,
          reload,
        },
      },
    }

    const controller = new SkillsSettingsStore(fakeCtx as never)
    await controller.load()

    const t = makeTranslate(en)
    render(
      <SkillsSection
        controller={controller}
        useSnapshot={bindSnapshotSelector(controller.store)}
        t={t}
      />,
    )

    expect(formatSkillDisplayName('ai-engineer')).toBe('AI Engineer')
    expect(formatSkillDisplayName('agent-orchestration-improve-agent')).toBe('Agent Orchestration — Improve Agent')
    expect(formatSkillDisplayName('agent-orchestration-multi-agent-optimize')).toBe('Multi-Agent Optimization')

    expect(screen.getByText('Codebase Exploration')).toBeTruthy()
    expect(screen.getByText('Next.js App Router')).toBeTruthy()
    expect(screen.getByText(en.importPathGuide)).toBeTruthy()
    // Unified library: no Antigravity or FORGE Built-in source tabs, and no destructive Remove button
    expect(screen.queryByRole('button', { name: /Antigravity/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /FORGE Built-in/i })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    // Installed skills reflect resting vs review-required state accurately
    expect(screen.getByText(en.statusAvailable)).toBeTruthy()
    expect(screen.getByText(en.statusReviewRequired)).toBeTruthy()

    // Browse Folder + Import
    fireEvent.click(screen.getByRole('button', { name: en.browseFolder }))
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1))
    const importBtn = screen.getByRole('button', { name: en.importAction })
    await waitFor(() => expect((importBtn as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(importBtn)
    await waitFor(() => expect(installSkill).toHaveBeenCalledWith('C:\\my-skills\\custom-skill\\SKILL.md'))

    // Sync + Reload + Mode
    fireEvent.click(screen.getByRole('button', { name: en.syncAntigravity }))
    await waitFor(() => expect(syncAntigravity).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: en.reload }))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('tab', { name: en.modeSuggest }))
    await waitFor(() => expect(setMode).toHaveBeenCalledWith('suggest', undefined))

    // Inspect drawer + Stage 4 resource load + Trust/Enable inside Inspect (still no Remove)
    const inspectBtns = screen.getAllByRole('button', { name: en.inspect })
    fireEvent.click(inspectBtns[1]!)
    await waitFor(() => expect(get).toHaveBeenCalledWith('imported:nextjs-app-router'))
    await waitFor(() => expect(screen.getByText('references/app-router.md')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'references/app-router.md' }))
    await waitFor(() => expect(loadResource).toHaveBeenCalledWith('imported:nextjs-app-router', 'references/app-router.md'))
    await waitFor(() => expect(screen.getByText(/App Router Reference/)).toBeTruthy())

    fireEvent.change(screen.getByLabelText(`${en.trustLabel} nextjs-app-router`), { target: { value: 'imported_reviewed' } })
    await waitFor(() => expect(setTrust).toHaveBeenCalledWith('imported:nextjs-app-router', 'imported_reviewed'))
    fireEvent.click(screen.getByRole('switch', { name: `${en.enabled} nextjs-app-router` }))
    await waitFor(() => expect(setEnabled).toHaveBeenCalledWith('imported:nextjs-app-router', false))
    expect(removeSkill).not.toHaveBeenCalled()
  })

  it('keeps controls active when Vault is empty, wires FTS5 search, project scope, session activation, SUGGEST approval, and classifies errors', async () => {
    const setMode = vi.fn(async () => ({ ok: true as const, value: 'suggest' as const }))
    const clearProjectMode = vi.fn(async () => ({ ok: true as const, value: 'auto' as const }))
    const search = vi.fn(async (q: string) => ({
      ok: true as const,
      value: q.includes('nextjs')
        ? [{ summary: SAMPLE_SKILLS[1]!, score: 2.4 }]
        : [],
    }))
    const addSessionSkill = vi.fn(async () => ({ ok: true as const, value: NEXTJS_DETAIL }))
    const removeSessionSkill = vi.fn(async () => ({ ok: true as const, value: true }))
    const approveSuggested = vi.fn(async () => ({ ok: true as const, value: undefined }))
    const reloadSkill = vi.fn(async () => ({
      ok: true as const,
      value: {
        source_id: 'official_catalog:ag',
        source_type: 'official_catalog' as const,
        discovered: 1,
        imported: 0,
        updated: 1,
        unchanged: 0,
        rejected: 0,
        warnings: 0,
        revision: 'main',
        license: 'MIT',
        rejections: [],
      },
    }))

    // 1. Empty Vault still allows changing routing mode & importing!
    const emptyCtx = {
      remote: {
        forgeSkills: {
          overview: vi.fn(async () => ({
            ok: true as const,
            value: {
              mode: 'auto' as const,
              globalMode: 'auto' as const,
              projectMode: null,
              projectRoot: null,
              totalCount: 0,
              enabledCount: 0,
              skills: [],
              routerConfig: {
                max_selected_skills: 3,
                max_injected_tokens: 2500,
                min_relevance_score: 0.28,
                jaccard_diversity_threshold: 0.65,
                fts_candidate_limit: 24,
              },
            },
          })),
          list: vi.fn(async () => ({ ok: true as const, value: [] })),
          setMode,
        },
      },
    }
    const emptyCtrl = new SkillsSettingsStore(emptyCtx as never)
    await emptyCtrl.load()
    const t = makeTranslate(en)
    render(
      <SkillsSection
        controller={emptyCtrl}
        useSnapshot={bindSnapshotSelector(emptyCtrl.store)}
        t={t}
      />,
    )
    expect(screen.getByText(en.emptyVault)).toBeTruthy()
    const suggestTab = screen.getByRole('tab', { name: en.modeSuggest })
    expect(suggestTab.getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(suggestTab)
    await waitFor(() => expect(setMode).toHaveBeenCalledWith('suggest', undefined))
    cleanup()

    // 2. Runtime unavailable error classifies cleanly and disables mutating actions safely
    const offlineCtx = {
      remote: {
        forgeSkills: {
          overview: vi.fn(async () => ({
            ok: false as const,
            error: { code: 'transport', message: 'ECONNREFUSED: local host disconnected' },
          })),
          list: vi.fn(async () => ({ ok: true as const, value: [] })),
        },
      },
    }
    const offlineCtrl = new SkillsSettingsStore(offlineCtx as never)
    await offlineCtrl.load()
    render(
      <SkillsSection
        controller={offlineCtrl}
        useSnapshot={bindSnapshotSelector(offlineCtrl.store)}
        t={t}
      />,
    )
    expect(screen.getByText(en.errorRuntime)).toBeTruthy()
    expect(screen.getByRole('button', { name: en.retry })).toBeTruthy()
    cleanup()

    // 3. Full session + project override + FTS5 search + SUGGEST approval + per-skill reload
    const fullCtx = {
      remote: {
        forgeSkills: {
          overview: vi.fn(async () => ({
            ok: true as const,
            value: {
              mode: 'suggest' as const,
              globalMode: 'auto' as const,
              projectMode: 'suggest' as const,
              projectRoot: 'C:\\repo\\demo',
              totalCount: 2,
              enabledCount: 2,
              skills: SAMPLE_SKILLS,
              routerConfig: {
                max_selected_skills: 3,
                max_injected_tokens: 2500,
                min_relevance_score: 0.28,
                jaccard_diversity_threshold: 0.65,
                fts_candidate_limit: 24,
              },
            },
          })),
          list: vi.fn(async () => ({ ok: true as const, value: SAMPLE_SKILLS })),
          get: vi.fn(async () => ({ ok: true as const, value: NEXTJS_DETAIL })),
          loadResource: vi.fn(async () => ({ ok: true as const, value: '' })),
          search,
          setMode,
          clearProjectMode,
          addSessionSkill,
          removeSessionSkill,
          approveSuggested,
          reloadSkill,
          sessionState: vi.fn(async () => ({
            ok: true as const,
            value: {
              sessionId: 'sess-1' as never,
              mode: 'suggest' as const,
              manualSkills: [],
              excludedSkills: [],
              approvedSkills: [],
              autoSelectedSkills: [],
              activeSkills: ['forge-codebase-exploration'],
              pendingSuggestions: [
                {
                  skill_id: 'imported:nextjs-app-router',
                  name: 'nextjs-app-router',
                  description: 'Build and debug Next.js App Router applications.',
                  source_type: 'official_catalog' as const,
                  source_path: '/cache/nextjs-app-router',
                  trust_level: 'imported_unreviewed' as const,
                  has_scripts: true,
                  allowed_tools: [],
                  token_estimate: 410,
                  bm25_score: 0.8,
                  stack_boost: 0.2,
                  intent_boost: 0.1,
                  specificity_bonus: 0,
                  negative_penalty: 0,
                  final_score: 0.9,
                  matched_terms: ['nextjs'],
                  stack_signals: ['nextjs'],
                  manual_override: false,
                  requires_approval: true,
                  body_markdown: null,
                },
              ],
              lastTrace: null,
            },
          })),
        },
      },
    }
    const fullCtrl = new SkillsSettingsStore(fullCtx as never)
    fullCtrl.syncRuntimeContext({ sessionId: 'sess-1', projectRoot: 'C:\\repo\\demo' })
    await fullCtrl.load()

    render(
      <SkillsSection
        controller={fullCtrl}
        useSnapshot={bindSnapshotSelector(fullCtrl.store)}
        t={t}
      />,
    )

    // Project scope override & reset to global
    fireEvent.click(screen.getByRole('button', { name: en.scopeReset }))
    await waitFor(() => expect(clearProjectMode).toHaveBeenCalledWith('C:\\repo\\demo'))

    // Approve suggested skill
    fireEvent.click(screen.getByRole('button', { name: en.sessionApprove }))
    await waitFor(() => expect(approveSuggested).toHaveBeenCalledWith('sess-1', 'nextjs-app-router'))

    // Runtime-confirmed skill shows "Active for task", unreviewed installed skill shows "Review required"
    expect(screen.getByText(en.statusActiveForTask)).toBeTruthy()
    expect(screen.getByText(en.statusReviewRequired)).toBeTruthy()

    // Activate skill for session from card button ("+ Use in chat")
    fireEvent.click(screen.getAllByRole('button', { name: en.sessionActivate })[1]!)
    await waitFor(() => expect(addSessionSkill).toHaveBeenCalledWith('sess-1', 'nextjs-app-router'))

    // Real FTS5 search call
    fireEvent.change(screen.getByPlaceholderText(en.searchPlaceholder), { target: { value: 'nextjs' } })
    await waitFor(() => expect(search).toHaveBeenCalledWith('nextjs', 50, true))

    // Open Inspect and trigger per-skill Refresh (search above filtered to 1 matching card)
    fireEvent.click(screen.getAllByRole('button', { name: en.inspect })[0]!)
    await waitFor(() => expect(screen.getByRole('button', { name: en.updateSkill })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: en.updateSkill }))
    await waitFor(() => expect(reloadSkill).toHaveBeenCalled())
  })

  it('distinguishes Auto-route eligibility from Available resting state and toggles auto-routing cleanly', async () => {
    const setEnabled = vi.fn(async () => ({ ok: true as const, value: false }))
    const disabledSecond: VaultSkillSummary[] = [
      SAMPLE_SKILLS[0]!,
      { ...SAMPLE_SKILLS[1]!, enabled: false },
    ]
    const fakeCtx = {
      remote: {
        forgeSkills: {
          overview: vi.fn(async () => ({
            ok: true as const,
            value: {
              mode: 'auto' as const,
              totalCount: 2,
              enabledCount: 1,
              skills: disabledSecond,
              routerConfig: {
                max_selected_skills: 3,
                max_injected_tokens: 2500,
                min_relevance_score: 0.28,
                jaccard_diversity_threshold: 0.65,
                fts_candidate_limit: 24,
              },
            },
          })),
          list: vi.fn(async () => ({ ok: true as const, value: disabledSecond })),
          setEnabled,
        },
      },
    }
    const ctrl = new SkillsSettingsStore(fakeCtx as never)
    await ctrl.load()
    const t = makeTranslate(en)
    render(<SkillsSection controller={ctrl} useSnapshot={bindSnapshotSelector(ctrl.store)} t={t} />)

    // Never falsely says "Active" for resting skills
    expect(screen.queryByText('Active')).toBeNull()
    expect(screen.getByText(en.statusAvailable)).toBeTruthy()
    expect(screen.getByText(en.statusAutoRoutingOff)).toBeTruthy()
    expect(screen.getByText(en.autoRouteOn)).toBeTruthy()
    expect(screen.getByText(en.autoRouteOff)).toBeTruthy()

    const firstSwitch = screen.getByRole('switch', { name: `${en.enabled} forge-codebase-exploration` })
    const secondSwitch = screen.getByRole('switch', { name: `${en.enabled} nextjs-app-router` })
    fireEvent.click(firstSwitch)
    await waitFor(() => expect(setEnabled).toHaveBeenCalledWith('builtin:forge-codebase-exploration', false))

    fireEvent.click(secondSwitch)
    await waitFor(() => expect(setEnabled).toHaveBeenCalledWith('imported:nextjs-app-router', true))
  })

  it('surfaces Blocked, Review required, Auto-routing off, and Needs attention filter accurately', async () => {
    const base = SAMPLE_SKILLS[0]!
    const matrixSkills: VaultSkillSummary[] = [
      { ...base, id: 's:avail', name: 'avail-skill', enabled: true, trust_level: 'builtin', validation_status: 'valid' },
      { ...base, id: 's:rev', name: 'review-skill', source_type: 'local', trust_level: 'imported_unreviewed', validation_status: 'valid' },
      { ...base, id: 's:warn', name: 'warn-skill', source_type: 'local', trust_level: 'user_trusted', validation_status: 'warning' },
      { ...base, id: 's:rej', name: 'rejected-skill', source_type: 'local', trust_level: 'rejected', validation_status: 'valid' },
      { ...base, id: 's:inv', name: 'invalid-skill', source_type: 'local', trust_level: 'user_trusted', validation_status: 'invalid' },
      { ...base, id: 's:off', name: 'off-skill', source_type: 'local', enabled: false, trust_level: 'user_trusted', validation_status: 'valid' },
    ]
    const fakeCtx = {
      remote: {
        forgeSkills: {
          overview: vi.fn(async () => ({
            ok: true as const,
            value: {
              mode: 'auto' as const,
              totalCount: matrixSkills.length,
              enabledCount: 3,
              skills: matrixSkills,
              routerConfig: {
                max_selected_skills: 3,
                max_injected_tokens: 2500,
                min_relevance_score: 0.28,
                jaccard_diversity_threshold: 0.65,
                fts_candidate_limit: 24,
              },
            },
          })),
          list: vi.fn(async () => ({ ok: true as const, value: matrixSkills })),
        },
      },
    }
    const ctrl = new SkillsSettingsStore(fakeCtx as never)
    await ctrl.load()
    const t = makeTranslate(en)
    render(<SkillsSection controller={ctrl} useSnapshot={bindSnapshotSelector(ctrl.store)} t={t} />)

    const stateOf = (name: string): string | null =>
      document.querySelector(`[data-skill-card="${name}"] [data-skill-state]`)?.getAttribute('data-skill-state') ?? null

    expect(stateOf('avail-skill')).toBe('available')
    expect(stateOf('review-skill')).toBe('review_required')
    expect(stateOf('warn-skill')).toBe('review_required')
    expect(stateOf('rejected-skill')).toBe('blocked')
    expect(stateOf('invalid-skill')).toBe('blocked')
    expect(stateOf('off-skill')).toBe('auto_routing_off')

    expect(screen.getByText(en.reasonBlockedRejected)).toBeTruthy()
    expect(screen.getByText(en.reasonBlockedInvalid)).toBeTruthy()
    expect(screen.getAllByText(en.reasonReviewRequired)).toHaveLength(2)
    expect(screen.getByText(en.reasonAutoRoutingOff)).toBeTruthy()

    // Needs attention = 4 (review, warn, rejected, invalid)
    fireEvent.click(screen.getByRole('button', { name: `${en.filterAttention} (4)` }))
    expect(document.querySelector('[data-skill-card="rejected-skill"]')).toBeTruthy()
    expect(document.querySelector('[data-skill-card="review-skill"]')).toBeTruthy()
    expect(document.querySelector('[data-skill-card="avail-skill"]')).toBeNull()
    expect(document.querySelector('[data-skill-card="off-skill"]')).toBeNull()

    // Auto-routing enabled = 3 (excludes rejected, invalid, off)
    fireEvent.click(screen.getByRole('button', { name: `${en.filterAutoEnabled} (3)` }))
    expect(document.querySelector('[data-skill-card="avail-skill"]')).toBeTruthy()
    expect(document.querySelector('[data-skill-card="rejected-skill"]')).toBeNull()
    expect(document.querySelector('[data-skill-card="invalid-skill"]')).toBeNull()
    expect(document.querySelector('[data-skill-card="off-skill"]')).toBeNull()
  })

  it('renders manual + auto skills together in SessionSkillDock with confirmation banner and clean unselect', async () => {
    let manualSkills = ['forge-codebase-exploration']
    let autoSelectedSkills = ['nextjs-app-router']
    let activeSkills = ['nextjs-app-router']
    const listeners = new Set<() => void>()
    const emit = (): void => {
      for (const fn of listeners) fn()
    }
    const getSessionState = vi.fn(async () => ({
      sessionId: 'sess-1' as never,
      mode: 'auto' as const,
      manualSkills: [...manualSkills],
      excludedSkills: [],
      approvedSkills: [],
      autoSelectedSkills: [...autoSelectedSkills],
      activeSkills: [...activeSkills],
      pendingSuggestions: [],
      lastTrace: null,
    }))
    const removeSessionSkill = vi.fn(async (_sessionId: unknown, name: string) => {
      manualSkills = manualSkills.filter(item => item !== name)
      autoSelectedSkills = autoSelectedSkills.filter(item => item !== name)
      activeSkills = activeSkills.filter(item => item !== name)
      emit()
    })
    const subscribe = vi.fn((fn: () => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    })
    const t = makeTranslate(en)

    render(
      <SessionSkillDock
        sessionId={'sess-1' as never}
        getSessionState={getSessionState}
        removeSessionSkill={removeSessionSkill}
        approveSuggested={async () => {}}
        subscribe={subscribe}
        t={t}
      />,
    )

    await waitFor(() => expect(screen.getByText('Codebase Exploration')).toBeTruthy())
    expect(screen.getByText('Next.js App Router')).toBeTruthy()
    expect(screen.getByText(en.chatManualSkillsLabel)).toBeTruthy()
    expect(screen.getByText(en.chatAutoSkillsLabel)).toBeTruthy()
    expect(screen.getByText(en.chatRuntimeActiveTag)).toBeTruthy()

    // Simulate user manually adding AI Engineer from library or /ai-engineer
    manualSkills = ['forge-codebase-exploration', 'ai-engineer']
    emit()
    await waitFor(() => expect(screen.getByText('AI Engineer')).toBeTruthy())
    expect(
      screen.getByText('Skill added: AI Engineer. This skill will be applied to your current conversation.'),
    ).toBeTruthy()

    // Remove manual skill from chat bar (stays in library)
    fireEvent.click(screen.getByRole('button', { name: 'Unselect ai-engineer from chat' }))
    await waitFor(() => expect(removeSessionSkill).toHaveBeenCalledWith('sess-1', 'ai-engineer'))
    await waitFor(() => expect(screen.queryByText('AI Engineer')).toBeNull())
  })
})

/**
 * Unified FORGE Skills Library & Auto-Router management panel.
 * Presents all core, Antigravity, and local/custom capabilities in one library,
 * with accurate 7-state activation indicators and direct chat selection.
 */

import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { Button, Input, SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  RankedSkillCandidate,
  SkillRoutingMode,
  SkillTrustLevel,
  VaultSkillDetail,
  VaultSkillSummary,
} from '@deepseek-ai/dsh-api-remotes/client'
import { formatSkillCategory, formatSkillDisplayName } from './format.ts'
import type { en } from './locales.ts'
import type { LibraryFilter, SkillsSettingsStore, VaultErrorCategory } from './store.ts'
import styles from './SkillsSection.module.css'

export interface SkillsSectionInjected {
  controller: SkillsSettingsStore
  hooks: {
    snapshot: SkillsSettingsStore['store']
  }
  t: (key: keyof typeof en, params?: Record<string, string | number>) => string
}

export type SkillsSectionProps = Partial<InjectFace<SkillsSectionInjected>>
type SkillsSectionFace = InjectFace<SkillsSectionInjected>

const INITIAL_PAGE_SIZE = 60

function baseName(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/u, '')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

function errorLabelKey(category: VaultErrorCategory): keyof typeof en | null {
  switch (category) {
    case 'runtime_unavailable': return 'errorRuntime'
    case 'disabled': return 'errorDisabled'
    case 'indexing': return 'errorIndexing'
    case 'config': return 'errorConfig'
    case null: return null
  }
}

function formatTimestamp(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return 'n/a'
  const ms = ts > 1_000_000_000_000 ? ts : ts * 1000
  return new Date(ms).toISOString().slice(0, 10)
}

function SessionChip({
  name,
  disabled,
  onDeactivate,
}: {
  name: string
  disabled: boolean
  onDeactivate: (name: string) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onDeactivate(name)
  }, [name, onDeactivate])
  return (
    <Button variant="outline" size="sm" disabled={disabled} onClick={handleClick}>
      {formatSkillDisplayName(name)} ×
    </Button>
  )
}

function SuggestionCard({
  candidate,
  busy,
  onApprove,
  onDismiss,
  t,
}: {
  candidate: RankedSkillCandidate
  busy: boolean
  onApprove: (name: string) => void
  onDismiss: (name: string) => void
  t: SkillsSectionFace['t']
}): ReactNode {
  const handleApprove = useCallback(() => { onApprove(candidate.name) }, [candidate.name, onApprove])
  const handleDismiss = useCallback(() => { onDismiss(candidate.name) }, [candidate.name, onDismiss])

  return (
    <div className={styles['suggestionRow']}>
      <div className={styles['card']}>
        <span className={styles['cardTitle']}>{formatSkillDisplayName(candidate.name)}</span>
        <span className={styles['hint']}>{candidate.description}</span>
      </div>
      <div className={styles['cardPrimaryActions']}>
        <Button variant="primary" size="sm" disabled={busy} onClick={handleApprove}>
          {t('sessionApprove')}
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={handleDismiss}>
          {t('sessionDismiss')}
        </Button>
      </div>
    </div>
  )
}

function FilterTabButton({
  filter,
  active,
  disabled,
  label,
  onSelect,
}: {
  filter: LibraryFilter
  active: boolean
  disabled: boolean
  label: string
  onSelect: (filter: LibraryFilter) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelect(filter)
  }, [filter, onSelect])
  return (
    <button
      type="button"
      disabled={disabled}
      className={`${styles['filterChip']} ${active ? styles['filterChipActive'] ?? '' : ''}`}
      onClick={handleClick}
    >
      {label}
    </button>
  )
}

function ResourceFileButton({
  skillId,
  relativePath,
  selected,
  onSelect,
}: {
  skillId: string
  relativePath: string
  selected: boolean
  onSelect: (skillId: string, path: string) => void
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelect(skillId, relativePath)
  }, [skillId, relativePath, onSelect])
  return (
    <Button variant={selected ? 'primary' : 'outline'} size="sm" onClick={handleClick}>
      {relativePath}
    </Button>
  )
}

function SkillCard({
  skill,
  isExpanded,
  detail,
  detailLoading,
  selectedResourcePath,
  selectedResourceContent,
  resourceLoading,
  isManual,
  isAutoSelected,
  isRuntimeActive,
  hasSession,
  busy,
  onActivateSession,
  onDeactivateSession,
  onInspect,
  onSetEnabled,
  onReloadSkill,
  onSetTrust,
  onLoadResource,
  t,
}: {
  skill: VaultSkillSummary
  isExpanded: boolean
  detail: VaultSkillDetail | null
  detailLoading: boolean
  selectedResourcePath: string | null
  selectedResourceContent: string | null
  resourceLoading: boolean
  isManual: boolean
  isAutoSelected: boolean
  isRuntimeActive: boolean
  hasSession: boolean
  busy: boolean
  onActivateSession: (name: string) => void
  onDeactivateSession: (name: string) => void
  onInspect: (id: string) => void
  onSetEnabled: (id: string, next: boolean) => void
  onReloadSkill: (id: string) => void
  onSetTrust: (id: string, trust: SkillTrustLevel) => void
  onLoadResource: (id: string, relPath: string) => void
  t: SkillsSectionFace['t']
}): ReactNode {
  const displayName = formatSkillDisplayName(skill.name)
  const category = formatSkillCategory(skill.tags)
  const isBlocked = skill.trust_level === 'rejected' || skill.validation_status === 'invalid'
  const needsReview =
    skill.trust_level === 'imported_unreviewed' || skill.validation_status === 'warning'
  const canActivateInSession = skill.enabled && !isBlocked

  let statusKey = 'available'
  let statusLabel = t('statusAvailable')
  let statusClass = styles['stateAvailable'] ?? ''
  let statusHint: string | null = null
  let statusHintClass = ''
  if (isBlocked) {
    statusKey = 'blocked'
    statusLabel = t('statusBlocked')
    statusClass = styles['stateBlocked'] ?? ''
    statusHint = skill.trust_level === 'rejected'
      ? t('reasonBlockedRejected')
      : t('reasonBlockedInvalid')
    statusHintClass = styles['cardHintError'] ?? ''
  } else if (isRuntimeActive) {
    statusKey = 'active_for_task'
    statusLabel = t('statusActiveForTask')
    statusClass = styles['stateActiveTask'] ?? ''
  } else if (isManual) {
    statusKey = 'selected_in_chat'
    statusLabel = t('statusSelectedInChat')
    statusClass = styles['stateSelected'] ?? ''
  } else if (isAutoSelected) {
    statusKey = 'auto_selected'
    statusLabel = t('statusAutoSelected')
    statusClass = styles['stateAutoSelected'] ?? ''
  } else if (!skill.enabled) {
    statusKey = 'auto_routing_off'
    statusLabel = t('statusAutoRoutingOff')
    statusClass = styles['stateAutoRoutingOff'] ?? ''
    statusHint = t('reasonAutoRoutingOff')
  } else if (needsReview) {
    statusKey = 'review_required'
    statusLabel = t('statusReviewRequired')
    statusClass = styles['stateReviewRequired'] ?? ''
    statusHint = t('reasonReviewRequired')
    statusHintClass = styles['cardHintWarn'] ?? ''
  }

  const handleSessionToggle = useCallback(() => {
    if (isManual) onDeactivateSession(skill.name)
    else onActivateSession(skill.name)
  }, [isManual, skill.name, onActivateSession, onDeactivateSession])

  const handleInspect = useCallback(() => {
    onInspect(skill.id)
  }, [skill.id, onInspect])

  const handleSwitchChange = useCallback((next: boolean) => {
    onSetEnabled(skill.id, next)
  }, [skill.id, onSetEnabled])

  const handleDetailEnableToggle = useCallback(() => {
    onSetEnabled(detail?.summary.id ?? skill.id, !(detail?.summary.enabled ?? skill.enabled))
  }, [detail, skill.id, skill.enabled, onSetEnabled])

  const handleDetailReload = useCallback(() => {
    onReloadSkill(detail?.summary.id ?? skill.id)
  }, [detail, skill.id, onReloadSkill])

  const handleTrustChange = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    onSetTrust(detail?.summary.id ?? skill.id, e.target.value as SkillTrustLevel)
  }, [detail, skill.id, onSetTrust])

  return (
    <div
      data-skill-card={skill.name}
      className={`${styles['cardWrap']} ${
        isManual || isRuntimeActive ? styles['cardWrapSelected'] ?? '' : ''
      } ${isBlocked ? styles['cardWrapBlocked'] ?? '' : ''} ${
        skill.enabled ? '' : styles['cardWrapDisabled'] ?? ''
      }`}
    >
      <div className={styles['card']}>
        <div className={styles['cardHeaderRow']}>
          <div className={styles['cardTitleRow']}>
            <span className={styles['cardTitle']}>{displayName}</span>
            {skill.source_type === 'builtin' && (
              <span className={styles['coreTag']}>{t('coreBadge')}</span>
            )}
            {category !== null && (
              <span className={styles['categoryTag']}>{category}</span>
            )}
          </div>
          <span
            className={`${styles['statePill']} ${statusClass}`}
            data-skill-state={statusKey}
          >
            {statusLabel}
          </span>
        </div>

        <p className={styles['cardDesc']} title={skill.description}>
          {skill.description}
        </p>

        {statusHint !== null && (
          <p className={`${styles['cardHint']} ${statusHintClass}`}>
            {statusHint}
          </p>
        )}

        <div className={styles['cardFooter']}>
          <div className={styles['cardPrimaryActions']}>
            <Button
              variant={isManual ? 'primary' : 'outline'}
              size="sm"
              disabled={busy || !hasSession || (!isManual && !canActivateInSession)}
              onClick={handleSessionToggle}
            >
              {isManual ? t('sessionDeactivate') : t('sessionActivate')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleInspect}
            >
              {isExpanded ? t('hideDetails') : t('inspect')}
            </Button>
          </div>

          <div className={styles['autoRouteControl']}>
            <span>{skill.enabled ? t('autoRouteOn') : t('autoRouteOff')}</span>
            <Switch
              className={styles['skillSwitch']}
              checked={skill.enabled}
              disabled={busy}
              label={`${t('enabled')} ${skill.name}`}
              onChange={handleSwitchChange}
            />
          </div>
        </div>
      </div>

      {isExpanded && (
        <div className={styles['detailsDrawer']} data-skill-inspect={skill.name}>
          {detailLoading && <p className={styles['hint']}>{t('loadingDetails')}</p>}
          {detail !== null && (
            <>
              <p className={styles['inspectFullDesc']}>{detail.summary.description}</p>
              <div className={styles['cardPrimaryActions']}>
                <Button
                  variant={isManual ? 'primary' : 'outline'}
                  size="sm"
                  disabled={busy || !hasSession || (!isManual && !canActivateInSession)}
                  onClick={handleSessionToggle}
                >
                  {isManual ? t('sessionDeactivate') : t('sessionActivate')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={handleDetailEnableToggle}
                >
                  {detail.summary.enabled ? t('disableAutoRoute') : t('enableAutoRoute')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={handleDetailReload}
                >
                  {t('updateSkill')}
                </Button>
                {detail.summary.source_type !== 'builtin' && (
                  <select
                    aria-label={`${t('trustLabel')} ${detail.summary.name}`}
                    className={styles['select']}
                    disabled={busy}
                    value={detail.summary.trust_level}
                    onChange={handleTrustChange}
                  >
                    <option value="imported_unreviewed">imported_unreviewed</option>
                    <option value="imported_reviewed">imported_reviewed</option>
                    <option value="user_trusted">user_trusted</option>
                    <option value="rejected">rejected</option>
                  </select>
                )}
              </div>

              <div className={styles['metaGrid']}>
                <span><strong>{t('canonicalIdLabel')}:</strong> {detail.summary.name} ({detail.summary.id})</span>
                <span><strong>{t('versionLabel')}:</strong> {detail.summary.version ?? '1.0.0'}</span>
                <span><strong>{t('categoryTagsLabel')}:</strong> {detail.summary.tags.length > 0 ? detail.summary.tags.join(', ') : 'General'}</span>
                <span><strong>{t('sourceRepoLabel')}:</strong> {detail.summary.source_repository ?? 'FORGE Built-in / Local'}</span>
                <span><strong>{t('sourcePathLabel')}:</strong> {detail.summary.source_path}</span>
                <span><strong>{t('contentHashLabel')}:</strong> {detail.summary.content_hash.slice(0, 12)}</span>
                <span><strong>{t('trustLabel')}:</strong> {detail.summary.trust_level}</span>
                <span><strong>{t('validationLabel')}:</strong> {detail.summary.validation_status}</span>
                <span>
                  <strong>{t('permissionsLabel')}:</strong>{' '}
                  {detail.summary.allowed_tools.length > 0
                    ? detail.summary.allowed_tools.join(', ')
                    : t('permissionsStandard')}
                </span>
                <span><strong>{t('licenseLabel')}:</strong> {detail.summary.license ?? 'unspecified'}</span>
                <span><strong>{t('updatedAtLabel')}:</strong> {formatTimestamp(detail.summary.updated_at)}</span>
                <span>
                  <strong>{t('activationsLabel')}:</strong> {detail.summary.activation_count} (auto: {detail.summary.auto_count}, manual: {detail.summary.manual_count}) |{' '}
                  <strong>{t('tokensLabel')}:</strong> ~{detail.summary.token_estimate}
                </span>
              </div>

              <span className={styles['label']}>{t('instructionsLabel')}</span>
              <pre className={styles['codePreview']}>{detail.body_markdown}</pre>
              <span className={styles['label']}>{t('supportingFilesLabel')}</span>
              {detail.files.length === 0 ? (
                <p className={styles['hint']}>{t('noSupportingFiles')}</p>
              ) : (
                <div className={styles['resourceRow']}>
                  {detail.files.map(file => (
                    <ResourceFileButton
                      key={file.relative_path}
                      skillId={detail.summary.id}
                      relativePath={file.relative_path}
                      selected={selectedResourcePath === file.relative_path}
                      onSelect={onLoadResource}
                    />
                  ))}
                </div>
              )}
              {resourceLoading && <p className={styles['hint']}>{t('loadingDetails')}</p>}
              {selectedResourceContent !== null && (
                <pre className={styles['codePreview']}>{selectedResourceContent}</pre>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function SkillsSection(props: SkillsSectionProps): ReactNode {
  const { controller, useSnapshot, t } = props
  if (controller === undefined || useSnapshot === undefined || t === undefined) return null
  return <LoadedSection injected={{ controller, useSnapshot, t }} />
}

function LoadedSection({ injected }: { injected: SkillsSectionFace }): ReactNode {
  const { controller, t } = injected
  const state = injected.useSnapshot(value => value)
  const modeControlId = useId()
  const [importSource, setImportSource] = useState('')
  const [visibleCount, setVisibleCount] = useState(INITIAL_PAGE_SIZE)

  const desktopPicker = (globalThis as {
    __DSH_DIRECTORY_PICKER__?: { pick: () => Promise<string | null> }
  }).__DSH_DIRECTORY_PICKER__

  useEffect(() => {
    if (state.status === 'idle') {
      void controller.load()
    }
  }, [controller, state.status])

  const runtimeBlocked =
    state.status === 'error'
    && (state.errorCategory === 'runtime_unavailable' || state.errorCategory === 'disabled')

  const displayedMode: SkillRoutingMode = state.modeScope === 'project'
    ? (state.overview?.projectMode ?? state.overview?.globalMode ?? state.overview?.mode ?? 'auto')
    : (state.overview?.globalMode ?? state.overview?.mode ?? 'auto')

  const modeHint = displayedMode === 'off'
    ? t('modeHintOff')
    : displayedMode === 'suggest'
      ? t('modeHintSuggest')
      : t('modeHintAuto')

  const manualSessionNames = useMemo(() => {
    const names = new Set<string>()
    if (state.sessionState !== null) {
      for (const n of state.sessionState.manualSkills) names.add(n)
      for (const n of state.sessionState.approvedSkills) names.add(n)
    }
    return names
  }, [state.sessionState])

  const autoSelectedNames = useMemo(() => {
    const names = new Set<string>()
    if (state.sessionState?.autoSelectedSkills !== undefined) {
      for (const n of state.sessionState.autoSelectedSkills) names.add(n)
    } else if (state.sessionState?.lastTrace !== null && state.sessionState?.lastTrace !== undefined) {
      for (const s of state.sessionState.lastTrace.selected) {
        if (!s.manual_override) names.add(s.name)
      }
    }
    return names
  }, [state.sessionState])

  const runtimeActiveNames = useMemo(() => {
    const names = new Set<string>()
    if (state.sessionState !== null) {
      for (const n of state.sessionState.activeSkills) names.add(n)
    }
    return names
  }, [state.sessionState])

  const trimmedQuery = state.searchQuery.trim()
  const activeCatalogue = useMemo(() => {
    if (trimmedQuery.length > 0 && state.searchResults !== null) {
      return state.searchResults.map(hit => hit.summary)
    }
    if (trimmedQuery.length > 0) {
      const q = trimmedQuery.toLowerCase()
      return state.skills.filter(skill =>
        skill.name.toLowerCase().includes(q)
        || formatSkillDisplayName(skill.name).toLowerCase().includes(q)
        || skill.description.toLowerCase().includes(q)
        || skill.tags.some(tag => tag.toLowerCase().includes(q)),
      )
    }
    return state.skills
  }, [state.skills, state.searchResults, trimmedQuery])

  const matchesLibraryFilter = useCallback((skill: VaultSkillSummary, filter: LibraryFilter): boolean => {
    if (filter === 'all') return true
    if (filter === 'selected') {
      return manualSessionNames.has(skill.name) || autoSelectedNames.has(skill.name) || runtimeActiveNames.has(skill.name)
    }
    if (filter === 'attention') {
      return skill.trust_level === 'rejected'
        || skill.validation_status === 'invalid'
        || skill.trust_level === 'imported_unreviewed'
        || skill.validation_status === 'warning'
    }
    return skill.enabled && skill.trust_level !== 'rejected' && skill.validation_status !== 'invalid'
  }, [manualSessionNames, autoSelectedNames, runtimeActiveNames])

  const filterCounts = useMemo(() => ({
    all: activeCatalogue.length,
    selected: activeCatalogue.filter(s =>
      manualSessionNames.has(s.name) || autoSelectedNames.has(s.name) || runtimeActiveNames.has(s.name),
    ).length,
    autoEnabled: activeCatalogue.filter(s =>
      s.enabled && s.trust_level !== 'rejected' && s.validation_status !== 'invalid',
    ).length,
    attention: activeCatalogue.filter(s =>
      s.trust_level === 'rejected'
      || s.validation_status === 'invalid'
      || s.trust_level === 'imported_unreviewed'
      || s.validation_status === 'warning',
    ).length,
  }), [activeCatalogue, manualSessionNames, autoSelectedNames, runtimeActiveNames])

  const sortedAndFilteredSkills = useMemo(() => {
    const filtered = activeCatalogue.filter(s => matchesLibraryFilter(s, state.libraryFilter))
    if (trimmedQuery.length > 0) {
      return [...filtered].sort((a, b) => {
        const aSel = manualSessionNames.has(a.name) ? 0 : 1
        const bSel = manualSessionNames.has(b.name) ? 0 : 1
        return aSel - bSel
      })
    }
    return [...filtered].sort((a, b) => {
      const rankOf = (s: VaultSkillSummary): number => {
        if (manualSessionNames.has(s.name) || runtimeActiveNames.has(s.name)) return 0
        if (s.source_type === 'builtin') return 1
        return 2
      }
      const rDiff = rankOf(a) - rankOf(b)
      if (rDiff !== 0) return rDiff
      return formatSkillDisplayName(a.name).localeCompare(formatSkillDisplayName(b.name))
    })
  }, [activeCatalogue, state.libraryFilter, trimmedQuery, manualSessionNames, runtimeActiveNames, matchesLibraryFilter])

  const errorBannerTitleKey = errorLabelKey(state.errorCategory)
  const visibleSkills = sortedAndFilteredSkills.slice(0, visibleCount)
  const remainingCount = Math.max(0, sortedAndFilteredSkills.length - visibleSkills.length)

  const handleModeChange = useCallback((next: SkillRoutingMode) => { void controller.setMode(next) }, [controller])
  const handleScopeGlobal = useCallback(() => { controller.setModeScope('global') }, [controller])
  const handleScopeProject = useCallback(() => { controller.setModeScope('project') }, [controller])
  const handleClearProjectOverride = useCallback(() => { void controller.clearProjectOverride() }, [controller])
  const handleDeactivateSession = useCallback((name: string) => { void controller.deactivateFromSession(name) }, [controller])
  const handleActivateSession = useCallback((name: string) => { void controller.activateInSession(name) }, [controller])
  const handleApproveSuggestion = useCallback((name: string) => { void controller.approveSuggestion(name) }, [controller])
  const handleImportInput = useCallback((e: ChangeEvent<HTMLInputElement>) => { setImportSource(e.target.value) }, [])
  const handlePickFolder = useCallback(() => {
    if (desktopPicker === undefined) return
    void desktopPicker.pick().then((picked) => {
      if (picked !== null && picked.trim() !== '') {
        setImportSource(picked)
      }
    })
  }, [desktopPicker])
  const handleImportSubmit = useCallback(() => {
    void controller.importSource(importSource).then((rep) => {
      if (rep !== null && rep.discovered > 0 && (rep.imported > 0 || rep.updated > 0 || rep.unchanged > 0)) {
        setImportSource('')
      }
    })
  }, [controller, importSource])
  const handleSyncAntigravity = useCallback(() => { void controller.syncAntigravity() }, [controller])
  const handleReload = useCallback(() => { void controller.reload() }, [controller])
  const handleSearchChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setVisibleCount(INITIAL_PAGE_SIZE)
    controller.setSearchQuery(e.target.value)
  }, [controller])
  const handleSelectFilter = useCallback((filter: LibraryFilter) => {
    setVisibleCount(INITIAL_PAGE_SIZE)
    controller.setLibraryFilter(filter)
  }, [controller])
  const handleRetry = useCallback(() => { void controller.load() }, [controller])
  const handleInspect = useCallback((id: string) => { void controller.inspectSkill(id) }, [controller])
  const handleSetEnabled = useCallback((id: string, next: boolean) => { void controller.setEnabled(id, next) }, [controller])
  const handleReloadSkill = useCallback((id: string) => { void controller.reloadSkill(id) }, [controller])
  const handleSetTrust = useCallback((id: string, trust: SkillTrustLevel) => { void controller.setTrust(id, trust) }, [controller])
  const handleLoadResource = useCallback((id: string, rel: string) => { void controller.loadResource(id, rel) }, [controller])
  const handleShowMore = useCallback(() => { setVisibleCount(count => count + INITIAL_PAGE_SIZE) }, [])

  const modeOptions = useMemo(() => [
    { value: 'off' as const, label: t('modeOff') },
    { value: 'suggest' as const, label: t('modeSuggest') },
    { value: 'auto' as const, label: t('modeAuto') },
  ], [t])

  const sessionCombinedNames = useMemo(() => (
    [...new Set([...manualSessionNames, ...runtimeActiveNames, ...autoSelectedNames])]
  ), [manualSessionNames, runtimeActiveNames, autoSelectedNames])

  return (
    <div className={styles['section']}>
      <div className={styles['header']}>
        <h2 className={styles['title']}>{t('title')}</h2>
        <p className={styles['intro']}>{t('intro')}</p>
      </div>

      <div className={styles['panel']}>
        <div className={styles['panelRow']}>
          <span className={styles['label']}>{t('modeLabel')}</span>
          <SegmentedControl<SkillRoutingMode>
            id={modeControlId}
            value={displayedMode}
            disabled={state.busy || runtimeBlocked}
            label={t('modeLabel')}
            options={modeOptions}
            onChange={handleModeChange}
          />
        </div>
        {state.activeProjectRoot !== null && (
          <div className={styles['filterRow']}>
            <button
              type="button"
              disabled={state.busy || runtimeBlocked}
              className={`${styles['filterChip']} ${state.modeScope === 'global' ? styles['filterChipActive'] ?? '' : ''}`}
              onClick={handleScopeGlobal}
            >
              {t('scopeGlobal')}
            </button>
            <button
              type="button"
              disabled={state.busy || runtimeBlocked}
              className={`${styles['filterChip']} ${state.modeScope === 'project' ? styles['filterChipActive'] ?? '' : ''}`}
              onClick={handleScopeProject}
            >
              {t('scopeProject', { name: baseName(state.activeProjectRoot) })}
            </button>
            {state.overview?.projectMode != null && (
              <Button
                variant="outline"
                size="sm"
                disabled={state.busy || runtimeBlocked}
                onClick={handleClearProjectOverride}
              >
                {t('scopeReset')}
              </Button>
            )}
          </div>
        )}
        <p className={styles['hint']}>{modeHint}</p>
        {state.activeProjectRoot !== null && (
          <p className={styles['hint']}>
            {state.overview?.projectMode != null
              ? t('projectOverrideActive', { path: state.activeProjectRoot })
              : t('projectInheritingGlobal', { path: state.activeProjectRoot })}
          </p>
        )}
      </div>

      {state.activeSessionId !== null && state.sessionState !== null && (
        sessionCombinedNames.length > 0 || state.sessionState.pendingSuggestions.length > 0
      ) && (
        <div className={styles['panel']}>
          <span className={styles['label']}>{t('sessionPanelTitle')}</span>
          {sessionCombinedNames.length > 0 && (
            <div className={styles['resourceRow']}>
              {sessionCombinedNames.map(name => (
                <SessionChip
                  key={name}
                  name={name}
                  disabled={state.busy}
                  onDeactivate={handleDeactivateSession}
                />
              ))}
            </div>
          )}
          {state.sessionState.pendingSuggestions.length > 0 && (
            <div className={styles['list']}>
              <span className={styles['hint']}>{t('sessionSuggestedLabel')}:</span>
              {state.sessionState.pendingSuggestions.map(sug => (
                <SuggestionCard
                  key={sug.skill_id}
                  candidate={sug}
                  busy={state.busy}
                  onApprove={handleApproveSuggestion}
                  onDismiss={handleDeactivateSession}
                  t={t}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <div className={styles['panel']}>
        <span className={styles['label']}>{t('importTitle')}</span>
        <p className={styles['hint']}>{t('importPathGuide')}</p>
        <div className={styles['toolbar']}>
          <Input
            className={styles['searchInput'] ?? ''}
            value={importSource}
            disabled={state.busy || runtimeBlocked}
            placeholder={t('importPlaceholder')}
            onChange={handleImportInput}
          />
          {desktopPicker !== undefined && (
            <Button
              variant="outline"
              size="sm"
              disabled={state.busy || runtimeBlocked}
              onClick={handlePickFolder}
            >
              {t('browseFolder')}
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            disabled={state.busy || runtimeBlocked || importSource.trim().length === 0}
            onClick={handleImportSubmit}
          >
            {state.busyAction === 'import' ? t('importing') : t('importAction')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={state.busy || runtimeBlocked}
            onClick={handleSyncAntigravity}
          >
            {state.busyAction === 'sync' ? t('syncing') : t('syncAntigravity')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={state.busy || runtimeBlocked}
            onClick={handleReload}
          >
            {state.busyAction === 'reload' ? t('reloading') : t('reload')}
          </Button>
        </div>

        {state.error !== null && (
          <div className={styles['list']}>
            {errorBannerTitleKey !== null && (
              <p className={styles['statusError']}><strong>{t(errorBannerTitleKey)}</strong></p>
            )}
            <p className={styles['statusError']}>{state.error}</p>
          </div>
        )}
        {state.notice !== null && <p className={styles['statusSuccess']}>{state.notice}</p>}
      </div>

      <div className={styles['toolbar']}>
        <Input
          className={styles['searchInput'] ?? ''}
          value={state.searchQuery}
          disabled={runtimeBlocked}
          placeholder={t('searchPlaceholder')}
          onChange={handleSearchChange}
        />
        <span className={styles['hint']}>
          {state.searching
            ? t('searching')
            : trimmedQuery.length > 0 && state.searchResults !== null
              ? t('ftsResultsHint', { count: activeCatalogue.length, query: trimmedQuery })
              : t('totalCount', { count: state.overview?.totalCount ?? state.skills.length })}
        </span>
      </div>

      <div className={styles['filterRow']}>
        <FilterTabButton
          filter="all"
          active={state.libraryFilter === 'all'}
          disabled={runtimeBlocked}
          label={`${t('filterAll')} (${filterCounts.all})`}
          onSelect={handleSelectFilter}
        />
        <FilterTabButton
          filter="selected"
          active={state.libraryFilter === 'selected'}
          disabled={runtimeBlocked}
          label={`${t('filterSelected')} (${filterCounts.selected})`}
          onSelect={handleSelectFilter}
        />
        <FilterTabButton
          filter="auto_enabled"
          active={state.libraryFilter === 'auto_enabled'}
          disabled={runtimeBlocked}
          label={`${t('filterAutoEnabled')} (${filterCounts.autoEnabled})`}
          onSelect={handleSelectFilter}
        />
        <FilterTabButton
          filter="attention"
          active={state.libraryFilter === 'attention'}
          disabled={runtimeBlocked}
          label={`${t('filterAttention')} (${filterCounts.attention})`}
          onSelect={handleSelectFilter}
        />
      </div>

      {state.status === 'loading' && <p className={styles['hint']}>{t('loading')}</p>}

      {state.status === 'error' && (
        <Button variant="outline" size="sm" onClick={handleRetry}>
          {t('retry')}
        </Button>
      )}

      {state.status === 'ready' && state.skills.length === 0 && (
        <p className={styles['hint']}>{t('emptyVault')}</p>
      )}

      {state.status === 'ready' && state.skills.length > 0 && sortedAndFilteredSkills.length === 0 && (
        <p className={styles['hint']}>{t('emptyFilter')}</p>
      )}

      <div className={styles['list']}>
        {visibleSkills.map((skill) => {
          const isExpanded = state.selectedSkillId === skill.id
          return (
            <SkillCard
              key={skill.id}
              skill={skill}
              isExpanded={isExpanded}
              detail={isExpanded ? state.selectedDetail : null}
              detailLoading={isExpanded ? state.detailLoading : false}
              selectedResourcePath={isExpanded ? state.selectedResourcePath : null}
              selectedResourceContent={isExpanded ? state.selectedResourceContent : null}
              resourceLoading={isExpanded ? state.resourceLoading : false}
              isManual={manualSessionNames.has(skill.name)}
              isAutoSelected={autoSelectedNames.has(skill.name)}
              isRuntimeActive={runtimeActiveNames.has(skill.name)}
              hasSession={state.activeSessionId !== null}
              busy={state.busy}
              onActivateSession={handleActivateSession}
              onDeactivateSession={handleDeactivateSession}
              onInspect={handleInspect}
              onSetEnabled={handleSetEnabled}
              onReloadSkill={handleReloadSkill}
              onSetTrust={handleSetTrust}
              onLoadResource={handleLoadResource}
              t={t}
            />
          )
        })}
      </div>

      {remainingCount > 0 && (
        <div className={styles['showMoreWrap']}>
          <Button variant="outline" size="sm" onClick={handleShowMore}>
            {t('showMoreSkills', { remaining: remainingCount })}
          </Button>
        </div>
      )}
    </div>
  )
}

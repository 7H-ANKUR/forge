/**
 * Chat composer dock strip displaying manually selected, auto-selected, and
 * confirmed task-active FORGE skills for the active conversation.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { RankedSkillCandidate, SessionSkillState } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { formatSkillDisplayName } from './format.ts'
import type { en } from './locales.ts'
import styles from './SessionSkillDock.module.css'

export interface SessionSkillDockInjected {
  sessionId: SessionId
  getSessionState: (sessionId: SessionId) => Promise<SessionSkillState | null>
  removeSessionSkill: (sessionId: SessionId, skillName: string) => Promise<void>
  approveSuggested: (sessionId: SessionId, skillName: string) => Promise<void>
  subscribe: (listener: () => void) => () => void
  t: (key: keyof typeof en, params?: Record<string, string | number>) => string
}

export type SessionSkillDockProps = Partial<SessionSkillDockInjected>

function DockSkillChip({
  name,
  kind,
  isRuntimeActive,
  disabled,
  canRemove,
  onRemove,
  t,
}: {
  name: string
  kind: 'manual' | 'auto'
  isRuntimeActive: boolean
  disabled: boolean
  canRemove: boolean
  onRemove: (skillName: string) => void
  t: SessionSkillDockInjected['t']
}): ReactNode {
  const handleClick = useCallback(() => {
    onRemove(name)
  }, [name, onRemove])

  const tagLabel = isRuntimeActive
    ? t('chatRuntimeActiveTag')
    : kind === 'manual'
      ? t('chatManualSelectionTag')
      : t('chatAutoSelectedTag')

  return (
    <span
      className={kind === 'manual' ? styles['manualChip'] : styles['autoChip']}
      data-manual-skill={kind === 'manual' ? name : undefined}
      data-auto-skill={kind === 'auto' ? name : undefined}
    >
      <span>{formatSkillDisplayName(name)}</span>
      <span className={isRuntimeActive ? styles['chipTagActive'] : styles['chipTag']}>
        {tagLabel}
      </span>
      {canRemove && (
        <button
          type="button"
          className={styles['removeBtn']}
          disabled={disabled}
          aria-label={t('chatRemoveSkillTitle', { name })}
          title={t('chatRemoveSkillTitle', { name })}
          onClick={handleClick}
        >
          ×
        </button>
      )}
    </span>
  )
}

function DockSuggestionChip({
  candidate,
  disabled,
  canApprove,
  canRemove,
  onApprove,
  onRemove,
  t,
}: {
  candidate: RankedSkillCandidate
  disabled: boolean
  canApprove: boolean
  canRemove: boolean
  onApprove: (skillName: string) => void
  onRemove: (skillName: string) => void
  t: SessionSkillDockInjected['t']
}): ReactNode {
  const handleApprove = useCallback(() => { onApprove(candidate.name) }, [candidate.name, onApprove])
  const handleRemove = useCallback(() => { onRemove(candidate.name) }, [candidate.name, onRemove])

  return (
    <span className={styles['autoChip']} data-suggested-skill={candidate.name}>
      <span>{formatSkillDisplayName(candidate.name)}</span>
      {canApprove && (
        <button
          type="button"
          className={styles['suggestionActionBtn']}
          disabled={disabled}
          onClick={handleApprove}
        >
          {t('sessionApprove')}
        </button>
      )}
      {canRemove && (
        <button
          type="button"
          className={styles['suggestionDismissBtn']}
          disabled={disabled}
          onClick={handleRemove}
        >
          {t('sessionDismiss')}
        </button>
      )}
    </span>
  )
}

export function SessionSkillDock(props: SessionSkillDockProps): ReactNode {
  const { sessionId, getSessionState, removeSessionSkill, approveSuggested, subscribe, t } = props
  const [state, setState] = useState<SessionSkillState | null>(null)
  const [busySkill, setBusySkill] = useState<string | null>(null)
  const [addedSkillNotice, setAddedSkillNotice] = useState<string | null>(null)
  const prevManualRef = useRef<Set<string> | null>(null)

  useEffect(() => {
    if (sessionId === undefined || getSessionState === undefined) return
    let alive = true
    const refresh = (): void => {
      void getSessionState(sessionId).then((next) => {
        if (!alive || next === null) return
        const nextManual = new Set(next.manualSkills)
        if (prevManualRef.current !== null) {
          for (const skill of next.manualSkills) {
            if (!prevManualRef.current.has(skill)) {
              setAddedSkillNotice(formatSkillDisplayName(skill))
              break
            }
          }
        }
        prevManualRef.current = nextManual
        setState(next)
      }).catch(() => {
        // Keep last known good dock state on transient fetch error
      })
    }
    refresh()
    const unsubscribe = subscribe?.(refresh)
    return () => {
      alive = false
      unsubscribe?.()
    }
  }, [sessionId, getSessionState, subscribe])

  const handleRemove = useCallback((skillName: string): void => {
    if (sessionId === undefined || removeSessionSkill === undefined) return
    setBusySkill(skillName)
    void removeSessionSkill(sessionId, skillName).finally(() => {
      setBusySkill(null)
    })
  }, [sessionId, removeSessionSkill])

  const handleApprove = useCallback((skillName: string): void => {
    if (sessionId === undefined || approveSuggested === undefined) return
    setBusySkill(skillName)
    void approveSuggested(sessionId, skillName).finally(() => {
      setBusySkill(null)
    })
  }, [sessionId, approveSuggested])

  if (sessionId === undefined || t === undefined || state === null) {
    return null
  }

  const manualSet = new Set(state.manualSkills)
  const runtimeActiveSet = new Set(state.activeSkills)
  const autoSelected = (state.autoSelectedSkills ?? state.activeSkills.filter(name => !manualSet.has(name)))
    .filter(name => !manualSet.has(name))
  const nonManualApproved = state.approvedSkills.filter(name => !manualSet.has(name))
  const autoCombined = [...new Set([...autoSelected, ...nonManualApproved])]

  const hasVisible =
    state.manualSkills.length > 0
    || autoCombined.length > 0
    || state.pendingSuggestions.length > 0

  if (!hasVisible) {
    return null
  }

  return (
    <section
      className={styles['root']}
      data-forge-session-skills
      aria-label={t('chatManualSkillsLabel')}
    >
      {addedSkillNotice !== null && state.manualSkills.length > 0 && (
        <div className={styles['notice']} data-skill-added-notice>
          {t('chatSkillAddedNotice', { name: addedSkillNotice })}
        </div>
      )}

      {state.manualSkills.length > 0 && (
        <div className={styles['row']}>
          <div className={styles['labelGroup']}>
            <span className={styles['dot']} aria-hidden />
            <span className={styles['title']}>{t('chatManualSkillsLabel')}</span>
            <span className={styles['subtitle']}>({t('chatManualSkillsByUser')})</span>
          </div>
          <div className={styles['chips']}>
            {state.manualSkills.map(name => (
              <DockSkillChip
                key={name}
                name={name}
                kind="manual"
                isRuntimeActive={runtimeActiveSet.has(name)}
                disabled={busySkill === name}
                canRemove={removeSessionSkill !== undefined}
                onRemove={handleRemove}
                t={t}
              />
            ))}
          </div>
        </div>
      )}

      {autoCombined.length > 0 && (
        <div className={styles['row']}>
          <span className={styles['title']}>{t('chatAutoSkillsLabel')}</span>
          <div className={styles['chips']}>
            {autoCombined.map(name => (
              <DockSkillChip
                key={name}
                name={name}
                kind="auto"
                isRuntimeActive={runtimeActiveSet.has(name)}
                disabled={busySkill === name}
                canRemove={removeSessionSkill !== undefined}
                onRemove={handleRemove}
                t={t}
              />
            ))}
          </div>
        </div>
      )}

      {state.pendingSuggestions.length > 0 && (
        <div className={styles['row']}>
          <span className={styles['title']}>{t('chatSuggestedSkillsLabel')}</span>
          <div className={styles['chips']}>
            {state.pendingSuggestions.map(candidate => (
              <DockSuggestionChip
                key={candidate.name}
                candidate={candidate}
                disabled={busySkill === candidate.name}
                canApprove={approveSuggested !== undefined}
                canRemove={removeSessionSkill !== undefined}
                onApprove={handleApprove}
                onRemove={handleRemove}
                t={t}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

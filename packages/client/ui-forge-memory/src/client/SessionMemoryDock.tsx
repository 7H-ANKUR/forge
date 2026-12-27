/**
 * Compact conversation composer dock strip showing retrieved project memories
 * and token budget used for the active chat session.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { SessionMemoryReferenceDto, SessionMemoryStateDto } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { en } from './locales.ts'
import styles from './SessionMemoryDock.module.css'

export interface SessionMemoryDockInjected {
  sessionId: SessionId
  getSessionMemoryState: (sessionId: SessionId) => Promise<SessionMemoryStateDto | null>
  openMemory: (memoryId: string) => void
  subscribe: (listener: () => void) => () => void
  t: (key: keyof typeof en, params?: Record<string, string | number>) => string
}

export type SessionMemoryDockProps = Partial<SessionMemoryDockInjected>

function MemoryChip({
  item,
  onOpen,
  tooltip,
}: {
  item: SessionMemoryReferenceDto
  onOpen: (id: string) => void
  tooltip: string
}): ReactNode {
  const handleClick = useCallback(() => {
    onOpen(item.id)
  }, [item.id, onOpen])
  const isStale = item.validityStatus === 'stale'
  return (
    <button
      type="button"
      className={isStale ? `${styles['chip']} ${styles['chipStale']}` : styles['chip']}
      title={tooltip}
      data-memory-chip={item.id}
      onClick={handleClick}
    >
      <span>{item.title}</span>
    </button>
  )
}

export function SessionMemoryDock(props: SessionMemoryDockProps): ReactNode {
  const { sessionId, getSessionMemoryState, openMemory, subscribe, t } = props
  const [state, setState] = useState<SessionMemoryStateDto | null>(null)

  useEffect(() => {
    if (sessionId === undefined || getSessionMemoryState === undefined) return
    let alive = true
    const refresh = (): void => {
      void getSessionMemoryState(sessionId).then((next) => {
        if (!alive || next === null) return
        setState(next)
      }).catch((_err: unknown) => {
        // Keep last valid session memory snapshot on transient RPC errors.
      })
    }
    refresh()
    const unsubscribe = subscribe?.(refresh)
    return () => {
      alive = false
      unsubscribe?.()
    }
  }, [sessionId, getSessionMemoryState, subscribe])

  const handleOpen = useCallback((memoryId: string): void => {
    openMemory?.(memoryId)
  }, [openMemory])

  if (sessionId === undefined || t === undefined || state === null || state.memories.length === 0) {
    return null
  }

  return (
    <section
      className={styles['root']}
      data-forge-session-memory
      aria-label={t('dockLabel')}
    >
      <div className={styles['labelGroup']}>
        <span className={styles['dot']} aria-hidden />
        <span className={styles['title']}>{t('dockLabel')} ({state.memories.length})</span>
        <span className={styles['budget']}>
          {t('dockBudget', { used: state.tokenBudgetUsed, limit: state.tokenBudgetLimit })}
        </span>
      </div>
      <div className={styles['chips']}>
        {state.memories.map(item => (
          <MemoryChip
            key={item.id}
            item={item}
            onOpen={handleOpen}
            tooltip={t('dockOpenTooltip')}
          />
        ))}
      </div>
    </section>
  )
}

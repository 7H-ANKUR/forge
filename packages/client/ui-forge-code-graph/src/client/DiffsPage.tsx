/**
 * FORGE Phase 7 read-only Git Diffs panel.
 * Displays real working tree and staged changes returned by `ctx.remote.forgeCodeGraph.gitChanges`
 * and bounded unified diffs from `gitFileDiff` without fabricating attribution.
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ForgeCodeGraphLocaleKey } from './locales.ts'
import type { ForgeCodeGraphController, GitChangedFileDto } from './store.ts'
import styles from './ForgeCodeGraph.module.css'

export interface DiffsPageInjected {
  controller: ForgeCodeGraphController
  hooks: {
    snapshot: ForgeCodeGraphController['store']
  }
  t: (key: ForgeCodeGraphLocaleKey) => string
}

export type DiffsPageProps = Partial<InjectFace<DiffsPageInjected>>

function kindTag(kind: GitChangedFileDto['kind'], t: DiffsPageInjected['t']): { label: string; tone: 'success' | 'info' | 'danger' | 'warning' | 'neutral' } {
  switch (kind) {
    case 'added': return { label: t('addedTag'), tone: 'success' }
    case 'deleted': return { label: t('deletedTag'), tone: 'danger' }
    case 'renamed': return { label: t('renamedTag'), tone: 'info' }
    case 'untracked': return { label: t('untrackedTag'), tone: 'warning' }
    default: return { label: t('modifiedTag'), tone: 'neutral' }
  }
}

export function DiffsPage(props: DiffsPageProps): ReactNode {
  const { controller, useSnapshot, t } = props
  if (controller === undefined || useSnapshot === undefined || t === undefined) return null
  return <LoadedDiffsPage controller={controller} useSnapshot={useSnapshot} t={t} />
}

function LoadedDiffsPage({
  controller,
  useSnapshot,
  t,
}: {
  controller: ForgeCodeGraphController
  useSnapshot: NonNullable<DiffsPageProps['useSnapshot']>
  t: DiffsPageInjected['t']
}): ReactNode {
  const state = useSnapshot(s => s)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (controller.store.getSnapshot().diffsStatus === 'idle') {
      void controller.loadDiffs()
    }
  }, [controller])

  const handleRefresh = useCallback(() => { void controller.loadDiffs() }, [controller])
  const handleCopy = useCallback(() => {
    const text = state.diffContent?.diff ?? ''
    if (!text) return
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => { setCopied(false) }, 1500)
    })
  }, [state.diffContent?.diff])

  const diffs = state.diffs

  return (
    <div className={styles['page']} data-forge-diffs>
      <header className={styles['header']}>
        <div className={styles['titleBlock']}>
          <h1 className={styles['title']}>{t('diffsTitle')}</h1>
          <p className={styles['subtitle']}>
            {t('diffsSubtitle')}
            {diffs?.branch ? ` · branch: ${diffs.branch}` : ''}
          </p>
        </div>
        <div className={styles['headerActions']}>
          {state.projectRoot !== null && (
            <Button variant="outline" size="sm" onClick={handleRefresh} disabled={state.diffsStatus === 'loading'}>
              {t('refresh')}
            </Button>
          )}
        </div>
      </header>

      {state.diffsError !== null && (
        <div className={styles['errorBanner']} role="alert">{state.diffsError}</div>
      )}

      {state.projectRoot === null ? (
        <div className={styles['empty']}>{t('noProject')}</div>
      ) : diffs !== null && !diffs.isGitRepo ? (
        <div className={styles['empty']}>{t('notGitRepo')}</div>
      ) : diffs !== null && diffs.files.length === 0 ? (
        <div className={styles['empty']}>{t('diffsClean')}</div>
      ) : (
        <div className={styles['diffsLayout']}>
          <aside className={styles['sideCard']}>
            <h2 className={styles['sectionHeading']}>
              Changed Files ({diffs?.files.length ?? 0})
            </h2>
            <div className={styles['list']}>
              {(diffs?.files ?? []).map((file) => {
                const key = `${file.staged ? 'staged' : 'unstaged'}:${file.relativePath}`
                const active = state.selectedDiffKey === key
                const badge = kindTag(file.kind, t)
                return (
                  <button
                    key={key}
                    type="button"
                    className={`${styles['listItem']} ${active ? styles['listItemActive'] : ''}`}
                    onClick={() => { void controller.selectDiffFile(file) }}
                  >
                    <span className={styles['itemName']}>{file.relativePath}</span>
                    <div className={styles['badgeRow']}>
                      <Tag tone={badge.tone}>{badge.label}</Tag>
                      {file.staged && <Tag tone="success">{t('stagedTag')}</Tag>}
                      {file.unstaged && file.kind !== 'untracked' && <Tag tone="neutral">{t('unstagedTag')}</Tag>}
                      <span className={styles['itemMeta']}>+{file.addedLines} -{file.deletedLines}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          </aside>

          <section className={styles['canvasCard']}>
            <div className={styles['canvasToolbar']}>
              <span className={styles['itemName']}>
                {state.diffContent?.relativePath ?? 'Select a changed file'}
              </span>
              <Button variant="outline" size="sm" onClick={handleCopy} disabled={!state.diffContent?.diff}>
                {copied ? t('copied') : t('copyDiff')}
              </Button>
            </div>
            {state.diffLoading ? (
              <div className={styles['empty']}>Loading diff...</div>
            ) : state.diffContent === null || !state.diffContent.diff ? (
              <div className={styles['empty']}>No textual diff available.</div>
            ) : (
              <pre className={styles['diffPre']}>
                {state.diffContent.diff.split(/\r?\n/u).map((line, i) => {
                  const cls = line.startsWith('@@')
                    ? styles['diffLineHunk']
                    : line.startsWith('+') && !line.startsWith('+++')
                      ? styles['diffLineAdd']
                      : line.startsWith('-') && !line.startsWith('---')
                        ? styles['diffLineDel']
                        : styles['diffLineCtx']
                  return <span key={i} className={cls}>{line}</span>
                })}
              </pre>
            )}
            <p className={styles['disclaimer']}>{t('disclaimerDiffs')}</p>
          </section>
        </div>
      )}
    </div>
  )
}

/**
 * FORGE Phase 5 Persistent Project Memory workspace panel.
 * Houses Overview, All Memories inspector, Decisions, Project Knowledge,
 * Episodes timeline, Memory Settings, Details drawer, Add Memory modal,
 * and Forget confirmation dialog wired directly to `ctx.remote.forgeMemory`.
 */

import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type ReactNode, type SubmitEvent } from 'react'
import { Button, Input, Modal, SegmentedTabs, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SegmentedTab, TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  MemoryActivityAction,
  MemoryActivityDto,
  MemoryDetailDto,
  MemoryEvidenceDto,
  MemoryRecordDto,
  MemoryRetrievalTraceDto,
  MemorySettingsDto,
  MemorySortOrder,
  MemorySourceType,
  MemoryType,
  MemoryValidityStatus,
} from '@deepseek-ai/dsh-api-remotes/client'
import type { en } from './locales.ts'
import type { ForgeMemoryController, MemoryErrorCategory, MemoryTab } from './store.ts'
import styles from './MemoryPage.module.css'

export interface MemoryPageInjected {
  controller: ForgeMemoryController
  hooks: {
    snapshot: ForgeMemoryController['store']
  }
  t: (key: keyof typeof en, params?: Record<string, string | number>) => string
}

export type MemoryPageProps = Partial<InjectFace<MemoryPageInjected>>
type Translate = MemoryPageInjected['t']

function formatDate(ts: number | null): string {
  if (ts === null || !Number.isFinite(ts) || ts <= 0) return '—'
  return new Date(ts).toISOString().replace('T', ' ').slice(0, 16)
}

function projectName(root: string): string {
  const normalized = root.replaceAll('\\', '/').replace(/\/+$/u, '')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

function memoryTypeLabel(type: MemoryType, t: Translate): string {
  switch (type) {
    case 'semantic': return t('typeSemantic')
    case 'decision': return t('typeDecision')
    case 'episode': return t('typeEpisode')
  }
}

function memoryTypeTone(type: MemoryType): TagTone {
  switch (type) {
    case 'semantic': return 'info'
    case 'decision': return 'solid'
    case 'episode': return 'neutral'
  }
}

function validityLabel(status: MemoryValidityStatus, t: Translate): string {
  switch (status) {
    case 'valid': return t('validityValid')
    case 'stale': return t('validityStale')
    case 'needs_verification': return t('validityNeedsVerification')
    case 'invalidated': return t('validityInvalidated')
  }
}

function validityTone(status: MemoryValidityStatus): TagTone {
  switch (status) {
    case 'valid': return 'success'
    case 'stale': return 'warning'
    case 'needs_verification': return 'warning'
    case 'invalidated': return 'danger'
  }
}

function sourceLabel(source: MemorySourceType, t: Translate): string {
  switch (source) {
    case 'file': return t('sourceFile')
    case 'commit': return t('sourceCommit')
    case 'event': return t('sourceEvent')
    case 'user': return t('sourceUser')
  }
}

function activityLabel(action: MemoryActivityAction, t: Translate): string {
  switch (action) {
    case 'created': return t('activityCreated')
    case 'updated': return t('activityUpdated')
    case 'verified': return t('activityVerified')
    case 'marked_stale': return t('activityMarkedStale')
    case 'needs_verification': return t('activityNeedsVerification')
    case 'invalidated': return t('activityInvalidated')
    case 'forgotten': return t('activityForgotten')
  }
}

function errorText(category: MemoryErrorCategory, raw: string | null, t: Translate): string {
  if (category === 'backend_unavailable') return t('errorBackendUnavailable')
  if (category === 'db_unavailable') return t('errorDbUnavailable')
  return raw && raw.length > 0 ? raw : t('errorGeneric')
}

function parseLines(raw: string): string[] {
  return raw.split(/\r?\n/u).map(s => s.trim()).filter(Boolean)
}

function parseCommaList(raw: string): string[] {
  return raw.split(/[,\r\n]+/u).map(s => s.trim()).filter(Boolean)
}

function parseLineRange(raw: string): { lineStart: number | null; lineEnd: number | null } {
  const m = raw.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/u)
  if (!m) return { lineStart: null, lineEnd: null }
  const start = Number(m[1])
  const end = m[2] !== undefined ? Number(m[2]) : start
  return { lineStart: start, lineEnd: end >= start ? end : start }
}

function ActivityRow({ item, onSelect, t }: {
  item: MemoryActivityDto
  onSelect: (id: string) => void
  t: Translate
}): ReactNode {
  const handleOpen = useCallback(() => {
    if (item.memoryId !== null) onSelect(item.memoryId)
  }, [item.memoryId, onSelect])
  return (
    <div className={styles['activityRow']}>
      <div className={styles['activityMain']}>
        <Tag tone={item.action === 'marked_stale' ? 'warning' : item.action === 'forgotten' ? 'danger' : 'neutral'}>
          {activityLabel(item.action, t)}
        </Tag>
        <span>{item.summary}</span>
        {item.memoryId !== null && item.action !== 'forgotten' && (
          <button type="button" className={styles['linkBtn']} onClick={handleOpen}>
            {t('detailsTitle')}
          </button>
        )}
      </div>
      <span className={styles['activityTime']}>{formatDate(item.timestamp)}</span>
    </div>
  )
}

function MemoryCard({
  item,
  selected,
  projectLabel,
  trace,
  onSelect,
  t,
}: {
  item: MemoryRecordDto
  selected: boolean
  projectLabel: string
  trace?: MemoryRetrievalTraceDto | undefined
  onSelect: (id: string) => void
  t: Translate
}): ReactNode {
  const handleClick = useCallback(() => {
    onSelect(item.id)
  }, [item.id, onSelect])

  const cardClass = selected
    ? `${styles['memoryCard']} ${styles['memoryCardSelected']}`
    : styles['memoryCard']

  const evidenceSummary = item.primaryEvidence !== null
    ? `${sourceLabel(item.primaryEvidence.sourceType, t)}: ${item.primaryEvidence.reference}`
    : t('noEvidence')

  return (
    <button
      type="button"
      className={cardClass}
      data-memory-card={item.id}
      aria-pressed={selected}
      onClick={handleClick}
    >
      <div className={styles['cardHeader']}>
        <span className={styles['cardTitle']}>{item.title}</span>
        <div className={styles['badgeRow']}>
          {trace !== undefined && <Tag tone="info">{t('memoryResultBadge')}</Tag>}
          <Tag tone={memoryTypeTone(item.memoryType)}>{memoryTypeLabel(item.memoryType, t)}</Tag>
          <Tag tone={validityTone(item.validityStatus)}>{validityLabel(item.validityStatus, t)}</Tag>
        </div>
      </div>
      <p className={styles['cardSummary']}>{item.summary || item.content}</p>
      {item.memoryType === 'decision' && item.rationale && (
        <p className={styles['cardSummary']}>
          <strong>{t('rationaleLabel')}:</strong> {item.rationale}
        </p>
      )}
      <div className={styles['cardMeta']}>
        <span>{evidenceSummary}</span>
        <span>{t('confidenceLabel', { pct: Math.round(item.confidence * 100) })}</span>
        <span>{t('updatedAt')}: {formatDate(item.updatedAt)}</span>
        <span>{projectLabel}</span>
        {item.sessionId && <span>{t('sessionLabel')}: {item.sessionId.slice(0, 12)}</span>}
      </div>
      {trace !== undefined && (
        <div className={styles['traceRow']} data-memory-trace={item.id}>
          <span className={styles['traceChip']}>{t('traceFts', { score: trace.ftsScore.toFixed(2) })}</span>
          <span className={styles['traceChip']}>{t('traceGraph', { score: trace.graphBoost.toFixed(2) })}</span>
          <span className={styles['traceChip']}>{t('traceRecency', { score: trace.recencyScore.toFixed(2) })}</span>
          <span className={styles['traceChip']}>{t('traceConfidence', { score: trace.confidenceScore.toFixed(2) })}</span>
          <span className={styles['traceChip']}>{t('traceValidity', { score: trace.validityMultiplier.toFixed(2) })}</span>
          {trace.matchedViaGraph.length > 0 && (
            <span className={styles['traceChip']}>
              {t('traceViaGraph', { symbols: trace.matchedViaGraph.slice(0, 3).join(', ') })}
            </span>
          )}
        </div>
      )}
    </button>
  )
}

function EvidenceItem({ ev, t }: { ev: MemoryEvidenceDto; t: Translate }): ReactNode {
  const lineSuffix = ev.lineStart !== null
    ? ev.lineEnd !== null && ev.lineEnd !== ev.lineStart
      ? `:${ev.lineStart}-${ev.lineEnd}`
      : `:${ev.lineStart}`
    : ''
  return (
    <div className={styles['evidenceCard']} data-evidence-id={ev.id}>
      <div className={styles['cardHeader']}>
        <div className={styles['badgeRow']}>
          <Tag tone="neutral">{sourceLabel(ev.sourceType, t)}</Tag>
          {ev.isStale
            ? <Tag tone="warning">{t('staleEvidence')}</Tag>
            : ev.verified
              ? <Tag tone="success">{t('verifiedEvidence')}</Tag>
              : <Tag tone="outline">{t('unverifiedEvidence')}</Tag>}
        </div>
        {ev.lastCheckedAt !== null && (
          <span className={styles['activityTime']}>{formatDate(ev.lastCheckedAt)}</span>
        )}
      </div>
      <div className={styles['evidenceRef']}>{ev.reference}{lineSuffix}</div>
      {ev.gitCommit && <div className={styles['monoId']}>commit: {ev.gitCommit}</div>}
      {ev.staleReason && <div className={styles['cardSummary']}>{ev.staleReason}</div>}
      {ev.excerpt && <pre className={styles['evidenceExcerpt']}>{ev.excerpt}</pre>}
    </div>
  )
}

function DetailsPane({
  detail,
  loading,
  busyAction,
  onClose,
  onRecheck,
  onMarkReview,
  onRequestForget,
  t,
}: {
  detail: MemoryDetailDto | null
  loading: boolean
  busyAction: string | null
  onClose: () => void
  onRecheck: (id: string) => void
  onMarkReview: (id: string) => void
  onRequestForget: (item: MemoryDetailDto) => void
  t: Translate
}): ReactNode {
  const handleRecheck = useCallback(() => {
    if (detail !== null) onRecheck(detail.id)
  }, [detail, onRecheck])
  const handleReview = useCallback(() => {
    if (detail !== null) onMarkReview(detail.id)
  }, [detail, onMarkReview])
  const handleForget = useCallback(() => {
    if (detail !== null) onRequestForget(detail)
  }, [detail, onRequestForget])

  return (
    <aside className={styles['detailPane']} aria-label={t('detailsTitle')} data-memory-detail>
      <div className={styles['detailHeader']}>
        <h3 className={styles['detailTitle']}>{detail ? detail.title : t('detailsTitle')}</h3>
        <Button variant="outline" size="sm" onClick={onClose}>{t('closeDetails')}</Button>
      </div>
      {loading || detail === null ? (
        <p className={styles['cardSummary']}>{t('loadingDetails')}</p>
      ) : (
        <>
          <div className={styles['badgeRow']}>
            <Tag tone={memoryTypeTone(detail.memoryType)}>{memoryTypeLabel(detail.memoryType, t)}</Tag>
            <Tag tone={validityTone(detail.validityStatus)}>{validityLabel(detail.validityStatus, t)}</Tag>
            <Tag tone="outline">{t('confidenceLabel', { pct: Math.round(detail.confidence * 100) })}</Tag>
          </div>
          <div className={styles['monoId']}>{t('memoryId')}: {detail.id}</div>
          <p className={styles['detailBody']}>{detail.content}</p>

          {detail.stalenessReason && (
            <div className={styles['warningBanner']}>
              <span><strong>{t('stalenessReasonLabel')}:</strong> {detail.stalenessReason}</span>
            </div>
          )}

          <div className={styles['cardMeta']}>
            <span>{t('createdAt')}: {formatDate(detail.createdAt)}</span>
            <span>{t('updatedAt')}: {formatDate(detail.updatedAt)}</span>
            <span>{t('lastVerified')}: {formatDate(detail.lastVerifiedAt)}</span>
          </div>

          {detail.rationale && (
            <div className={styles['detailSection']}>
              <span className={styles['detailLabel']}>{t('rationaleLabel')}</span>
              <p className={styles['detailBody']}>{detail.rationale}</p>
            </div>
          )}

          {detail.alternatives.length > 0 && (
            <div className={styles['detailSection']}>
              <span className={styles['detailLabel']}>{t('alternativesLabel')}</span>
              <ul className={styles['detailList']}>
                {detail.alternatives.map(alt => <li key={alt}>{alt}</li>)}
              </ul>
            </div>
          )}

          {detail.tradeoffs.length > 0 && (
            <div className={styles['detailSection']}>
              <span className={styles['detailLabel']}>{t('tradeoffsLabel')}</span>
              <ul className={styles['detailList']}>
                {detail.tradeoffs.map(tr => <li key={tr}>{tr}</li>)}
              </ul>
            </div>
          )}

          {detail.relatedFiles.length > 0 && (
            <div className={styles['detailSection']}>
              <span className={styles['detailLabel']}>{t('relatedFilesLabel')}</span>
              <ul className={styles['detailList']}>
                {detail.relatedFiles.map(file => <li key={file} className={styles['evidenceRef']}>{file}</li>)}
              </ul>
            </div>
          )}

          {detail.relatedSymbols.length > 0 && (
            <div className={styles['detailSection']}>
              <span className={styles['detailLabel']}>{t('relatedSymbolsLabel')}</span>
              <div className={styles['badgeRow']}>
                {detail.relatedSymbols.map(sym => <Tag key={sym} tone="neutral">{sym}</Tag>)}
              </div>
            </div>
          )}

          <div className={styles['detailSection']}>
            <span className={styles['detailLabel']}>{t('evidenceLabel')} ({detail.evidence.length})</span>
            {detail.evidence.length === 0 ? (
              <div className={styles['warningBanner']}>{t('missingEvidenceWarning')}</div>
            ) : (
              detail.evidence.map(ev => <EvidenceItem key={ev.id} ev={ev} t={t} />)
            )}
          </div>

          <div className={styles['detailActions']}>
            <Button
              variant="outline"
              size="sm"
              disabled={busyAction !== null}
              onClick={handleRecheck}
            >
              {busyAction === `recheck:${detail.id}` ? t('rechecking') : t('recheckItem')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busyAction !== null}
              onClick={handleReview}
            >
              {t('markForReview')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busyAction !== null}
              onClick={handleForget}
            >
              {t('forgetAction')}
            </Button>
          </div>
        </>
      )}
    </aside>
  )
}

function AddMemoryModal({
  open,
  busy,
  error,
  onClose,
  onSave,
  t,
}: {
  open: boolean
  busy: boolean
  error: string | null
  onClose: () => void
  onSave: (payload: {
    memoryType: MemoryType
    title: string
    content: string
    rationale: string | null
    alternatives: string[]
    tradeoffs: string[]
    relatedFiles: string[]
    relatedSymbols: string[]
    evidence: Array<{
      sourceType: MemorySourceType
      reference: string
      lineStart: number | null
      lineEnd: number | null
      excerpt: string | null
    }>
  }) => Promise<boolean>
  t: Translate
}): ReactNode {
  const [memoryType, setMemoryType] = useState<MemoryType>('semantic')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [rationale, setRationale] = useState('')
  const [alternatives, setAlternatives] = useState('')
  const [tradeoffs, setTradeoffs] = useState('')
  const [relatedFiles, setRelatedFiles] = useState('')
  const [relatedSymbols, setRelatedSymbols] = useState('')
  const [evidenceType, setEvidenceType] = useState<MemorySourceType | 'none'>('file')
  const [evidenceRef, setEvidenceRef] = useState('')
  const [evidenceLines, setEvidenceLines] = useState('')
  const [evidenceExcerpt, setEvidenceExcerpt] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  const handleTypeChange = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    setMemoryType(e.target.value as MemoryType)
  }, [])
  const handleTitleChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setTitle(e.target.value)
    setLocalError(null)
  }, [])
  const handleContentChange = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value)
    setLocalError(null)
  }, [])
  const handleRationaleChange = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => {
    setRationale(e.target.value)
  }, [])
  const handleAltChange = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => {
    setAlternatives(e.target.value)
  }, [])
  const handleTradeoffChange = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => {
    setTradeoffs(e.target.value)
  }, [])
  const handleFilesChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setRelatedFiles(e.target.value)
  }, [])
  const handleSymbolsChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setRelatedSymbols(e.target.value)
  }, [])
  const handleEvTypeChange = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    setEvidenceType(e.target.value as MemorySourceType | 'none')
  }, [])
  const handleEvRefChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setEvidenceRef(e.target.value)
  }, [])
  const handleEvLinesChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setEvidenceLines(e.target.value)
  }, [])
  const handleEvExcerptChange = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => {
    setEvidenceExcerpt(e.target.value)
  }, [])

  const submitForm = useCallback(async () => {
    if (!title.trim() || !content.trim()) {
      setLocalError(t('validationRequired'))
      return
    }
    const lines = parseLineRange(evidenceLines)
    const evidence = evidenceType !== 'none' && evidenceRef.trim().length > 0
      ? [{
        sourceType: evidenceType,
        reference: evidenceRef.trim(),
        lineStart: lines.lineStart,
        lineEnd: lines.lineEnd,
        excerpt: evidenceExcerpt.trim() || null,
      }]
      : []

    const ok = await onSave({
      memoryType,
      title: title.trim(),
      content: content.trim(),
      rationale: rationale.trim() || null,
      alternatives: parseLines(alternatives),
      tradeoffs: parseLines(tradeoffs),
      relatedFiles: parseCommaList(relatedFiles),
      relatedSymbols: parseCommaList(relatedSymbols),
      evidence,
    })
    if (ok) {
      setTitle('')
      setContent('')
      setRationale('')
      setAlternatives('')
      setTradeoffs('')
      setRelatedFiles('')
      setRelatedSymbols('')
      setEvidenceRef('')
      setEvidenceLines('')
      setEvidenceExcerpt('')
      setLocalError(null)
    }
  }, [
    alternatives, content, evidenceExcerpt, evidenceLines, evidenceRef, evidenceType,
    memoryType, onSave, rationale, relatedFiles, relatedSymbols, t, title, tradeoffs,
  ])

  const handleSubmit = useCallback(() => {
    void submitForm()
  }, [submitForm])

  const shownError = localError ?? error

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('addModalTitle')}
      description={t('addModalDesc')}
      closeLabel={t('close')}
      footer={(
        <div className={styles['modalFooter']}>
          <Button variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={busy} onClick={handleSubmit}>
            {busy ? t('savingMemory') : t('saveMemory')}
          </Button>
        </div>
      )}
    >
      <div className={styles['formGrid']}>
        {shownError && <div className={styles['errorBanner']}>{shownError}</div>}
        <label className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('fieldType')}</span>
          <select className={styles['select']} value={memoryType} onChange={handleTypeChange}>
            <option value="semantic">{t('typeSemantic')}</option>
            <option value="decision">{t('typeDecision')}</option>
            <option value="episode">{t('typeEpisode')}</option>
          </select>
        </label>
        <label className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('fieldTitle')}</span>
          <Input
            data-modal-autofocus
            value={title}
            placeholder={t('fieldTitlePlaceholder')}
            onChange={handleTitleChange}
          />
        </label>
        <label className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('fieldContent')}</span>
          <textarea
            className={styles['textarea']}
            value={content}
            placeholder={t('fieldContentPlaceholder')}
            onChange={handleContentChange}
          />
        </label>
        {memoryType === 'decision' && (
          <>
            <label className={styles['field']}>
              <span className={styles['fieldLabel']}>{t('fieldRationale')}</span>
              <textarea className={styles['textarea']} value={rationale} onChange={handleRationaleChange} />
            </label>
            <label className={styles['field']}>
              <span className={styles['fieldLabel']}>{t('fieldAlternatives')}</span>
              <textarea className={styles['textarea']} value={alternatives} onChange={handleAltChange} />
            </label>
            <label className={styles['field']}>
              <span className={styles['fieldLabel']}>{t('fieldTradeoffs')}</span>
              <textarea className={styles['textarea']} value={tradeoffs} onChange={handleTradeoffChange} />
            </label>
          </>
        )}
        <label className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('fieldRelatedFiles')}</span>
          <Input value={relatedFiles} placeholder="src/index.ts, docs/arch.md" onChange={handleFilesChange} />
        </label>
        <label className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('fieldRelatedSymbols')}</span>
          <Input value={relatedSymbols} placeholder="ForgeMemoryService, openProject" onChange={handleSymbolsChange} />
        </label>
        <label className={styles['field']}>
          <span className={styles['fieldLabel']}>{t('fieldEvidenceType')}</span>
          <select className={styles['select']} value={evidenceType} onChange={handleEvTypeChange}>
            <option value="none">{t('evidenceNone')}</option>
            <option value="file">{t('sourceFile')}</option>
            <option value="commit">{t('sourceCommit')}</option>
            <option value="event">{t('sourceEvent')}</option>
            <option value="user">{t('sourceUser')}</option>
          </select>
        </label>
        {evidenceType !== 'none' && (
          <>
            <label className={styles['field']}>
              <span className={styles['fieldLabel']}>{t('fieldEvidenceRef')}</span>
              <Input value={evidenceRef} onChange={handleEvRefChange} />
            </label>
            {evidenceType === 'file' && (
              <label className={styles['field']}>
                <span className={styles['fieldLabel']}>{t('fieldEvidenceLines')}</span>
                <Input value={evidenceLines} placeholder="12-48" onChange={handleEvLinesChange} />
              </label>
            )}
            <label className={styles['field']}>
              <span className={styles['fieldLabel']}>{t('fieldEvidenceExcerpt')}</span>
              <textarea className={styles['textarea']} value={evidenceExcerpt} onChange={handleEvExcerptChange} />
            </label>
          </>
        )}
      </div>
    </Modal>
  )
}

function SettingsPanel({
  settings,
  busy,
  onSave,
  t,
}: {
  settings: MemorySettingsDto
  busy: boolean
  onSave: (patch: {
    autoCapture: boolean
    enableRetrieval: boolean
    reviewBeforeSave: boolean
    tokenBudget: number
    maxResults: number
  }) => Promise<boolean>
  t: Translate
}): ReactNode {
  const [autoCapture, setAutoCapture] = useState(settings.autoCapture)
  const [enableRetrieval, setEnableRetrieval] = useState(settings.enableRetrieval)
  const [reviewBeforeSave, setReviewBeforeSave] = useState(settings.reviewBeforeSave)
  const [tokenBudget, setTokenBudget] = useState(String(settings.tokenBudget))
  const [maxResults, setMaxResults] = useState(String(settings.maxResults))

  const handleBudgetChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setTokenBudget(e.target.value)
  }, [])
  const handleMaxChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setMaxResults(e.target.value)
  }, [])
  const handleSave = useCallback(() => {
    const parsedBudget = Math.max(200, Math.min(4000, Number(tokenBudget) || 1200))
    const parsedMax = Math.max(1, Math.min(25, Number(maxResults) || 8))
    void onSave({
      autoCapture,
      enableRetrieval,
      reviewBeforeSave,
      tokenBudget: parsedBudget,
      maxResults: parsedMax,
    })
  }, [autoCapture, enableRetrieval, maxResults, onSave, reviewBeforeSave, tokenBudget])

  return (
    <section className={styles['sectionCard']} aria-label={t('settingsTitle')}>
      <div>
        <h3 className={styles['sectionTitle']}>{t('settingsTitle')}</h3>
        <p className={styles['cardSummary']}>{t('settingsDesc')}</p>
      </div>
      <div className={styles['settingRow']}>
        <div className={styles['settingText']}>
          <span className={styles['settingTitle']}>{t('settingAutoCapture')}</span>
          <span className={styles['settingHint']}>{t('settingAutoCaptureHint')}</span>
        </div>
        <Switch checked={autoCapture} onChange={setAutoCapture} label={t('settingAutoCapture')} />
      </div>
      <div className={styles['settingRow']}>
        <div className={styles['settingText']}>
          <span className={styles['settingTitle']}>{t('settingEnableRetrieval')}</span>
          <span className={styles['settingHint']}>{t('settingEnableRetrievalHint')}</span>
        </div>
        <Switch checked={enableRetrieval} onChange={setEnableRetrieval} label={t('settingEnableRetrieval')} />
      </div>
      <div className={styles['settingRow']}>
        <div className={styles['settingText']}>
          <span className={styles['settingTitle']}>{t('settingReviewBeforeSave')}</span>
          <span className={styles['settingHint']}>{t('settingReviewBeforeSaveHint')}</span>
        </div>
        <Switch checked={reviewBeforeSave} onChange={setReviewBeforeSave} label={t('settingReviewBeforeSave')} />
      </div>
      <div className={styles['settingRow']}>
        <div className={styles['settingText']}>
          <span className={styles['settingTitle']}>{t('settingTokenBudget')}</span>
        </div>
        <Input
          className={styles['numberInput'] ?? ''}
          type="number"
          min={200}
          max={4000}
          value={tokenBudget}
          aria-label={t('settingTokenBudget')}
          onChange={handleBudgetChange}
        />
      </div>
      <div className={styles['settingRow']}>
        <div className={styles['settingText']}>
          <span className={styles['settingTitle']}>{t('settingMaxResults')}</span>
        </div>
        <Input
          className={styles['numberInput'] ?? ''}
          type="number"
          min={1}
          max={25}
          value={maxResults}
          aria-label={t('settingMaxResults')}
          onChange={handleMaxChange}
        />
      </div>
      <div className={styles['quickActions']}>
        <Button variant="primary" disabled={busy} onClick={handleSave}>
          {busy ? t('savingSettings') : t('saveSettings')}
        </Button>
      </div>
    </section>
  )
}

export function MemoryPage(props: MemoryPageProps): ReactNode {
  const { controller, useSnapshot, t } = props
  if (controller === undefined || useSnapshot === undefined || t === undefined) return null
  return <LoadedMemoryPage controller={controller} useSnapshot={useSnapshot} t={t} />
}

function LoadedMemoryPage({
  controller,
  useSnapshot,
  t,
}: {
  controller: ForgeMemoryController
  useSnapshot: NonNullable<MemoryPageProps['useSnapshot']>
  t: Translate
}): ReactNode {
  const state = useSnapshot(value => value)

  useEffect(() => {
    if (controller.store.getSnapshot().status === 'idle') {
      void controller.load()
    }
  }, [controller])

  const tabs = useMemo((): readonly [SegmentedTab<MemoryTab>, ...SegmentedTab<MemoryTab>[]] => [
    { value: 'overview', label: t('tabOverview'), id: 'forge-mem-tab-overview', panelId: 'forge-mem-panel' },
    { value: 'all', label: t('tabAll'), id: 'forge-mem-tab-all', panelId: 'forge-mem-panel' },
    { value: 'decisions', label: t('tabDecisions'), id: 'forge-mem-tab-decisions', panelId: 'forge-mem-panel' },
    { value: 'semantic', label: t('tabSemantic'), id: 'forge-mem-tab-semantic', panelId: 'forge-mem-panel' },
    { value: 'episodes', label: t('tabEpisodes'), id: 'forge-mem-tab-episodes', panelId: 'forge-mem-panel' },
    { value: 'settings', label: t('tabSettings'), id: 'forge-mem-tab-settings', panelId: 'forge-mem-panel' },
  ], [t])

  const handleTabChange = useCallback((next: MemoryTab) => { controller.setTab(next) }, [controller])
  const handleRefresh = useCallback(() => { void controller.load() }, [controller])
  const handleRecheckAll = useCallback(() => { void controller.recheckStale() }, [controller])
  const handleRecheckOne = useCallback((id: string) => { void controller.recheckStale(id) }, [controller])
  const handleMarkReview = useCallback((id: string) => { void controller.markForReview(id) }, [controller])
  const handleOpenAdd = useCallback(() => { controller.openAddModal() }, [controller])
  const handleCloseAdd = useCallback(() => { controller.closeAddModal() }, [controller])
  const handleOpenAll = useCallback(() => { controller.setTab('all') }, [controller])
  const handleOpenSearch = useCallback(() => { controller.setTab('all') }, [controller])
  const handleOpenStale = useCallback(() => { controller.openStaleReview() }, [controller])
  const handleSelectMemory = useCallback((id: string) => { void controller.selectMemory(id) }, [controller])
  const handleCloseDetail = useCallback(() => { void controller.selectMemory(null) }, [controller])
  const handleSearchDraft = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    controller.setSearchDraft(e.target.value)
  }, [controller])
  const handleSearchSubmit = useCallback((e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    void controller.runSearch()
  }, [controller])
  const handleClearSearch = useCallback(() => { controller.clearSearch() }, [controller])
  const handleFilterType = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    controller.updateFilters({ memoryType: e.target.value as MemoryType | 'all' })
  }, [controller])
  const handleFilterValidity = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    controller.updateFilters({ validityStatus: e.target.value as MemoryValidityStatus | 'all' })
  }, [controller])
  const handleFilterSource = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    controller.updateFilters({ sourceType: e.target.value as MemorySourceType | 'all' })
  }, [controller])
  const handleFilterSort = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    controller.updateFilters({ sort: e.target.value as MemorySortOrder })
  }, [controller])
  const handleRequestForget = useCallback((item: MemoryDetailDto | MemoryRecordDto) => {
    controller.requestForget(item)
  }, [controller])
  const handleCancelForget = useCallback(() => { controller.cancelForget() }, [controller])
  const handleConfirmForget = useCallback(() => { void controller.confirmForget() }, [controller])
  const handleRemember = useCallback(async (payload: Parameters<ForgeMemoryController['remember']>[0]) => {
    return await controller.remember(payload)
  }, [controller])
  const handleSaveSettings = useCallback(async (patch: Parameters<ForgeMemoryController['updateSettings']>[0]) => {
    return await controller.updateSettings(patch)
  }, [controller])

  const activeProjectLabel = state.projectRoot !== null
    ? (state.overview?.displayName ?? projectName(state.projectRoot))
    : ''

  const noticeText = state.notice === 'saved' ? t('createSuccess')
    : state.notice === 'dedup' ? t('dedupNotice')
      : state.notice === 'forgotten' ? t('forgetSuccess')
        : state.notice === 'settingsSaved' ? t('settingsSaved')
          : null

  const showDetail = state.selectedMemoryId !== null
  const splitClass = showDetail ? `${styles['splitLayout']} ${styles['splitWithDetail']}` : styles['splitLayout']
  const listToRender: readonly MemoryRecordDto[] =
    state.activeTab === 'all' && state.searchResult !== null
      ? state.searchResult.hits.map(h => h.memory)
      : state.memories

  const traceById = new Map<string, MemoryRetrievalTraceDto>()
  if (state.activeTab === 'all' && state.searchResult !== null) {
    for (const hit of state.searchResult.hits) traceById.set(hit.memory.id, hit.trace)
  }

  return (
    <div className={styles['page']} data-forge-memory-page>
      <header className={styles['header']}>
        <div className={styles['titleBlock']}>
          <h1 className={styles['title']}>{t('title')}</h1>
          <p className={styles['subtitle']}>{t('subtitle')}</p>
          {state.projectRoot !== null && (
            <span className={styles['projectBadge']}>{activeProjectLabel} · {state.projectRoot}</span>
          )}
        </div>
        <div className={styles['headerActions']}>
          <Button variant="outline" size="sm" disabled={state.status === 'loading'} onClick={handleRefresh}>
            {t('refresh')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={state.projectRoot === null || state.busyAction !== null}
            onClick={handleRecheckAll}
          >
            {state.busyAction === 'recheck:all' ? t('rechecking') : t('recheckAll')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={state.projectRoot === null || state.busyAction !== null}
            onClick={handleOpenAdd}
          >
            {t('addMemory')}
          </Button>
        </div>
      </header>

      <div className={styles['tabBar']}>
        <SegmentedTabs
          items={tabs}
          value={state.activeTab}
          onChange={handleTabChange}
          label={t('title')}
          size="sm"
          className={styles['tabs']}
        />
      </div>

      <main className={styles['body']} id="forge-mem-panel" role="tabpanel">
        {state.error !== null && (
          <div className={styles['errorBanner']} role="alert">
            <span>{errorText(state.errorCategory, state.error, t)}</span>
            <Button variant="outline" size="sm" onClick={handleRefresh}>{t('retry')}</Button>
          </div>
        )}

        {noticeText !== null && <div className={styles['noticeBanner']} role="status">{noticeText}</div>}

        {state.addWarnings.length > 0 && (
          <div className={styles['warningBanner']}>
            <span>{t('rejectedEvidencePrefix')} {state.addWarnings.join(' · ')}</span>
          </div>
        )}

        {state.projectRoot === null ? (
          <div className={styles['emptyState']}>
            <h2 className={styles['emptyTitle']}>{t('noProjectTitle')}</h2>
            <p className={styles['emptyBody']}>{t('noProjectBody')}</p>
          </div>
        ) : state.status === 'loading' && state.overview === null ? (
          <div className={styles['emptyState']}>
            <p className={styles['emptyBody']}>{t('loading')}</p>
          </div>
        ) : state.activeTab === 'overview' && state.overview !== null ? (
          <>
            {state.overview.staleCount > 0 && (
              <div className={styles['warningBanner']}>
                <span>{t('staleBanner', { count: state.overview.staleCount })}</span>
                <Button variant="outline" size="sm" onClick={handleOpenStale}>
                  {t('actionReviewStale', { count: state.overview.staleCount })}
                </Button>
              </div>
            )}
            <div className={styles['statGrid']}>
              <div className={styles['statCard']}>
                <span className={styles['statLabel']}>{t('statTotal')}</span>
                <span className={styles['statValue']} data-stat="total">{state.overview.totalCount}</span>
              </div>
              <div className={styles['statCard']}>
                <span className={styles['statLabel']}>{t('statSemantic')}</span>
                <span className={styles['statValue']} data-stat="semantic">{state.overview.semanticCount}</span>
              </div>
              <div className={styles['statCard']}>
                <span className={styles['statLabel']}>{t('statDecisions')}</span>
                <span className={styles['statValue']} data-stat="decision">{state.overview.decisionCount}</span>
              </div>
              <div className={styles['statCard']}>
                <span className={styles['statLabel']}>{t('statEpisodes')}</span>
                <span className={styles['statValue']} data-stat="episode">{state.overview.episodeCount}</span>
              </div>
              <div className={styles['statCard']}>
                <span className={styles['statLabel']}>{t('statValid')}</span>
                <span className={styles['statValue']} data-stat="valid">{state.overview.validCount}</span>
              </div>
              <div className={styles['statCard']}>
                <span className={styles['statLabel']}>{t('statStale')}</span>
                <span className={styles['statValue']} data-stat="stale">{state.overview.staleCount}</span>
              </div>
              <div className={styles['statCard']}>
                <span className={styles['statLabel']}>{t('statNeedsVerification')}</span>
                <span className={styles['statValue']} data-stat="needs-verification">
                  {state.overview.needsVerificationCount}
                </span>
              </div>
              <div className={styles['statCard']}>
                <span className={styles['statLabel']}>{t('statInvalidated')}</span>
                <span className={styles['statValue']} data-stat="invalidated">{state.overview.invalidatedCount}</span>
              </div>
            </div>

            <div className={styles['metaStrip']}>
              <span>
                {t('projectStatus')}:{' '}
                <strong>
                  {state.overview.staleCount > 0 || state.overview.needsVerificationCount > 0
                    ? t('statusNeedsReview')
                    : state.overview.totalCount === 0 ? t('statusEmpty') : t('statusReady')}
                </strong>
              </span>
              <span>{t('lastUpdated')}: {formatDate(state.overview.lastUpdatedAt)}</span>
              <span>{t('lastVerified')}: {formatDate(state.overview.lastVerifiedAt)}</span>
            </div>

            <section className={styles['sectionCard']}>
              <h2 className={styles['sectionTitle']}>{t('quickActions')}</h2>
              <div className={styles['quickActions']}>
                <Button variant="outline" size="sm" onClick={handleOpenSearch}>{t('actionSearch')}</Button>
                <Button variant="primary" size="sm" onClick={handleOpenAdd}>{t('actionAdd')}</Button>
                <Button variant="outline" size="sm" onClick={handleOpenAll}>{t('actionViewAll')}</Button>
                <Button variant="outline" size="sm" onClick={handleOpenStale}>
                  {t('actionReviewStale', { count: state.overview.staleCount })}
                </Button>
              </div>
            </section>

            <section className={styles['sectionCard']}>
              <h2 className={styles['sectionTitle']}>{t('recentActivity')}</h2>
              {state.overview.recentActivity.length === 0 ? (
                <p className={styles['cardSummary']}>{t('noActivity')}</p>
              ) : (
                <div className={styles['activityList']}>
                  {state.overview.recentActivity.map(item => (
                    <ActivityRow key={item.id} item={item} onSelect={handleSelectMemory} t={t} />
                  ))}
                </div>
              )}
            </section>
          </>
        ) : state.activeTab === 'settings' && state.overview !== null ? (
          <SettingsPanel
            key={`${state.overview.settings.projectId}:${state.overview.settings.updatedAt}`}
            settings={state.overview.settings}
            busy={state.busyAction === 'settings'}
            onSave={handleSaveSettings}
            t={t}
          />
        ) : (
          <>
            {state.activeTab === 'all' && (
              <>
                <form className={styles['searchBar']} onSubmit={handleSearchSubmit}>
                  <div className={styles['searchInputWrap']}>
                    <Input
                      value={state.searchDraft}
                      placeholder={t('searchPlaceholder')}
                      aria-label={t('searchPlaceholder')}
                      onChange={handleSearchDraft}
                    />
                  </div>
                  <Button variant="primary" size="sm" type="submit" disabled={state.searchLoading}>
                    {state.searchLoading ? t('searching') : t('searchBtn')}
                  </Button>
                  {state.searchResult !== null && (
                    <Button variant="outline" size="sm" onClick={handleClearSearch}>{t('clearSearch')}</Button>
                  )}
                </form>

                {state.searchResult !== null && (
                  <div className={styles['metaStrip']} data-search-summary>
                    <span>
                      {t('searchSummary', {
                        count: state.searchResult.hits.length,
                        used: state.searchResult.tokenBudgetUsed,
                        limit: state.searchResult.tokenBudgetLimit,
                      })}
                    </span>
                    {state.searchResult.truncated && <Tag tone="warning">{t('searchTruncated')}</Tag>}
                    {state.searchResult.partial && <Tag tone="warning">{t('searchPartial')}</Tag>}
                  </div>
                )}

                <div className={styles['filterRow']}>
                  <label className={styles['filterGroup']}>
                    <span>{t('filterType')}</span>
                    <select className={styles['select']} value={state.filters.memoryType} onChange={handleFilterType}>
                      <option value="all">{t('filterAll')}</option>
                      <option value="semantic">{t('typeSemantic')}</option>
                      <option value="decision">{t('typeDecision')}</option>
                      <option value="episode">{t('typeEpisode')}</option>
                    </select>
                  </label>
                  <label className={styles['filterGroup']}>
                    <span>{t('filterValidity')}</span>
                    <select
                      className={styles['select']}
                      value={state.filters.validityStatus}
                      onChange={handleFilterValidity}
                    >
                      <option value="all">{t('filterAll')}</option>
                      <option value="valid">{t('validityValid')}</option>
                      <option value="stale">{t('validityStale')}</option>
                      <option value="needs_verification">{t('validityNeedsVerification')}</option>
                      <option value="invalidated">{t('validityInvalidated')}</option>
                    </select>
                  </label>
                  <label className={styles['filterGroup']}>
                    <span>{t('filterSource')}</span>
                    <select className={styles['select']} value={state.filters.sourceType} onChange={handleFilterSource}>
                      <option value="all">{t('filterAll')}</option>
                      <option value="file">{t('sourceFile')}</option>
                      <option value="commit">{t('sourceCommit')}</option>
                      <option value="event">{t('sourceEvent')}</option>
                      <option value="user">{t('sourceUser')}</option>
                    </select>
                  </label>
                  <label className={styles['filterGroup']}>
                    <span>{t('filterSort')}</span>
                    <select className={styles['select']} value={state.filters.sort} onChange={handleFilterSort}>
                      <option value="recent">{t('sortRecent')}</option>
                      <option value="oldest">{t('sortOldest')}</option>
                      <option value="confidence_desc">{t('sortConfidenceDesc')}</option>
                      <option value="confidence_asc">{t('sortConfidenceAsc')}</option>
                      <option value="verified_recent">{t('sortVerifiedRecent')}</option>
                    </select>
                  </label>
                </div>
              </>
            )}

            <div className={splitClass}>
              <div className={state.activeTab === 'episodes' ? styles['timeline'] : styles['listCol']}>
                {listToRender.length === 0 ? (
                  <div className={styles['emptyState']}>
                    <p className={styles['emptyBody']}>
                      {state.activeTab === 'all' && state.searchResult !== null
                        ? t('searchNoResults', { query: state.searchQuery })
                        : state.filters.validityStatus === 'stale' && state.activeTab === 'all'
                          ? t('emptyStale')
                          : state.activeTab === 'decisions'
                            ? t('emptyDecisions')
                            : state.activeTab === 'semantic'
                              ? t('emptySemantic')
                              : state.activeTab === 'episodes'
                                ? t('emptyEpisodes')
                                : t('emptyMemories')}
                    </p>
                  </div>
                ) : (
                  listToRender.map(item => (
                    <MemoryCard
                      key={item.id}
                      item={item}
                      selected={state.selectedMemoryId === item.id}
                      projectLabel={activeProjectLabel}
                      trace={traceById.get(item.id)}
                      onSelect={handleSelectMemory}
                      t={t}
                    />
                  ))
                )}
              </div>

              {showDetail && (
                <DetailsPane
                  detail={state.selectedDetail}
                  loading={state.detailLoading}
                  busyAction={state.busyAction}
                  onClose={handleCloseDetail}
                  onRecheck={handleRecheckOne}
                  onMarkReview={handleMarkReview}
                  onRequestForget={handleRequestForget}
                  t={t}
                />
              )}
            </div>
          </>
        )}
      </main>

      <AddMemoryModal
        open={state.showAddModal}
        busy={state.busyAction === 'remember'}
        error={state.addError}
        onClose={handleCloseAdd}
        onSave={handleRemember}
        t={t}
      />

      <Modal
        open={state.confirmForgetTarget !== null}
        onClose={handleCancelForget}
        tone="warning"
        title={t('forgetModalTitle')}
        description={t('forgetModalDesc')}
        closeLabel={t('close')}
        footer={(
          <div className={styles['modalFooter']}>
            <Button
              variant="outline"
              disabled={state.busyAction?.startsWith('forget:') === true}
              onClick={handleCancelForget}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={state.busyAction?.startsWith('forget:') === true}
              onClick={handleConfirmForget}
            >
              {state.busyAction?.startsWith('forget:') === true ? t('forgetting') : t('forgetConfirm')}
            </Button>
          </div>
        )}
      >
        {state.confirmForgetTarget !== null && (
          <div className={styles['formGrid']}>
            {state.forgetError && <div className={styles['errorBanner']}>{state.forgetError}</div>}
            <strong>{state.confirmForgetTarget.title}</strong>
            <span className={styles['monoId']}>{t('memoryId')}: {state.confirmForgetTarget.id}</span>
          </div>
        )}
      </Modal>
    </div>
  )
}

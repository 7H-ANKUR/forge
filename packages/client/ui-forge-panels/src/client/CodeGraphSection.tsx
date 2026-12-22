/** Code Graph Viewer Settings panel — symbols, architecture, dependencies, impact, and indexing jobs. */

import { useSyncExternalStore } from 'react'
import styles from './ForgePanels.module.css'
import type { CodeGraphPanelStore } from './stores.ts'

export interface CodeGraphSectionProps {
  readonly controller: CodeGraphPanelStore
}

export function CodeGraphSection({ controller }: CodeGraphSectionProps) {
  const snap = useSyncExternalStore(
    cb => controller.store.subscribe(cb),
    () => controller.store.getSnapshot(),
  )

  return (
    <section className={styles.section} data-testid="forge-code-graph-panel">
      <div className={styles.header}>
        <h2 className={styles.title}>Code Graph</h2>
        <p className={styles.intro}>
          Inspect repository structure, symbols, dependencies, impact analysis, and live indexing jobs.
        </p>
      </div>

      <div className={styles.panel}>
        <div className={styles.toolbar}>
          <input
            className={styles.input}
            placeholder="Project root directory"
            value={snap.projectRoot}
            onChange={(e) => { controller.setProjectRoot(e.target.value) }}
          />
          <input
            className={styles.input}
            placeholder="Search symbols..."
            value={snap.query}
            onChange={(e) => { controller.setQuery(e.target.value) }}
          />
          <button
            type="button"
            className={`${styles.button} ${styles.buttonAccent}`}
            disabled={snap.loading}
            onClick={() => { void controller.load() }}
          >
            Refresh
          </button>
          <button
            type="button"
            className={styles.button}
            disabled={snap.loading}
            onClick={() => { void controller.startIndex(false) }}
          >
            Index
          </button>
          <button
            type="button"
            className={styles.button}
            disabled={snap.loading}
            onClick={() => { void controller.startIndex(true) }}
          >
            Full Reindex
          </button>
        </div>

        {snap.notice && <div className={styles.notice}>{snap.notice}</div>}
        {snap.error && <div className={styles.error}>{snap.error}</div>}
      </div>

      {snap.architecture && (
        <div className={styles.metricsGrid}>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Files</span>
            <span className={styles.metricValue}>{snap.architecture.fileCount}</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Symbols</span>
            <span className={styles.metricValue}>{snap.architecture.symbolCount}</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Relationships</span>
            <span className={styles.metricValue}>{snap.architecture.relationshipCount}</span>
          </div>
        </div>
      )}

      {snap.jobs.length > 0 && (
        <div className={styles.panel}>
          <div className={styles.rowTitle}>Indexing Jobs</div>
          <div className={styles.list}>
            {snap.jobs.slice(0, 5).map(job => (
              <div key={job.jobId} className={styles.panelRow}>
                <span className={styles.meta}>
                  {job.jobId} — {job.status} ({job.phase})
                </span>
                {(job.status === 'running' || job.status === 'queued') && (
                  <button
                    type="button"
                    className={styles.button}
                    onClick={() => { void controller.cancelJob(job.jobId) }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className={styles.panel}>
        <div className={styles.rowTitle}>Symbols ({snap.symbols.length})</div>
        {snap.symbols.length === 0 ? (
          <div className={styles.meta}>No symbols loaded. Enter a project root and click Refresh or Index.</div>
        ) : (
          <div className={styles.list}>
            {snap.symbols.map(sym => (
              <div key={sym.id} className={styles.panelRow}>
                <div>
                  <span className={styles.rowTitle}>{sym.name}</span>{' '}
                  <span className={styles.chip}>{sym.symbolType}</span>{' '}
                  {sym.isExported && <span className={`${styles.chip} ${styles.chipAccent}`}>export</span>}
                  <div className={styles.meta}>{sym.relativePath}:{sym.startLine}</div>
                </div>
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => { void controller.inspectTarget(sym.qualifiedName || sym.name) }}
                >
                  Deps &amp; Impact
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {(snap.deps || snap.impact) && (
        <div className={styles.panel}>
          <div className={styles.rowTitle}>Target Analysis: {snap.selectedTarget}</div>
          {snap.deps && (
            <div className={styles.meta}>
              Dependencies: {snap.deps.dependencies.length} internal, {snap.deps.externalModules.length} external
            </div>
          )}
          {snap.impact && (
            <div className={styles.meta}>
              Affected files: {snap.impact.affectedFiles.length} | Affected tests: {snap.impact.affectedTests.length}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

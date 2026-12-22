/** Memory Inspector Settings panel — search, evidence, categories, staleness, and forget controls. */

import { useSyncExternalStore } from 'react'
import styles from './ForgePanels.module.css'
import type { MemoryPanelStore } from './stores.ts'

export interface MemorySectionProps {
  readonly controller: MemoryPanelStore
}

export function MemorySection({ controller }: MemorySectionProps) {
  const snap = useSyncExternalStore(
    cb => controller.store.subscribe(cb),
    () => controller.store.getSnapshot(),
  )

  return (
    <section className={styles.section} data-testid="forge-memory-panel">
      <div className={styles.header}>
        <h2 className={styles.title}>Project Memory</h2>
        <p className={styles.intro}>
          Search evidence-backed memories, inspect provenance, detect stale entries, and forget outdated facts.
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
            placeholder="Search memories..."
            value={snap.query}
            onChange={(e) => { controller.setQuery(e.target.value) }}
          />
          <button
            type="button"
            className={`${styles.button} ${styles.buttonAccent}`}
            disabled={snap.loading}
            onClick={() => { void controller.load() }}
          >
            Search
          </button>
          <button
            type="button"
            className={styles.button}
            disabled={snap.loading}
            onClick={() => { void controller.reconcile() }}
          >
            Reconcile
          </button>
        </div>

        <div className={styles.toolbar}>
          {(['all', 'semantic', 'decision', 'episodic'] as const).map(cat => (
            <button
              key={cat}
              type="button"
              className={`${styles.button} ${snap.category === cat ? styles.buttonAccent : ''}`}
              onClick={() => {
                controller.setCategory(cat)
                void controller.load()
              }}
            >
              {cat}
            </button>
          ))}
          <label className={styles.meta}>
            <input
              type="checkbox"
              checked={snap.includeStale}
              onChange={(e) => {
                controller.setIncludeStale(e.target.checked)
                void controller.load()
              }}
            />{' '}
            Show stale
          </label>
        </div>

        {snap.notice && <div className={styles.notice}>{snap.notice}</div>}
        {snap.error && <div className={styles.error}>{snap.error}</div>}
      </div>

      {snap.stats && (
        <div className={styles.metricsGrid}>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Active</span>
            <span className={styles.metricValue}>{snap.stats.memory.activeEntries}</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Stale</span>
            <span className={styles.metricValue}>{snap.stats.memory.staleEntries}</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Invalidated</span>
            <span className={styles.metricValue}>{snap.stats.memory.invalidatedEntries}</span>
          </div>
        </div>
      )}

      <div className={styles.list}>
        {snap.items.length === 0 ? (
          <div className={styles.panel}>
            <div className={styles.meta}>No matching memories found.</div>
          </div>
        ) : (
          snap.items.map(item => (
            <div key={item.id} className={styles.rowCard}>
              <div className={styles.panelRow}>
                <div>
                  <span className={styles.rowTitle}>{item.title}</span>{' '}
                  <span className={styles.chip}>{item.category}</span>{' '}
                  <span className={`${styles.chip} ${item.validityStatus !== 'active' ? styles.chipAccent : ''}`}>
                    {item.validityStatus}
                  </span>{' '}
                  <span className={styles.chip}>conf {item.confidence.toFixed(2)}</span>
                </div>
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => { void controller.forget(item.id, 'invalidate') }}
                >
                  Forget
                </button>
              </div>
              <div className={styles.meta}>{item.summary ?? item.content}</div>
              {item.evidence.map((ev, idx) => (
                <div key={`${item.id}-${idx}`} className={styles.meta}>
                  Evidence [{ev.sourceType}] {ev.sourceRef}{ev.excerpt ? `: “${ev.excerpt}”` : ''}
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </section>
  )
}

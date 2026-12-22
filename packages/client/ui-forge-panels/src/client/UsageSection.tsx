/** Usage Dashboard Settings panel — token consumption, provider breakdown, INR spend, and budgets. */

import { useSyncExternalStore } from 'react'
import styles from './ForgePanels.module.css'
import type { UsagePanelStore } from './stores.ts'

export interface UsageSectionProps {
  readonly controller: UsagePanelStore
}

export function UsageSection({ controller }: UsageSectionProps) {
  const snap = useSyncExternalStore(
    cb => controller.store.subscribe(cb),
    () => controller.store.getSnapshot(),
  )

  return (
    <section className={styles.section} data-testid="forge-usage-panel">
      <div className={styles.header}>
        <h2 className={styles.title}>Usage &amp; INR Budgets</h2>
        <p className={styles.intro}>
          Track token consumption, measured vs estimated INR costs, provider breakdown, and spending limits.
        </p>
      </div>

      <div className={styles.panel}>
        <div className={styles.toolbar}>
          <input
            className={styles.input}
            placeholder="Optional project filter"
            value={snap.projectId}
            onChange={(e) => { controller.setProjectId(e.target.value) }}
          />
          <button
            type="button"
            className={`${styles.button} ${styles.buttonAccent}`}
            disabled={snap.loading}
            onClick={() => { void controller.load() }}
          >
            Refresh
          </button>
        </div>

        <div className={styles.toolbar}>
          <input
            className={styles.input}
            placeholder="Daily limit (INR)"
            value={snap.dailyLimitInput}
            onChange={(e) => { controller.setDailyLimitInput(e.target.value) }}
          />
          <input
            className={styles.input}
            placeholder="Project limit (INR)"
            value={snap.projectLimitInput}
            onChange={(e) => { controller.setProjectLimitInput(e.target.value) }}
          />
          <button
            type="button"
            className={styles.button}
            onClick={() => { void controller.saveBudgets() }}
          >
            Save Budgets
          </button>
        </div>

        {snap.notice && <div className={styles.notice}>{snap.notice}</div>}
        {snap.error && <div className={styles.error}>{snap.error}</div>}
      </div>

      {snap.summary && (
        <div className={styles.metricsGrid}>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Requests</span>
            <span className={styles.metricValue}>{snap.summary.totalRequests}</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Total Tokens</span>
            <span className={styles.metricValue}>{snap.summary.totalTokens}</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Total INR</span>
            <span className={styles.metricValue}>₹{snap.summary.totalCostInr.toFixed(2)}</span>
          </div>
          <div className={styles.metricCard}>
            <span className={styles.metricLabel}>Est. / Meas. INR</span>
            <span className={styles.metricValue}>
              ₹{snap.summary.estimatedCostInr.toFixed(2)} / ₹{snap.summary.measuredCostInr.toFixed(2)}
            </span>
          </div>
        </div>
      )}

      {snap.budgetCheck && snap.budgetCheck.statuses.length > 0 && (
        <div className={styles.panel}>
          <div className={styles.rowTitle}>Budget Thresholds</div>
          <div className={styles.list}>
            {snap.budgetCheck.statuses.map((b) => {
              const pct = Math.min(100, Math.round(b.ratio * 100))
              return (
                <div key={`${b.scope}-${b.scopeKey}`}>
                  <div className={styles.panelRow}>
                    <span className={styles.meta}>
                      {b.scope} ({b.scopeKey}): ₹{b.spentInr.toFixed(2)} / ₹{b.limitInr.toFixed(2)} ({pct}%)
                    </span>
                    <span className={`${styles.chip} ${b.state !== 'ok' ? styles.chipAccent : ''}`}>{b.state}</span>
                  </div>
                  <div className={styles.progressTrack}>
                    <div className={styles.progressFill} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className={styles.panel}>
        <div className={styles.rowTitle}>Recent Usage ({snap.entries.length})</div>
        {snap.entries.length === 0 ? (
          <div className={styles.meta}>No usage records loaded.</div>
        ) : (
          <div className={styles.list}>
            {snap.entries.map(e => (
              <div key={e.requestKey} className={styles.panelRow}>
                <span className={styles.meta}>
                  {e.provider} / {e.model} — {e.totalTokens ?? 0} tok ({e.costOrigin})
                </span>
                <span className={styles.chip}>
                  {e.costInr !== null ? `₹${e.costInr.toFixed(4)}` : 'unpriced'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

/** MCP Manager Settings panel — templates, configured servers, connection status, presets, and permissions. */

import { useSyncExternalStore } from 'react'
import styles from './ForgePanels.module.css'
import type { McpPanelStore } from './stores.ts'

export interface McpSectionProps {
  readonly controller: McpPanelStore
}

export function McpSection({ controller }: McpSectionProps) {
  const snap = useSyncExternalStore(
    cb => controller.store.subscribe(cb),
    () => controller.store.getSnapshot(),
  )

  return (
    <section className={styles.section} data-testid="forge-mcp-panel">
      <div className={styles.header}>
        <h2 className={styles.title}>MCP Manager</h2>
        <p className={styles.intro}>
          Discover server templates, manage per-project presets, inspect connection health, and control permissions.
        </p>
      </div>

      <div className={styles.panel}>
        <div className={styles.toolbar}>
          <input
            className={styles.input}
            placeholder="Project key (preset scope)"
            value={snap.projectKey}
            onChange={(e) => { controller.setProjectKey(e.target.value) }}
          />
          <input
            className={styles.input}
            placeholder="Search templates..."
            value={snap.templateQuery}
            onChange={(e) => { controller.setTemplateQuery(e.target.value) }}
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
        {snap.notice && <div className={styles.notice}>{snap.notice}</div>}
        {snap.error && <div className={styles.error}>{snap.error}</div>}
      </div>

      <div className={styles.panel}>
        <div className={styles.rowTitle}>Configured Servers ({snap.servers.length})</div>
        {snap.servers.length === 0 ? (
          <div className={styles.meta}>No MCP servers configured for project &ldquo;{snap.projectKey}&rdquo;.</div>
        ) : (
          <div className={styles.list}>
            {snap.servers.map((srv) => {
              const health = snap.healthByKey[srv.scopedName]
              return (
                <div key={srv.scopedName} className={styles.rowCard}>
                  <div className={styles.panelRow}>
                    <div>
                      <span className={styles.rowTitle}>{srv.serverName}</span>{' '}
                      <span className={styles.chip}>{srv.transport}</span>{' '}
                      <span className={`${styles.chip} ${srv.permissionLevel === 'privileged' ? styles.chipAccent : ''}`}>
                        {srv.permissionLevel}
                      </span>{' '}
                      <span className={styles.chip}>{srv.status.state}</span>
                    </div>
                    <div className={styles.toolbar}>
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => { void controller.toggleServer(srv.projectKey, srv.serverName, !srv.enabled) }}
                      >
                        {srv.enabled ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => { void controller.checkHealth(srv.projectKey, srv.serverName) }}
                      >
                        Health
                      </button>
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => { void controller.removeServer(srv.projectKey, srv.serverName) }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                  {health && (
                    <div className={styles.meta}>
                      Probe: {health.ok ? `OK (${health.toolNames.length} tools)` : `Failed: ${health.error ?? 'unknown'}`}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className={styles.panel}>
        <div className={styles.rowTitle}>Templates ({snap.templates.length})</div>
        <div className={styles.list}>
          {snap.templates.map(tpl => (
            <div key={tpl.id} className={styles.panelRow}>
              <div>
                <span className={styles.rowTitle}>{tpl.displayName}</span>{' '}
                <span className={styles.chip}>{tpl.transport}</span>{' '}
                <span className={`${styles.chip} ${tpl.permissionLevel === 'privileged' ? styles.chipAccent : ''}`}>
                  {tpl.permissionLevel}
                </span>
                <div className={styles.meta}>{tpl.description}</div>
              </div>
              <button
                type="button"
                className={styles.button}
                onClick={() => { void controller.install(tpl.id, true) }}
              >
                Install
              </button>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

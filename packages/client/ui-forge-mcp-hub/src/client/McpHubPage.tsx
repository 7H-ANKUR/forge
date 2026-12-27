import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from 'react'
import { Button, Input, SegmentedTabs, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SegmentedTab, TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  CustomMcpServerInputDto,
  McpCatalogItemDto,
  McpCategory,
  McpConnectedServerDto,
  McpListingState,
  McpToolPermissionDto,
  McpTransportKind,
} from '@deepseek-ai/dsh-api-remotes/client'
import type { en } from './locales.ts'
import type { ForgeMcpHubController, McpHubTab } from './store.ts'
import styles from './McpHubPage.module.css'

export interface McpHubPageInjected {
  controller: ForgeMcpHubController
  hooks: { snapshot: ForgeMcpHubController['store'] }
  t: (key: keyof typeof en, params?: Record<string, string | number>) => string
}

export type McpHubPageProps = Partial<InjectFace<McpHubPageInjected>>
type Translate = McpHubPageInjected['t']

function parseKeyValues(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/u)) {
    const idx = line.indexOf('=')
    if (idx <= 0) continue
    const k = line.slice(0, idx).trim()
    const v = line.slice(idx + 1).trim()
    if (k) out[k] = v
  }
  return out
}

function stateTone(state: McpListingState): TagTone {
  switch (state) {
    case 'connected': return 'success'
    case 'failed': return 'danger'
    case 'needs_auth': return 'warning'
    default: return 'neutral'
  }
}

function stateText(state: McpListingState, t: Translate): string {
  switch (state) {
    case 'connected': return t('stateConnected')
    case 'installed': return t('stateInstalled')
    case 'needs_auth': return t('stateNeedsAuth')
    case 'failed': return t('stateFailed')
    case 'disabled': return t('stateDisabled')
    case 'disconnected': return t('stateDisconnected')
    default: return t('stateAvailable')
  }
}

function CatalogCard({
  item,
  onConfigure,
  t,
}: {
  item: McpCatalogItemDto
  onConfigure: (item: McpCatalogItemDto) => void
  t: Translate
}): ReactNode {
  const handleClick = useCallback(() => { onConfigure(item) }, [item, onConfigure])
  const trustLabel = item.trustLevel === 'verified' ? t('trustVerified')
    : item.trustLevel === 'community' ? t('trustCommunity')
      : t('trustUnverified')
  return (
    <div className={styles['card']} data-mcp-catalog-item={item.serverName}>
      <div className={styles['rowBetween']}>
        <strong>{item.displayName}</strong>
        <Tag tone={stateTone(item.listingState)}>{stateText(item.listingState, t)}</Tag>
      </div>
      <div className={styles['badgeRow']}>
        <Tag tone={item.trustLevel === 'verified' ? 'success' : 'outline'}>{trustLabel}</Tag>
        <Tag tone="neutral">{item.transport}</Tag>
        <Tag tone="neutral">{item.authType}</Tag>
      </div>
      <p className={styles['muted']}>{item.description}</p>
      <div className={styles['mono']}>{item.installMethod}</div>
      <div>
        <Button variant="outline" size="sm" onClick={handleClick}>{t('configureConnect')}</Button>
      </div>
    </div>
  )
}

function ConnectedCard({
  server,
  busy,
  onProbe,
  onRestart,
  onDisconnect,
  onRemove,
  t,
}: {
  server: McpConnectedServerDto
  busy: string | null
  onProbe: (name: string) => void
  onRestart: (name: string) => void
  onDisconnect: (name: string) => void
  onRemove: (name: string) => void
  t: Translate
}): ReactNode {
  const handleProbe = useCallback(() => { onProbe(server.name) }, [onProbe, server.name])
  const handleRestart = useCallback(() => { onRestart(server.name) }, [onRestart, server.name])
  const handleDisconnect = useCallback(() => { onDisconnect(server.name) }, [onDisconnect, server.name])
  const handleRemove = useCallback(() => { onRemove(server.name) }, [onRemove, server.name])
  return (
    <div className={styles['card']} data-mcp-connected={server.name}>
      <div className={styles['rowBetween']}>
        <strong>{server.name}</strong>
        <div className={styles['badgeRow']}>
          <Tag tone={server.state === 'connected' ? 'success' : server.state === 'failed' ? 'danger' : 'warning'}>
            {server.state}
          </Tag>
          <Tag tone="neutral">{t('toolsCount', { count: server.toolCount })}</Tag>
        </div>
      </div>
      <div className={styles['mono']}>{server.transport} · scope: {server.scope}</div>
      {server.lastError && <p className={styles['muted']}>{server.lastError}</p>}
      <div className={styles['badgeRow']}>
        <Button variant="outline" size="sm" disabled={busy !== null} onClick={handleProbe}>{t('testConnection')}</Button>
        <Button variant="outline" size="sm" disabled={busy !== null} onClick={handleRestart}>{t('restart')}</Button>
        {server.scope === 'custom' && (
          <>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={handleDisconnect}>{t('disconnect')}</Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={handleRemove}>{t('remove')}</Button>
          </>
        )}
      </div>
    </div>
  )
}

function CustomServerForm({
  seed,
  busy,
  onSave,
  t,
}: {
  seed: McpCatalogItemDto | null
  busy: boolean
  onSave: (input: CustomMcpServerInputDto) => Promise<boolean>
  t: Translate
}): ReactNode {
  const [jsonMode, setJsonMode] = useState(false)
  const [serverName, setServerName] = useState(seed?.serverName ?? '')
  const [description, setDescription] = useState(seed?.description ?? '')
  const [transport, setTransport] = useState<McpTransportKind>(seed?.transport ?? 'streamable-http')
  const [command, setCommand] = useState(seed?.defaultCommand ?? '')
  const [argsText, setArgsText] = useState((seed?.defaultArgs ?? []).join(' '))
  const [url, setUrl] = useState(seed?.defaultUrl ?? '')
  const [envText, setEnvText] = useState(
    seed?.requiredConfigFields.filter(f => f !== 'url' && f !== 'directory').map(k => `${k}=\${credential:${k}}`).join('\n') ?? '',
  )
  const [headersText, setHeadersText] = useState('')
  const [approvedLocal, setApprovedLocal] = useState(false)
  const [rawJson, setRawJson] = useState('{\n  "serverName": "my-mcp",\n  "transport": "streamable-http",\n  "url": "https://example.com/mcp"\n}')
  const [localError, setLocalError] = useState<string | null>(null)

  const handleToggleJson = useCallback(() => { setJsonMode(v => !v); setLocalError(null) }, [])
  const handleName = useCallback((e: ChangeEvent<HTMLInputElement>) => { setServerName(e.target.value) }, [])
  const handleDesc = useCallback((e: ChangeEvent<HTMLInputElement>) => { setDescription(e.target.value) }, [])
  const handleTransport = useCallback((e: ChangeEvent<HTMLSelectElement>) => { setTransport(e.target.value as McpTransportKind) }, [])
  const handleCommand = useCallback((e: ChangeEvent<HTMLInputElement>) => { setCommand(e.target.value) }, [])
  const handleArgs = useCallback((e: ChangeEvent<HTMLInputElement>) => { setArgsText(e.target.value) }, [])
  const handleUrl = useCallback((e: ChangeEvent<HTMLInputElement>) => { setUrl(e.target.value) }, [])
  const handleEnv = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => { setEnvText(e.target.value) }, [])
  const handleHeaders = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => { setHeadersText(e.target.value) }, [])
  const handleApprove = useCallback((e: ChangeEvent<HTMLInputElement>) => { setApprovedLocal(e.target.checked) }, [])
  const handleRawJson = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => { setRawJson(e.target.value) }, [])

  const handleSubmit = useCallback(() => {
    setLocalError(null)
    if (jsonMode) {
      try {
        const parsed = JSON.parse(rawJson) as CustomMcpServerInputDto
        void onSave({ ...parsed, approvedLocalCommand: approvedLocal || parsed.approvedLocalCommand === true })
      } catch (_err: unknown) {
        setLocalError(t('invalidJson'))
      }
      return
    }
    const payload: CustomMcpServerInputDto = {
      serverName: serverName.trim(),
      description: description.trim(),
      transport,
      ...(transport === 'stdio'
        ? {
          command: command.trim(),
          args: argsText.trim() ? argsText.trim().split(/\s+/u) : [],
          env: parseKeyValues(envText),
          approvedLocalCommand: approvedLocal,
        }
        : {
          url: url.trim(),
          headers: parseKeyValues(headersText),
        }),
    }
    void onSave(payload)
  }, [approvedLocal, argsText, command, description, envText, headersText, jsonMode, onSave, rawJson, serverName, t, transport, url])

  return (
    <div className={styles['card']}>
      <div className={styles['rowBetween']}>
        <strong>{t('customTitle')}</strong>
        <Button variant="outline" size="sm" onClick={handleToggleJson}>
          {jsonMode ? t('modeForm') : t('modeJson')}
        </Button>
      </div>
      <p className={styles['muted']}>{t('customHint')}</p>
      {localError && <div className={styles['errorBanner']}>{localError}</div>}

      {jsonMode ? (
        <textarea className={styles['textarea']} value={rawJson} onChange={handleRawJson} />
      ) : (
        <div className={styles['formGrid']}>
          <label className={styles['field']}>
            <span>{t('serverNameLabel')}</span>
            <Input value={serverName} onChange={handleName} />
          </label>
          <label className={styles['field']}>
            <span>{t('descriptionLabel')}</span>
            <Input value={description} onChange={handleDesc} />
          </label>
          <label className={styles['field']}>
            <span>{t('transportLabel')}</span>
            <select className={styles['select']} value={transport} onChange={handleTransport}>
              <option value="streamable-http">streamable-http</option>
              <option value="stdio">stdio</option>
            </select>
          </label>
          {transport === 'stdio' ? (
            <>
              <label className={styles['field']}>
                <span>{t('commandLabel')}</span>
                <Input value={command} placeholder="npx" onChange={handleCommand} />
              </label>
              <label className={styles['field']}>
                <span>{t('argsLabel')}</span>
                <Input value={argsText} placeholder="-y @modelcontextprotocol/server-github" onChange={handleArgs} />
              </label>
              <label className={styles['field']}>
                <span>{t('envLabel')}</span>
                <textarea className={styles['textarea']} value={envText} onChange={handleEnv} />
              </label>
            </>
          ) : (
            <>
              <label className={styles['field']}>
                <span>{t('urlLabel')}</span>
                <Input value={url} placeholder="https://mcp.example.com/mcp" onChange={handleUrl} />
              </label>
              <label className={styles['field']}>
                <span>{t('headersLabel')}</span>
                <textarea className={styles['textarea']} value={headersText} onChange={handleHeaders} />
              </label>
            </>
          )}
        </div>
      )}

      {(transport === 'stdio' || jsonMode) && (
        <label className={styles['checkboxRow']}>
          <input type="checkbox" checked={approvedLocal} onChange={handleApprove} />
          <span>{t('stdioApprovalLabel')}</span>
        </label>
      )}
      <div>
        <Button variant="primary" size="sm" disabled={busy} onClick={handleSubmit}>{t('addServerBtn')}</Button>
      </div>
    </div>
  )
}

function PermissionRow({
  perm,
  onUpdate,
  t,
}: {
  perm: McpToolPermissionDto
  onUpdate: (input: { serverName: string; toolName: string; enabled?: boolean; requireApproval?: boolean }) => void
  t: Translate
}): ReactNode {
  const handleEnabled = useCallback((next: boolean) => {
    onUpdate({ serverName: perm.serverName, toolName: perm.toolName, enabled: next })
  }, [onUpdate, perm.serverName, perm.toolName])
  const handleApproval = useCallback((next: boolean) => {
    onUpdate({ serverName: perm.serverName, toolName: perm.toolName, requireApproval: next })
  }, [onUpdate, perm.serverName, perm.toolName])

  return (
    <tr>
      <td className={styles['mono']}>{perm.serverName}/{perm.toolName}</td>
      <td><Tag tone={perm.riskLevel === 'destructive' ? 'danger' : perm.riskLevel === 'write' ? 'warning' : 'success'}>{perm.riskLevel}</Tag></td>
      <td><Switch checked={perm.enabled} onChange={handleEnabled} label={`${perm.toolName} ${t('toolEnabled')}`} /></td>
      <td><Switch checked={perm.requireApproval} onChange={handleApproval} label={`${perm.toolName} ${t('requireApproval')}`} /></td>
    </tr>
  )
}

export function McpHubPage(props: McpHubPageProps): ReactNode {
  const { controller, useSnapshot, t } = props
  if (controller === undefined || useSnapshot === undefined || t === undefined) return null
  return <LoadedMcpHubPage controller={controller} useSnapshot={useSnapshot} t={t} />
}

function LoadedMcpHubPage({
  controller,
  useSnapshot,
  t,
}: {
  controller: ForgeMcpHubController
  useSnapshot: NonNullable<McpHubPageProps['useSnapshot']>
  t: Translate
}): ReactNode {
  const state = useSnapshot(v => v)

  useEffect(() => {
    if (controller.store.getSnapshot().status === 'idle') {
      void controller.load()
    }
  }, [controller])

  const tabs = useMemo((): readonly [SegmentedTab<McpHubTab>, ...SegmentedTab<McpHubTab>[]] => [
    { value: 'discover', label: t('tabDiscover'), id: 'forge-mcp-discover', panelId: 'forge-mcp-panel' },
    { value: 'connected', label: t('tabConnected'), id: 'forge-mcp-connected', panelId: 'forge-mcp-panel' },
    { value: 'custom', label: t('tabCustom'), id: 'forge-mcp-custom', panelId: 'forge-mcp-panel' },
    { value: 'permissions', label: t('tabPermissions'), id: 'forge-mcp-permissions', panelId: 'forge-mcp-panel' },
    { value: 'activity', label: t('tabActivity'), id: 'forge-mcp-activity', panelId: 'forge-mcp-panel' },
  ], [t])

  const handleTab = useCallback((next: McpHubTab) => { controller.setTab(next) }, [controller])
  const handleRefresh = useCallback(() => { void controller.load() }, [controller])
  const handleRegistry = useCallback(() => { void controller.refreshRegistry() }, [controller])
  const handleSearch = useCallback((e: ChangeEvent<HTMLInputElement>) => { controller.setSearch(e.target.value) }, [controller])
  const handleCategory = useCallback((e: ChangeEvent<HTMLSelectElement>) => {
    controller.setCategory(e.target.value as McpCategory | 'all')
  }, [controller])
  const handleConfigure = useCallback((item: McpCatalogItemDto) => { controller.configureFromCatalog(item) }, [controller])
  const handleAddCustom = useCallback(async (input: CustomMcpServerInputDto) => {
    return await controller.addCustomServer(input)
  }, [controller])
  const handleProbe = useCallback((name: string) => { void controller.probeServer(name) }, [controller])
  const handleRestart = useCallback((name: string) => { void controller.restartServer(name) }, [controller])
  const handleDisconnect = useCallback((name: string) => { void controller.disconnectServer(name) }, [controller])
  const handleRemove = useCallback((name: string) => { void controller.removeCustomServer(name) }, [controller])
  const handlePerm = useCallback((input: { serverName: string; toolName: string; enabled?: boolean; requireApproval?: boolean }) => {
    void controller.setToolPermission(input)
  }, [controller])

  const noticeText = state.notice === 'serverAdded' ? t('serverAdded')
    : state.notice?.startsWith('registry:') ? (() => {
      const parts = state.notice.split(':')
      return t('registryRefreshed', { count: parts[1] ?? '0', rejected: parts[2] ?? '0' })
    })()
      : state.notice

  return (
    <div className={styles['page']} data-forge-mcp-hub>
      <header className={styles['header']}>
        <div className={styles['titleBlock']}>
          <h1 className={styles['title']}>{t('title')}</h1>
          <p className={styles['subtitle']}>{t('subtitle')}</p>
        </div>
        <div className={styles['headerActions']}>
          <Button variant="outline" size="sm" disabled={state.busyAction !== null} onClick={handleRegistry}>
            {state.busyAction === 'registry' ? t('refreshing') : t('refreshRegistry')}
          </Button>
          <Button variant="outline" size="sm" disabled={state.status === 'loading'} onClick={handleRefresh}>
            {t('refresh')}
          </Button>
        </div>
      </header>
      <div className={styles['tabBar']}>
        <SegmentedTabs items={tabs} value={state.activeTab} onChange={handleTab} label={t('title')} size="sm" className={styles['tabs']} />
      </div>
      <main className={styles['body']} id="forge-mcp-panel" role="tabpanel">
        {state.error && (
          <div className={styles['errorBanner']} role="alert">
            <span>{state.error}</span>
            <Button variant="outline" size="sm" onClick={handleRefresh}>{t('retry')}</Button>
          </div>
        )}
        {noticeText && <div className={styles['noticeBanner']} role="status">{noticeText}</div>}
        {state.status === 'loading' && !state.overview && <p className={styles['muted']}>{t('loading')}</p>}

        {state.activeTab === 'discover' && (
          <>
            <div className={styles['inlineForm']}>
              <div className={styles['grow']}>
                <Input
                  value={state.searchQuery}
                  placeholder={t('searchPlaceholder')}
                  aria-label={t('searchPlaceholder')}
                  onChange={handleSearch}
                />
              </div>
              <select className={styles['select']} value={state.selectedCategory} onChange={handleCategory}>
                <option value="all">{t('catAll')}</option>
                <option value="source_control">{t('catSourceControl')}</option>
                <option value="databases">{t('catDatabases')}</option>
                <option value="browser_web">{t('catBrowserWeb')}</option>
                <option value="productivity">{t('catProductivity')}</option>
                <option value="cloud_infra">{t('catCloudInfra')}</option>
                <option value="dev_env">{t('catDevEnv')}</option>
                <option value="other">{t('catOther')}</option>
              </select>
            </div>
            {state.catalogue.length === 0 ? (
              <p className={styles['muted']}>{t('noCatalogMatch')}</p>
            ) : (
              <div className={styles['grid']}>
                {state.catalogue.map(item => (
                  <CatalogCard key={item.id} item={item} onConfigure={handleConfigure} t={t} />
                ))}
              </div>
            )}
          </>
        )}

        {state.activeTab === 'connected' && (
          state.connected.length === 0 ? (
            <p className={styles['muted']}>{t('connectedEmpty')}</p>
          ) : (
            <div className={styles['grid']}>
              {state.connected.map(server => (
                <ConnectedCard
                  key={server.name}
                  server={server}
                  busy={state.busyAction}
                  onProbe={handleProbe}
                  onRestart={handleRestart}
                  onDisconnect={handleDisconnect}
                  onRemove={handleRemove}
                  t={t}
                />
              ))}
            </div>
          )
        )}

        {state.activeTab === 'custom' && (
          <CustomServerForm
            key={state.draftFromCatalog?.id ?? 'blank'}
            seed={state.draftFromCatalog}
            busy={state.busyAction === 'addCustom'}
            onSave={handleAddCustom}
            t={t}
          />
        )}

        {state.activeTab === 'permissions' && (
          state.permissions.length === 0 ? (
            <p className={styles['muted']}>{t('permissionsEmpty')}</p>
          ) : (
            <div className={styles['card']}>
              <table className={styles['table']}>
                <thead>
                  <tr>
                    <th>Tool</th>
                    <th>Risk</th>
                    <th>{t('toolEnabled')}</th>
                    <th>{t('requireApproval')}</th>
                  </tr>
                </thead>
                <tbody>
                  {state.permissions.map(perm => (
                    <PermissionRow
                      key={`${perm.serverName}/${perm.toolName}`}
                      perm={perm}
                      onUpdate={handlePerm}
                      t={t}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {state.activeTab === 'activity' && (
          state.activity.length === 0 ? (
            <p className={styles['muted']}>{t('activityEmpty')}</p>
          ) : (
            <div className={styles['card']}>
              {state.activity.map(act => (
                <div key={act.id} className={styles['rowBetween']}>
                  <div className={styles['badgeRow']}>
                    <Tag tone={act.level === 'error' ? 'danger' : act.level === 'warn' ? 'warning' : 'neutral'}>
                      {act.action}
                    </Tag>
                    <span>{act.summary}</span>
                  </div>
                  <span className={styles['mono']}>{new Date(act.timestamp).toISOString().slice(0, 16).replace('T', ' ')}</span>
                </div>
              ))}
            </div>
          )
        )}
      </main>
    </div>
  )
}

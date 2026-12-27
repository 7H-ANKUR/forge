import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from 'react'
import { Button, Input, SegmentedTabs, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  BudgetAction,
  LocalDiscoveryResultDto,
  LocalRuntimeDescriptorDto,
  LocalRuntimeKind,
  ModelBudgetConfigDto,
  ModelProfileDto,
  ModelRoutingConfigDto,
  ModelRoutingMode,
} from '@deepseek-ai/dsh-api-remotes/client'
import type { en } from './locales.ts'
import type { ForgeModelHubController, ModelHubTab } from './store.ts'
import styles from './ModelHubPage.module.css'

export interface ModelHubPageInjected {
  controller: ForgeModelHubController
  hooks: { snapshot: ForgeModelHubController['store'] }
  t: (key: keyof typeof en, params?: Record<string, string | number>) => string
}

export type ModelHubPageProps = Partial<InjectFace<ModelHubPageInjected>>
type Translate = ModelHubPageInjected['t']

function LocalRuntimeCard({
  runtime,
  discovery,
  probing,
  onDiscover,
  t,
}: {
  runtime: LocalRuntimeDescriptorDto
  discovery: LocalDiscoveryResultDto | undefined
  probing: boolean
  onDiscover: (kind: LocalRuntimeKind, endpoint: string) => void
  t: Translate
}): ReactNode {
  const [endpoint, setEndpoint] = useState(runtime.defaultEndpoint)
  const handleChange = useCallback((e: ChangeEvent<HTMLInputElement>) => { setEndpoint(e.target.value) }, [])
  const handleProbe = useCallback(() => { onDiscover(runtime.kind, endpoint) }, [endpoint, onDiscover, runtime.kind])

  return (
    <div className={styles['card']} data-local-runtime={runtime.kind}>
      <div className={styles['rowBetween']}>
        <strong>{runtime.displayName}</strong>
        <div className={styles['badgeRow']}>
          {discovery && (
            <Tag tone={discovery.reachable ? 'success' : 'warning'}>
              {discovery.reachable ? t('reachableBadge') : t('unreachableBadge')}
            </Tag>
          )}
          {discovery?.insecureHttpWarning && <Tag tone="warning">{t('insecureHttpBadge')}</Tag>}
        </div>
      </div>
      <p className={styles['muted']}>{runtime.description}</p>
      <div className={styles['inlineForm']}>
        <div className={styles['grow']}>
          <Input value={endpoint} aria-label={t('endpointLabel')} onChange={handleChange} />
        </div>
        <Button variant="outline" size="sm" disabled={probing} onClick={handleProbe}>
          {probing ? t('discovering') : t('discoverBtn')}
        </Button>
      </div>
      {discovery?.error && <p className={styles['muted']}>{discovery.error}</p>}
      {discovery?.reachable && (
        discovery.models.length === 0
          ? <p className={styles['muted']}>{t('noModelsFound')}</p>
          : (
            <div className={styles['badgeRow']}>
              {discovery.models.map(m => <Tag key={m.id} tone="neutral">{m.id}</Tag>)}
            </div>
          )
      )}
    </div>
  )
}

function RoutingPanel({
  routing,
  busy,
  onSave,
  onPreview,
  previewText,
  t,
}: {
  routing: ModelRoutingConfigDto
  busy: boolean
  onSave: (patch: {
    mode: ModelRoutingMode
    localOnly: boolean
    allowCloudFallback: boolean
    autoFallback: boolean
  }) => Promise<boolean>
  onPreview: (prompt: string) => void
  previewText: string | null
  t: Translate
}): ReactNode {
  const [mode, setMode] = useState<ModelRoutingMode>(routing.mode)
  const [localOnly, setLocalOnly] = useState(routing.localOnly)
  const [allowCloudFallback, setAllowCloudFallback] = useState(routing.allowCloudFallback)
  const [autoFallback, setAutoFallback] = useState(routing.autoFallback)
  const [samplePrompt, setSamplePrompt] = useState('')

  const handleMode = useCallback((e: ChangeEvent<HTMLSelectElement>) => { setMode(e.target.value as ModelRoutingMode) }, [])
  const handlePrompt = useCallback((e: ChangeEvent<HTMLInputElement>) => { setSamplePrompt(e.target.value) }, [])
  const handleSave = useCallback(() => {
    void onSave({ mode, localOnly, allowCloudFallback, autoFallback })
  }, [allowCloudFallback, autoFallback, localOnly, mode, onSave])
  const handlePreview = useCallback(() => { onPreview(samplePrompt) }, [onPreview, samplePrompt])

  return (
    <div className={styles['card']}>
      <strong>{t('routingTitle')}</strong>
      <p className={styles['muted']}>{t('routingHint')}</p>
      <div className={styles['settingRow']}>
        <span>{t('modeLabel')}</span>
        <select className={styles['select']} aria-label={t('modeLabel')} value={mode} onChange={handleMode}>
          <option value="manual">{t('modeManual')}</option>
          <option value="auto">{t('modeAuto')}</option>
          <option value="budget">{t('modeBudget')}</option>
          <option value="performance">{t('modePerformance')}</option>
          <option value="local_first">{t('modeLocalFirst')}</option>
        </select>
      </div>
      <div className={styles['settingRow']}>
        <div>
          <div>{t('localOnlyLabel')}</div>
          <div className={styles['muted']}>{t('localOnlyHint')}</div>
        </div>
        <Switch checked={localOnly} onChange={setLocalOnly} label={t('localOnlyLabel')} />
      </div>
      <div className={styles['settingRow']}>
        <span>{t('allowCloudFallbackLabel')}</span>
        <Switch checked={allowCloudFallback} onChange={setAllowCloudFallback} label={t('allowCloudFallbackLabel')} />
      </div>
      <div className={styles['settingRow']}>
        <span>{t('autoFallbackLabel')}</span>
        <Switch checked={autoFallback} onChange={setAutoFallback} label={t('autoFallbackLabel')} />
      </div>
      <div>
        <Button variant="primary" size="sm" disabled={busy} onClick={handleSave}>{t('saveRouting')}</Button>
      </div>
      <div className={styles['inlineForm']}>
        <div className={styles['grow']}>
          <Input value={samplePrompt} placeholder={t('previewPlaceholder')} onChange={handlePrompt} />
        </div>
        <Button variant="outline" size="sm" onClick={handlePreview}>{t('previewBtn')}</Button>
      </div>
      {previewText && <p className={styles['mono']}>{previewText}</p>}
    </div>
  )
}

function BudgetPanel({
  budgets,
  busy,
  onSave,
  t,
}: {
  budgets: ModelBudgetConfigDto
  busy: boolean
  onSave: (patch: {
    dailyLimitInr: number | null
    monthlyLimitInr: number | null
    usdToInrRate: number
    actionAtLimit: BudgetAction
  }) => Promise<boolean>
  t: Translate
}): ReactNode {
  const [daily, setDaily] = useState(budgets.dailyLimitInr !== null ? String(budgets.dailyLimitInr) : '')
  const [monthly, setMonthly] = useState(budgets.monthlyLimitInr !== null ? String(budgets.monthlyLimitInr) : '')
  const [rate, setRate] = useState(String(budgets.usdToInrRate))
  const [action, setAction] = useState<BudgetAction>(budgets.actionAtLimit)

  const handleDaily = useCallback((e: ChangeEvent<HTMLInputElement>) => { setDaily(e.target.value) }, [])
  const handleMonthly = useCallback((e: ChangeEvent<HTMLInputElement>) => { setMonthly(e.target.value) }, [])
  const handleRate = useCallback((e: ChangeEvent<HTMLInputElement>) => { setRate(e.target.value) }, [])
  const handleAction = useCallback((e: ChangeEvent<HTMLSelectElement>) => { setAction(e.target.value as BudgetAction) }, [])
  const handleSave = useCallback(() => {
    void onSave({
      dailyLimitInr: daily.trim() ? Number(daily) : null,
      monthlyLimitInr: monthly.trim() ? Number(monthly) : null,
      usdToInrRate: Number(rate) > 0 ? Number(rate) : 84,
      actionAtLimit: action,
    })
  }, [action, daily, monthly, onSave, rate])

  return (
    <div className={styles['card']}>
      <strong>{t('budgetTitle')}</strong>
      <div className={styles['settingRow']}>
        <span>{t('dailyLimitLabel')}</span>
        <Input value={daily} type="number" aria-label={t('dailyLimitLabel')} onChange={handleDaily} />
      </div>
      <div className={styles['settingRow']}>
        <span>{t('monthlyLimitLabel')}</span>
        <Input value={monthly} type="number" aria-label={t('monthlyLimitLabel')} onChange={handleMonthly} />
      </div>
      <div className={styles['settingRow']}>
        <span>{t('usdToInrLabel')}</span>
        <Input value={rate} type="number" aria-label={t('usdToInrLabel')} onChange={handleRate} />
      </div>
      <div className={styles['settingRow']}>
        <span>{t('actionAtLimitLabel')}</span>
        <select className={styles['select']} aria-label={t('actionAtLimitLabel')} value={action} onChange={handleAction}>
          <option value="warn">{t('actionWarn')}</option>
          <option value="block_cloud">{t('actionBlockCloud')}</option>
          <option value="switch_budget">{t('actionSwitchBudget')}</option>
          <option value="prefer_local">{t('actionPreferLocal')}</option>
        </select>
      </div>
      <div>
        <Button variant="primary" size="sm" disabled={busy} onClick={handleSave}>{t('saveBudgets')}</Button>
      </div>
    </div>
  )
}

function ProfileCard({
  profile,
  onDelete,
  t,
}: {
  profile: ModelProfileDto
  onDelete: (id: string) => void
  t: Translate
}): ReactNode {
  const handleDelete = useCallback(() => { onDelete(profile.id) }, [onDelete, profile.id])
  return (
    <div className={styles['card']}>
      <div className={styles['rowBetween']}>
        <strong>{profile.name}</strong>
        <Tag tone="neutral">{profile.routingMode}</Tag>
      </div>
      <p className={styles['muted']}>{profile.description}</p>
      <div className={styles['mono']}>{t('primaryLabel')}: {profile.primary.provider}/{profile.primary.model}</div>
      {profile.fallback && (
        <div className={styles['mono']}>{t('fallbackLabel')}: {profile.fallback.provider}/{profile.fallback.model}</div>
      )}
      <div>
        <Button variant="outline" size="sm" onClick={handleDelete}>{t('deleteProfile')}</Button>
      </div>
    </div>
  )
}

export function ModelHubPage(props: ModelHubPageProps): ReactNode {
  const { controller, useSnapshot, t } = props
  if (controller === undefined || useSnapshot === undefined || t === undefined) return null
  return <LoadedModelHubPage controller={controller} useSnapshot={useSnapshot} t={t} />
}

function LoadedModelHubPage({
  controller,
  useSnapshot,
  t,
}: {
  controller: ForgeModelHubController
  useSnapshot: NonNullable<ModelHubPageProps['useSnapshot']>
  t: Translate
}): ReactNode {
  const state = useSnapshot(v => v)

  useEffect(() => {
    if (controller.store.getSnapshot().status === 'idle') {
      void controller.load()
    }
  }, [controller])

  const tabs = useMemo((): readonly [SegmentedTab<ModelHubTab>, ...SegmentedTab<ModelHubTab>[]] => [
    { value: 'overview', label: t('tabOverview'), id: 'forge-mh-overview', panelId: 'forge-mh-panel' },
    { value: 'providers', label: t('tabProviders'), id: 'forge-mh-providers', panelId: 'forge-mh-panel' },
    { value: 'local', label: t('tabLocal'), id: 'forge-mh-local', panelId: 'forge-mh-panel' },
    { value: 'routing', label: t('tabRouting'), id: 'forge-mh-routing', panelId: 'forge-mh-panel' },
    { value: 'usage', label: t('tabUsage'), id: 'forge-mh-usage', panelId: 'forge-mh-panel' },
    { value: 'profiles', label: t('tabProfiles'), id: 'forge-mh-profiles', panelId: 'forge-mh-panel' },
  ], [t])

  const handleTab = useCallback((next: ModelHubTab) => { controller.setTab(next) }, [controller])
  const handleRefresh = useCallback(() => { void controller.load() }, [controller])
  const handleDiscover = useCallback((k: LocalRuntimeKind, ep: string) => { void controller.discoverLocal(k, ep) }, [controller])
  const handleSaveRouting = useCallback(async (patch: Parameters<ForgeModelHubController['updateRouting']>[0]) => {
    return await controller.updateRouting(patch)
  }, [controller])
  const handlePreview = useCallback((prompt: string) => { void controller.previewRoute(prompt) }, [controller])
  const handleSaveBudgets = useCallback(async (patch: Parameters<ForgeModelHubController['updateBudgets']>[0]) => {
    return await controller.updateBudgets(patch)
  }, [controller])
  const handleDeleteProfile = useCallback((id: string) => { void controller.deleteProfile(id) }, [controller])

  const activeSet = new Set(state.overview?.activeProviders ?? [])
  const previewText = state.previewDecision
    ? `${state.previewDecision.selectedProvider}/${state.previewDecision.selectedModel} (${state.previewDecision.taskClass}) — ${state.previewDecision.reason}`
    : null
  const noticeText = state.notice === 'routingSaved' ? t('routingSaved')
    : state.notice === 'budgetsSaved' ? t('budgetsSaved')
      : null

  return (
    <div className={styles['page']} data-forge-model-hub>
      <header className={styles['header']}>
        <div className={styles['titleBlock']}>
          <h1 className={styles['title']}>{t('title')}</h1>
          <p className={styles['subtitle']}>{t('subtitle')}</p>
        </div>
        <Button variant="outline" size="sm" disabled={state.status === 'loading'} onClick={handleRefresh}>
          {t('refresh')}
        </Button>
      </header>
      <div className={styles['tabBar']}>
        <SegmentedTabs items={tabs} value={state.activeTab} onChange={handleTab} label={t('title')} size="sm" className={styles['tabs']} />
      </div>
      <main className={styles['body']} id="forge-mh-panel" role="tabpanel">
        {state.error && (
          <div className={styles['errorBanner']} role="alert">
            <span>{state.error}</span>
            <Button variant="outline" size="sm" onClick={handleRefresh}>{t('retry')}</Button>
          </div>
        )}
        {noticeText && <div className={styles['noticeBanner']} role="status">{noticeText}</div>}
        {state.status === 'loading' && !state.overview && <p className={styles['muted']}>{t('loading')}</p>}

        {state.activeTab === 'overview' && state.overview && (
          <>
            <div className={styles['statGrid']}>
              <div className={styles['card']}>
                <span className={styles['statLabel']}>{t('statProviders')}</span>
                <span className={styles['statValue']}>{state.overview.activeProviders.length}</span>
              </div>
              <div className={styles['card']}>
                <span className={styles['statLabel']}>{t('statModels')}</span>
                <span className={styles['statValue']}>{state.overview.availableModelCount}</span>
              </div>
              <div className={styles['card']}>
                <span className={styles['statLabel']}>{t('statRoutingMode')}</span>
                <span className={styles['statValue']}>{state.overview.routing.mode}</span>
              </div>
              <div className={styles['card']}>
                <span className={styles['statLabel']}>{t('statDailyInr')}</span>
                <span className={styles['statValue']}>₹{state.overview.usageSummary.dailyInr.toFixed(2)}</span>
              </div>
              <div className={styles['card']}>
                <span className={styles['statLabel']}>{t('statMonthlyInr')}</span>
                <span className={styles['statValue']}>₹{state.overview.usageSummary.monthlyInr.toFixed(2)}</span>
              </div>
              <div className={styles['card']}>
                <span className={styles['statLabel']}>{t('statLocalRequests')}</span>
                <span className={styles['statValue']}>{state.overview.usageSummary.localRequests}</span>
              </div>
              <div className={styles['card']}>
                <span className={styles['statLabel']}>{t('statProfiles')}</span>
                <span className={styles['statValue']}>{state.overview.profileCount}</span>
              </div>
            </div>
            <div className={styles['card']}>
              <strong>{t('lastRouteTitle')}</strong>
              <p className={styles['muted']}>
                {state.overview.lastDecision
                  ? `${state.overview.lastDecision.selectedProvider}/${state.overview.lastDecision.selectedModel} — ${state.overview.lastDecision.reason}`
                  : t('noLastRoute')}
              </p>
            </div>
          </>
        )}

        {state.activeTab === 'providers' && (
          <>
            <p className={styles['muted']}>{t('cloudCatalogHint')}</p>
            <div className={styles['grid']}>
              {state.providers.map(p => (
                <div key={p.id} className={styles['card']}>
                  <div className={styles['rowBetween']}>
                    <strong>{p.displayName}</strong>
                    <Tag tone={activeSet.has(p.id) ? 'success' : 'neutral'}>
                      {activeSet.has(p.id) ? t('connectedBadge') : t('availableBadge')}
                    </Tag>
                  </div>
                  <p className={styles['muted']}>{p.description}</p>
                  <div className={styles['mono']}>{p.apiFormat} · {p.keyEnvHint}</div>
                </div>
              ))}
            </div>
          </>
        )}

        {state.activeTab === 'local' && (
          <>
            <p className={styles['muted']}>{t('localHint')}</p>
            <div className={styles['grid']}>
              {state.localRuntimes.map(rt => (
                <LocalRuntimeCard
                  key={rt.kind}
                  runtime={rt}
                  discovery={state.discoveryByRuntime[rt.kind]}
                  probing={state.probingRuntime === rt.kind}
                  onDiscover={handleDiscover}
                  t={t}
                />
              ))}
            </div>
          </>
        )}

        {state.activeTab === 'routing' && state.overview && (
          <RoutingPanel
            key={state.overview.routing.updatedAt}
            routing={state.overview.routing}
            busy={state.busyAction === 'routing'}
            onSave={handleSaveRouting}
            onPreview={handlePreview}
            previewText={previewText}
            t={t}
          />
        )}

        {state.activeTab === 'usage' && state.usage && (
          <>
            <div className={styles['card']}>
              <strong>{t('usageTitle')}</strong>
              <p className={styles['muted']}>{t('usageHint')}</p>
              <div className={styles['mono']}>
                {t('fxLabel', { rate: state.usage.usdToInrRate, source: state.usage.fxSource })}
                {' · '}
                {t('missingUsageLabel')}: {state.usage.missingUsageRequests}
              </div>
              {state.usage.byModel.length === 0 ? (
                <p className={styles['muted']}>{t('noUsageYet')}</p>
              ) : (
                <table className={styles['table']}>
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>Requests</th>
                      <th>Tokens</th>
                      <th>Cost (INR)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.usage.byModel.map(row => (
                      <tr key={row.key}>
                        <td>{row.key} {row.isLocal && <Tag tone="neutral">{t('localBadge')}</Tag>}</td>
                        <td>{row.requests}</td>
                        <td>{row.inputTokens + row.outputTokens}</td>
                        <td>{row.isLocal ? 'Local' : `₹${row.costInr.toFixed(2)}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {state.budgets && (
              <BudgetPanel
                key={state.budgets.updatedAt}
                budgets={state.budgets}
                busy={state.busyAction === 'budgets'}
                onSave={handleSaveBudgets}
                t={t}
              />
            )}
          </>
        )}

        {state.activeTab === 'profiles' && (
          <>
            <p className={styles['muted']}>{t('profilesHint')}</p>
            <div className={styles['grid']}>
              {state.profiles.map(p => (
                <ProfileCard key={p.id} profile={p} onDelete={handleDeleteProfile} t={t} />
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  )
}

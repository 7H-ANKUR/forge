/**
 * Official-DeepSeek first-run step. Readiness comes from the same
 * provider/settings/credential join as the Models page: any provider the user
 * can already talk to ends the step, and only a user with none is offered the
 * official DeepSeek route. The step reuses that page's credential editor in
 * the onboarding plugin's shared modal, so the key is entered once.
 */
import type { TrackProductEvent } from '@deepseek-ai/dsh-client-product-analytics/client'
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { ObservableSnapshot, SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsRuntime, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelsSettingsState, ModelsSettingsStore } from './store.ts'
import { onboardingReadiness } from './store.ts'
import type { ModelsOperations } from './operations.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import { ProviderEditor } from './ProviderEditor.tsx'
import type {} from './slot-contract.ts'
import type { en } from './locales.ts'
import { OnboardingModal } from './OnboardingModal.tsx'
import sectionStyles from './ModelsSection.module.css'
import styles from './DeepSeekOnboardingDialog.module.css'

/** Registration-side dependencies of {@link DeepSeekOnboardingDialog}. */
export interface DeepSeekOnboardingInjected {
  /** Desktop-only event collection. */
  track?: TrackProductEvent
  hooks: {
    /** Shared Models-page join state, bound by the slot renderer. */
    models: SnapshotStore<ModelsSettingsState>
    /**
     * Whether first-run setup should show automatically; the step reads it once when it mounts, so a later change
     * never withdraws a step that already took its turn. Explicit requests remain available.
     */
    automatic: ObservableSnapshot<boolean>
  }
  /** Shared Models-page join controller. */
  controller: ModelsSettingsStore
  /** The Host operations the reused Models credential editor writes through. */
  operations: ModelsOperations
  /** Settings schema and immutable path callbacks. */
  schema: SettingsSchemaOperations
  /** Feature copy. */
  t: (key: keyof typeof en) => string
}

/** Slot owner props plus the feature's injected dependencies. */
export type DeepSeekOnboardingDialogProps =
  PropsRuntime<'settings.onboarding'> & PropsRenderSlots<'settings.models.sign-in'> & InjectFace<DeepSeekOnboardingInjected>

/* v8 ignore next 3 -- closed-union defaults only defend future source widening */
function assertNever(_value: never): never {
  throw new Error('unexpected DeepSeek onboarding state')
}

/**
 * Prompt a first-run user for the official DeepSeek credential while no
 * provider can serve requests and that credential is writable.
 * @param props - settings-shell owner state and Models feature dependencies.
 * @returns the onboarding modal or null when onboarding needs no intervention.
 */
export function DeepSeekOnboardingDialog(props: DeepSeekOnboardingDialogProps): ReactNode {
  const { complete, controller, openSection, useModels, useAutomatic, operations, schema, t, renderSlot, track, explicit = false } = props
  const [apiKey, setApiKey] = useState(explicit)
  const [selectedProvider, setSelectedProvider] = useState<string | undefined>(undefined)
  const automaticOnMount = useAutomatic(value => value)
  const [automatic] = useState(automaticOnMount)
  const state = useModels(snapshot => snapshot)
  const readiness = onboardingReadiness(state)

  useEffect(() => {
    if ((automatic || explicit) && state.status === 'idle') void controller.load()
  }, [controller, state.status, automatic, explicit])

  useEffect(() => {
    if (
      (!automatic && !explicit)
      || readiness.kind === 'adapter-absent'
      || (!explicit && readiness.kind === 'provider-ready')
      || readiness.kind === 'unavailable'
    ) complete()
  }, [complete, readiness.kind, explicit, automatic])

  const finishCredential = useCallback((changed: boolean): void => {
    if (!changed) {
      complete()
      return
    }
    void controller.load()
  }, [complete, controller])

  const onSubmitCredential = useCallback((): void => { track?.('api_key_save_click', {}) }, [track])

  if (!automatic && !explicit) return null

  switch (readiness.kind) {
    case 'loading':
    case 'adapter-absent':
    case 'unavailable':
      return null
    case 'provider-ready':
      if (!explicit) return null
      break
    case 'credential-missing':
      break
    /* v8 ignore next -- every current readiness variant is handled above */
    default:
      return assertNever(readiness)
  }

  const configurableCandidates = state.rows.filter(candidate =>
    candidate.entry.provider !== 'deepseek-account'
    && candidate.entry.settingsNs.length > 0
    && state.namespaces.has(candidate.entry.settingsNs))
  const defaultCandidate = configurableCandidates.find(c => c.entry.provider === 'openai')
    ?? configurableCandidates.find(c => c.entry.provider === 'deepseek-official')
    ?? configurableCandidates[0]
  const row = (selectedProvider !== undefined
    ? configurableCandidates.find(candidate => candidate.entry.provider === selectedProvider)
    : undefined) ?? (explicit
    ? configurableCandidates.find(candidate => candidate.entry.provider === 'deepseek-official') ?? defaultCandidate
    : defaultCandidate)
  const namespace = row === undefined ? undefined : state.namespaces.get(row.entry.settingsNs)
  /* v8 ignore next 2 -- credential-missing is derived only from this exact joined row. */
  if (row === undefined || namespace === undefined) return null

  const isDeepSeekOfficial = row.entry.provider === 'deepseek-official' && row.entry.settingsNs === 'llm-deepseek'
  const showProviderPicker = !explicit && configurableCandidates.length > 1

  const editor = (
    <OnboardingModal title={t('onboardingTitle')}>
      <p className={styles.description}>{t('onboardingDescription')}</p>
      {showProviderPicker
        ? (
          <div className={`${sectionStyles['field']} ${styles.picker}`}>
            <span className={sectionStyles['fieldLabel']}>{t('onboardingProvider')}</span>
            <select
              className={`${sectionStyles['input']} ${sectionStyles['selectInput']}`}
              value={row.entry.provider}
              aria-label={t('onboardingProvider')}
              onChange={(event) => { setSelectedProvider(event.target.value) }}
            >
              {configurableCandidates.map(candidate => (
                <option key={candidate.entry.provider} value={candidate.entry.provider}>
                  {candidate.entry.displayName}
                </option>
              ))}
            </select>
          </div>
        )
        : null}
      <div className={styles.editor}>
        <ProviderEditor
          key={row.entry.provider}
          provider={row.entry.provider}
          displayName={row.entry.displayName}
          adapterNs={row.adapterNs}
          namespace={namespace}
          schema={schema}
          settingsPath={row.entry.settingsPath}
          {...(row.credential === undefined ? {} : { credential: row.credential })}
          {...(row.credentialChecks === undefined ? {} : { credentialChecks: row.credentialChecks })}
          {...(row.entry.defaultBaseURL === undefined ? {} : { defaultBaseURL: row.entry.defaultBaseURL })}
          {...(row.entry.baseURLEnv === undefined ? {} : { baseURLEnv: row.entry.baseURLEnv })}
          {...(row.entry.nativeAuth === undefined ? {} : { nativeAuth: row.entry.nativeAuth })}
          {...(row.entry.declared === undefined ? {} : { declared: row.entry.declared })}
          operations={operations}
          t={t}
          readOnly={false}
          hideTitle
          credentialOnly={isDeepSeekOfficial}
          onSubmitCredential={onSubmitCredential}
          credentialRequired={isDeepSeekOfficial}
          autoFocusCredential={isDeepSeekOfficial}
          cancelLabelKey="onboardingLater"
          submitLabelKey="onboardingSave"
          submitBusyLabelKey="onboardingSaving"
          onClose={finishCredential}
        />
      </div>
      {!explicit
        ? (
          <div className={styles.settingsRow}>
            <button
              type="button"
              className={sectionStyles['secondaryButton']}
              onClick={() => {
                complete()
                openSection('models')
              }}
            >
              {t('onboardingOpenSettings')}
            </button>
          </div>
        )
        : null}
    </OnboardingModal>
  )
  return apiKey || !isDeepSeekOfficial
    ? editor
    : renderSlot('settings.models.sign-in', { complete, useApiKey: () => { setApiKey(true) } }, { fallback: editor })
}

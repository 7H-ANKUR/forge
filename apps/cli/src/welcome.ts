/**
 * Non-blocking terminal welcome screen shown when `forge` is invoked with no arguments.
 * Displays strictly real runtime, workspace, provider, and model state.
 * @module @deepseek-ai/dsh/welcome
 */

import { existsSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { resolveSkillsEngineBinary } from '@deepseek-ai/dsh-forge-skills'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { createCliCredentials, listProvidersSummary } from './provider.ts'
import { createTheme } from './terminal.ts'

export interface WelcomeSnapshot {
  readonly version: string
  readonly runtime: string
  readonly workspace: string
  readonly provider: string
  readonly model: string
}

async function readLiveProviderState(home: string): Promise<{ provider: string; model: string }> {
  let creds: Awaited<ReturnType<typeof createCliCredentials>> | undefined
  try {
    creds = await createCliCredentials(home)
    const summary = await listProvidersSummary(home, creds)
    const configured = summary.providers.filter(p => p.credentialConfigured)
    const provider = configured.length > 0
      ? `Connected (${String(configured.length)})`
      : 'Not configured'
    const model = summary.defaultProvider && summary.defaultModel
      ? `${summary.defaultProvider}/${summary.defaultModel}`
      : summary.defaultModel ?? 'Not selected'
    return { provider, model }
  } catch {
    return { provider: 'Unavailable', model: 'Unavailable' }
  } finally {
    await creds?.dispose()
  }
}

export async function gatherWelcomeSnapshot(version: string, cwd: string = process.cwd()): Promise<WelcomeSnapshot> {
  const home = resolveDshHome()
  const skillsBin = resolveSkillsEngineBinary()
  const skillsReady = skillsBin.length > 0 && existsSync(skillsBin)
  const runtime = skillsReady ? 'Ready' : 'Ready (skills engine binary missing)'
  const workspaceRoot = resolve(cwd)
  const workspace = basename(workspaceRoot) || workspaceRoot
  const { provider, model } = await readLiveProviderState(home)
  return {
    version,
    runtime,
    workspace,
    provider,
    model,
  }
}

/** Print the compact branded FORGE welcome screen without blocking or faking state. */
export async function runWelcomeCli(version: string, stream: NodeJS.WriteStream = process.stdout): Promise<number> {
  const snapshot = await gatherWelcomeSnapshot(version)
  const theme = createTheme(stream)
  const home = resolveDshHome()
  const hasVault = existsSync(join(home, 'skill-vault', 'index.sqlite'))

  const lines = [
    '',
    `${theme.orange('◆')} ${theme.bold('FORGE')}`,
    theme.dim('Your AI. Your Models. Your Workspace.'),
    '',
    `${theme.label('Version')}v${snapshot.version}`,
    `${theme.label('Runtime')}${snapshot.runtime}`,
    `${theme.label('Workspace')}${snapshot.workspace}`,
    `${theme.label('Provider')}${snapshot.provider}`,
    `${theme.label('Model')}${snapshot.model}`,
    '',
    theme.bold('Quick start:'),
    `  ${theme.orange('forge run')} ${theme.dim('"Explain this project"')}`,
    `  ${theme.orange('forge status')}`,
    `  ${theme.orange('forge doctor')}`,
    `  ${theme.orange('forge provider list')}`,
    `  ${theme.orange('forge skills')}${hasVault ? '' : theme.dim('  (initialize vault on first run)')}`,
    `  ${theme.orange('forge memory search')} ${theme.dim('"authentication"')}`,
    '',
    theme.bold('Help:'),
    `  ${theme.orange('forge --help')}`,
    '',
  ]
  stream.write(lines.join('\n'))
  return 0
}

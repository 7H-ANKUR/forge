/**
 * Public entrypoint for the interactive FORGE Terminal User Interface (`forge`, `forge tui`, `forge chat`).
 * Automatically falls back to the compact welcome screen when not attached to an interactive TTY.
 * @module @deepseek-ai/dsh/tui
 */

import type { RunProfileOptions } from '../profile-boot.ts'
import { runWelcomeCli } from '../welcome.ts'
import { ForgeTuiApp } from './app.ts'
import type { TuiScreen } from './state/types.ts'

export { ForgeTuiApp, TUI_SLASH_COMMANDS } from './app.ts'
export { PromptComposer } from './components/composer.ts'
export { createTuiTheme, detectColorDepth, renderPixelAvatar, stripAnsi, visibleWidth } from './theme/theme.ts'
export { renderHomeScreen } from './screens/home.ts'
export { renderChatScreen } from './screens/chat.ts'
export { renderSwarmScreen } from './screens/swarm.ts'
export { renderOverlay } from './screens/overlays.ts'

export async function runTuiCli(
  argv: readonly string[],
  version: string,
  options: {
    readonly initialScreen?: TuiScreen
    readonly profileOptions?: Pick<RunProfileOptions, 'packageManager'>
  } = {},
): Promise<number> {
  const interactive = process.stdin.isTTY && process.stdout.isTTY
  if (!interactive || process.env.CI === 'true') {
    return await runWelcomeCli(version)
  }

  let initialScreen: TuiScreen = options.initialScreen ?? 'home'
  if (argv.includes('--swarm') || argv.includes('--agents')) initialScreen = 'swarm'
  else if (argv.includes('--chat')) initialScreen = 'chat'

  const app = new ForgeTuiApp({
    version,
    initialScreen,
    ...(options.profileOptions ? { profileOptions: options.profileOptions } : {}),
  })
  return await app.run()
}

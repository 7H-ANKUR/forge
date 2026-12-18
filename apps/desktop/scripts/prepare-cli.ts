/** Package terminal launch scripts that reuse the installed Electron runtime. */

import { chmodSync, copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Copy the platform launchers (`dsh` and `forge`) into the application's public command directory.
 * @param destination - Physical runtime/cli directory prepared for the application.
 * @param platform - Target Desktop operating system.
 */
export function prepareDesktopCli(destination: string, platform: 'darwin' | 'win32' | 'linux'): void {
  const names = platform === 'win32' ? ['dsh.cmd', 'forge.cmd'] : ['dsh', 'forge']
  mkdirSync(join(destination, 'bin'), { recursive: true })
  for (const name of names) {
    const command = join(destination, 'bin', name)
    copyFileSync(join(import.meta.dirname, '..', 'cli', name), command)
    if (platform !== 'win32') chmodSync(command, 0o755)
  }
}

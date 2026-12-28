/** Branded HTML startup/runtime recovery window matching Stitch `forge_startup_recovery`. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron'

const CHOICE_PREFIX = 'forge-recovery-choice:'

/**
 * Show the branded FORGE HTML recovery dialog, falling back cleanly to the native
 * Electron message box if the window cannot be created or the renderer asset is absent.
 */
export async function showBrandedRecoveryDialog(
  options: MessageBoxOptions,
  fallback: () => Promise<MessageBoxReturnValue>,
): Promise<MessageBoxReturnValue> {
  const htmlPath = join(fileURLToPath(new URL('../renderer/', import.meta.url)), 'recovery.html')
  if (!existsSync(htmlPath)) {
    return fallback()
  }

  let win: BrowserWindow | undefined
  try {
    win = new BrowserWindow({
      width: 760,
      height: 540,
      minWidth: 560,
      minHeight: 420,
      center: true,
      show: false,
      resizable: true,
      frame: false,
      backgroundColor: '#0b0a09',
      title: options.title ?? 'FORGE — Runtime Recovery',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    })
  } catch {
    return fallback()
  }

  const buttons = options.buttons ?? ['OK']
  const cancelId = options.cancelId ?? 0
  const primaryIndex = buttons.length >= 3 ? 2 : (options.defaultId ?? 0)
  const payload = {
    title: options.title ?? 'FORGE could not start cleanly',
    message: options.message,
    detail: options.detail ?? '',
    buttons,
    primaryIndex,
    cancelIndex: cancelId,
  }

  const targetWindow = win
  return new Promise<MessageBoxReturnValue>((resolve) => {
    let settled = false
    const finish = (response: number) => {
      if (settled) return
      settled = true
      if (!targetWindow.isDestroyed()) targetWindow.close()
      resolve({ response, checkboxChecked: false })
    }

    targetWindow.on('closed', () => { finish(cancelId) })
    targetWindow.webContents.on('page-title-updated', (event, title) => {
      if (title.startsWith(CHOICE_PREFIX)) {
        event.preventDefault()
        const idx = Number.parseInt(title.slice(CHOICE_PREFIX.length), 10)
        finish(Number.isFinite(idx) && idx >= 0 && idx < buttons.length ? idx : cancelId)
      }
    })
    targetWindow.webContents.once('did-finish-load', () => {
      if (targetWindow.isDestroyed()) return
      void targetWindow.webContents.executeJavaScript(`window.__FORGE_RECOVERY__(${JSON.stringify(payload)})`).then(() => {
        if (!targetWindow.isDestroyed()) targetWindow.show()
      }).catch(() => {
        finish(cancelId)
      })
    })
    targetWindow.webContents.once('did-fail-load', () => {
      if (settled) return
      settled = true
      if (!targetWindow.isDestroyed()) targetWindow.close()
      void fallback().then(resolve)
    })
    void targetWindow.loadFile(htmlPath).catch(() => {
      if (settled) return
      settled = true
      if (!targetWindow.isDestroyed()) targetWindow.close()
      void fallback().then(resolve)
    })
  })
}

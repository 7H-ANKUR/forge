/**
 * Shared terminal styling, capability detection, and JSON-safe progress helpers for FORGE CLI.
 * Respects `NO_COLOR`, `FORCE_COLOR`, `TERM=dumb`, and non-TTY/piped output.
 * @module @deepseek-ai/dsh/terminal
 */

/** Check whether ANSI color sequences should be emitted to `stream`. */
export function supportsColor(stream: NodeJS.WriteStream = process.stdout): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return false
  if (process.env.FORCE_COLOR === '0') return false
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== '') return true
  if (process.env.TERM === 'dumb') return false
  return stream.isTTY
}

export interface CliTheme {
  readonly color: boolean
  readonly orange: (text: string) => string
  readonly bold: (text: string) => string
  readonly dim: (text: string) => string
  readonly ok: (text: string) => string
  readonly warn: (text: string) => string
  readonly err: (text: string) => string
  readonly label: (text: string, width?: number) => string
}

/** Build a restrained graphite-friendly FORGE terminal theme. */
export function createTheme(stream: NodeJS.WriteStream = process.stdout): CliTheme {
  const color = supportsColor(stream)
  const wrap = (code: string, text: string): string => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
  return {
    color,
    orange: text => wrap('38;5;208', text),
    bold: text => wrap('1', text),
    dim: text => wrap('2', text),
    ok: text => wrap('32', text),
    warn: text => wrap('33', text),
    err: text => wrap('31', text),
    label: (text, width = 14) => wrap('2', text.padEnd(width)),
  }
}

export interface ProgressHandle {
  update(message: string): void
  succeed(message: string): void
  fail(message: string): void
  stop(): void
}

const SPINNER_FRAMES = ['|', '/', '-', '\\'] as const

/**
 * Create an indeterminate progress indicator on `stderr` so stdout/JSON remains clean.
 * Falls back to single-line plain messages in non-TTY / CI environments.
 */
export function startProgress(
  initialMessage: string,
  options: { readonly enabled?: boolean; readonly stream?: NodeJS.WriteStream } = {},
): ProgressHandle {
  const stream = options.stream ?? process.stderr
  const enabled = options.enabled ?? true
  const interactive = enabled && stream.isTTY && process.env.TERM !== 'dumb'
  const theme = createTheme(stream)
  let message = initialMessage
  let frameIndex = 0
  let closed = false
  let timer: ReturnType<typeof setInterval> | undefined

  const clearLine = (): void => {
    if (interactive) stream.write('\r\x1b[2K')
  }

  if (enabled) {
    if (interactive) {
      stream.write(`${theme.orange(SPINNER_FRAMES[0])} ${message}`)
      timer = setInterval(() => {
        if (closed) return
        frameIndex = (frameIndex + 1) % SPINNER_FRAMES.length
        clearLine()
        stream.write(`${theme.orange(SPINNER_FRAMES[frameIndex] ?? '|')} ${message}`)
      }, 90)
      timer.unref()
    } else {
      stream.write(`${message}...\n`)
    }
  }

  const finish = (symbol: string, finalMessage: string): void => {
    if (closed) return
    closed = true
    if (timer !== undefined) clearInterval(timer)
    if (!enabled) return
    clearLine()
    stream.write(`${symbol} ${finalMessage}\n`)
  }

  return {
    update(next: string) {
      if (closed) return
      message = next
      if (enabled && !interactive) stream.write(`${message}...\n`)
    },
    succeed(finalMessage: string) {
      finish(theme.ok('✓'), finalMessage)
    },
    fail(finalMessage: string) {
      finish(theme.err('✗'), finalMessage)
    },
    stop() {
      if (closed) return
      closed = true
      if (timer !== undefined) clearInterval(timer)
      clearLine()
    },
  }
}

/** Shared official repository and release endpoints. */
export const FORGE_REPO = '7H-ANKUR/forge'
export const FORGE_GITHUB_API_RELEASES = `https://api.github.com/repos/${FORGE_REPO}/releases`
export const FORGE_GITHUB_RELEASES_URL = `https://github.com/${FORGE_REPO}/releases`
export const FORGE_INSTALL_PS1_URL = `https://raw.githubusercontent.com/${FORGE_REPO}/main/scripts/install.ps1`
export const FORGE_INSTALL_SH_URL = `https://raw.githubusercontent.com/${FORGE_REPO}/main/scripts/install.sh`

/** Resolve the installed portable CLI root directory when launched from a packaged bundle. */
export function resolveCliInstallRoot(): string | undefined {
  const fromEnv = process.env.FORGE_CLI_INSTALL_ROOT
  if (fromEnv !== undefined && fromEnv.trim() !== '') return fromEnv.trim()
  return undefined
}

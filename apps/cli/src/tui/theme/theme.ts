/**
 * Original FORGE terminal visual identity inspired by the Stitch CLI designs
 * (`forge_cli_terminal_tui` & `forge_cli_subagents_swarm`).
 * Supports Truecolor (24-bit), 256-color fallback, and plain `NO_COLOR` mode.
 */

export type ColorDepth = 'none' | 'ansi256' | 'truecolor'

export function detectColorDepth(stream: NodeJS.WriteStream = process.stdout): ColorDepth {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return 'none'
  if (process.env.FORCE_COLOR === '0') return 'none'
  if (process.env.TERM === 'dumb') return 'none'
  if (!stream.isTTY && (process.env.FORCE_COLOR === undefined || process.env.FORCE_COLOR === '')) {
    return 'none'
  }
  const colorTerm = (process.env.COLORTERM ?? '').toLowerCase()
  if (colorTerm.includes('truecolor') || colorTerm.includes('24bit')) return 'truecolor'
  if (process.platform === 'win32' && (process.env.WT_SESSION || process.env.TERM_PROGRAM)) {
    return 'truecolor'
  }
  if (typeof stream.getColorDepth === 'function') {
    const bits = stream.getColorDepth()
    if (bits >= 24) return 'truecolor'
    if (bits >= 8) return 'ansi256'
  }
  return 'ansi256'
}

export interface TuiTheme {
  readonly depth: ColorDepth
  readonly fg: (hex: string, text: string) => string
  readonly bg: (hex: string, text: string) => string
  readonly bold: (text: string) => string
  readonly dim: (text: string) => string
  readonly italic: (text: string) => string
  readonly underline: (text: string) => string
  readonly orange: (text: string) => string
  readonly spark: (text: string) => string
  readonly text: (text: string) => string
  readonly muted: (text: string) => string
  readonly success: (text: string) => string
  readonly warning: (text: string) => string
  readonly error: (text: string) => string
  readonly info: (text: string) => string
  readonly border: (text: string) => string
  readonly surface: (text: string) => string
  readonly accentBar: (hex?: string) => string
  readonly wordmark: () => string
  readonly bigWordmark: () => string[]
}

const ANSI_HEX_256: Readonly<Record<string, number>> = {
  '#FF6A1A': 208,
  '#FF7A28': 208,
  '#D97736': 173,
  '#FFB07A': 216,
  '#F4F2EE': 255,
  '#8C8C94': 245,
  '#61666B': 242,
  '#3A3A40': 237,
  '#26262B': 235,
  '#1E1E21': 234,
  '#171719': 234,
  '#111112': 233,
  '#22C55E': 77,
  '#F59E0B': 214,
  '#F25A5A': 203,
  '#60A5FA': 75,
  '#EC4899': 205,
  '#FFD166': 221,
  '#B45309': 130,
  '#D97706': 172,
  '#F9A8D4': 218,
  '#9D174D': 125,
  '#DB2777': 162,
  '#93C5FD': 117,
  '#1D4ED8': 26,
  '#3B82F6': 69,
  '#FFB23F': 215,
  '#9A3412': 130,
  '#E05810': 166,
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const r = Number.parseInt(clean.slice(0, 2), 16) || 0
  const g = Number.parseInt(clean.slice(2, 4), 16) || 0
  const b = Number.parseInt(clean.slice(4, 6), 16) || 0
  return [r, g, b]
}

function to256(hex: string): number {
  const exact = ANSI_HEX_256[hex.toUpperCase()]
  if (exact !== undefined) return exact
  const [r, g, b] = parseHex(hex)
  const rc = Math.round((r / 255) * 5)
  const gc = Math.round((g / 255) * 5)
  const bc = Math.round((b / 255) * 5)
  return 16 + 36 * rc + 6 * gc + bc
}

export function createTuiTheme(depth: ColorDepth = detectColorDepth()): TuiTheme {
  const fg = (hex: string, text: string): string => {
    if (depth === 'none' || !text) return text
    if (depth === 'truecolor') {
      const [r, g, b] = parseHex(hex)
      return `\x1b[38;2;${String(r)};${String(g)};${String(b)}m${text}\x1b[39m`
    }
    return `\x1b[38;5;${String(to256(hex))}m${text}\x1b[39m`
  }

  const bg = (hex: string, text: string): string => {
    if (depth === 'none' || !text) return text
    if (depth === 'truecolor') {
      const [r, g, b] = parseHex(hex)
      return `\x1b[48;2;${String(r)};${String(g)};${String(b)}m${text}\x1b[49m`
    }
    return `\x1b[48;5;${String(to256(hex))}m${text}\x1b[49m`
  }

  const wrap = (open: string, close: string, text: string): string =>
    depth === 'none' || !text ? text : `\x1b[${open}m${text}\x1b[${close}m`

  const bold = (t: string): string => wrap('1', '22', t)
  const dim = (t: string): string => wrap('2', '22', t)
  const italic = (t: string): string => wrap('3', '23', t)
  const underline = (t: string): string => wrap('4', '24', t)

  /** Compact single-line fading orange-to-white FORGE wordmark. */
  const wordmark = (): string => {
    if (depth === 'none') return 'FORGE'
    const stops = ['#FF6A1A', '#FF7A28', '#FFB07A', '#F4F2EE', '#F4F2EE']
    const letters = ['F', 'O', 'R', 'G', 'E']
    return bold(letters.map((ch, i) => fg(stops[i] ?? '#F4F2EE', ch)).join(''))
  }

  /**
   * Big 4-row geometric shaded FORGE block wordmark with smooth horizontal
   * orange -> amber -> peach -> white gradient and subtle recessed shadow fill
   * (inspired by OpenCode's sculpted TUI wordmark, 100% original FORGE glyphs).
   * Width: 44 visible columns.
   */
  const bigWordmark = (): string[] => {
    const glyphs: readonly string[] = [
      '███████   ██████   ██████    ██████   ███████',
      '█▀░░░░░  █▀░░░░█  █▀░░░░█   █▀░░░░░   █▀░░░░░',
      '██████   █░░░░░█  ██████▀   █░░░███   ██████ ',
      '█░░░░░░  ███████  █░░░░█▄   ███████   ███████',
    ]
    if (depth === 'none') {
      return glyphs.map(row => row.replaceAll('░', ' '))
    }

    const totalCols = glyphs[0]?.length ?? 45
    const lerp = (a: number, b: number, t: number): number => Math.round(a + (b - a) * t)
    const colorAt = (col: number, shadow: boolean): string => {
      const t = Math.max(0, Math.min(1, col / Math.max(1, totalCols - 1)))
      // Smooth 4-stop gradient: #FF6A1A -> #FF8A38 -> #FFB888 -> #F4F2EE
      let r: number
      let g: number
      let b: number
      if (t < 0.35) {
        const k = t / 0.35
        r = lerp(255, 255, k); g = lerp(106, 138, k); b = lerp(26, 56, k)
      } else if (t < 0.58) {
        const k = (t - 0.35) / 0.23
        r = lerp(255, 248, k); g = lerp(138, 194, k); b = lerp(56, 152, k)
      } else {
        const k = (t - 0.58) / 0.42
        r = lerp(248, 244, k); g = lerp(194, 242, k); b = lerp(152, 238, k)
      }
      if (shadow) {
        // Recessed shadow tint inside hollow counters (mirrors OpenCode depth!)
        r = Math.round(r * 0.28)
        g = Math.round(g * 0.28)
        b = Math.round(b * 0.30)
      }
      const hex = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
      return hex
    }

    return glyphs.map((row, rowIdx) => {
      const chars = Array.from(row)
      let out = ''
      for (let col = 0; col < chars.length; col++) {
        const ch = chars[col] ?? ' '
        if (ch === ' ') {
          out += ' '
        } else if (ch === '░') {
          // Subtle shaded recessed inner band on middle rows (rows 1 & 2)
          if (rowIdx === 1 || rowIdx === 2) {
            out += fg(colorAt(col, true), '█')
          } else {
            out += ' '
          }
        } else {
          // Bright solid stroke with smooth horizontal orange -> peach -> white gradient
          out += fg(colorAt(col, false), ch)
        }
      }
      return out
    })
  }

  return {
    depth,
    fg,
    bg,
    bold,
    dim,
    italic,
    underline,
    orange: t => fg('#D97736', t),
    spark: t => fg('#FF6A1A', t),
    text: t => fg('#F4F2EE', t),
    muted: t => fg('#8C8C94', t),
    success: t => fg('#22C55E', t),
    warning: t => fg('#F59E0B', t),
    error: t => fg('#F25A5A', t),
    info: t => fg('#60A5FA', t),
    border: t => fg('#3A3A40', t),
    surface: t => bg('#171719', t),
    accentBar: (hex = '#60A5FA') => (depth === 'none' ? '|' : fg(hex, '┃')),
    wordmark,
    bigWordmark,
  }
}

/** Pixel robot avatar palettes matching the Stitch Swarm Monitor SVG faces. */
export const AVATAR_PALETTES = [
  { name: 'amber', body: '#F59E0B', shade: '#D97706', antenna: '#FFD166', label: '#F59E0B' },
  { name: 'rose', body: '#EC4899', shade: '#DB2777', antenna: '#F9A8D4', label: '#F4F2EE' },
  { name: 'blue', body: '#60A5FA', shade: '#3B82F6', antenna: '#93C5FD', label: '#60A5FA' },
  { name: 'orange', body: '#FF6A1A', shade: '#E05810', antenna: '#FFB23F', label: '#8C8C94' },
] as const

/** Render a compact 2-line Unicode half-block pixel robot face for the Swarm roster. */
export function renderPixelAvatar(theme: TuiTheme, paletteIndex: number): [string, string] {
  const pal = AVATAR_PALETTES[paletteIndex % AVATAR_PALETTES.length] ?? AVATAR_PALETTES[0]
  if (theme.depth === 'none') return ['[^.^]', '[___]']
  const top = ` ${theme.fg(pal.antenna, '▄')}${theme.fg(pal.body, '▀▀')}${theme.fg(pal.antenna, '▄')} `
  const mid = `${theme.fg(pal.body, '█')}${theme.bg(pal.body, theme.fg('#111112', '▪'))}${theme.fg(pal.body, '█')}${theme.bg(pal.body, theme.fg('#111112', '▪'))}${theme.fg(pal.body, '█')}`
  return [top, mid]
}

const ANSI_PATTERN = /\x1b\[[0-9;]*[A-Za-z]/g
const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Strip ANSI escape sequences so padding & alignment stay exact. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '')
}

/** Visible column length using grapheme segmentation. */
export function visibleWidth(text: string): number {
  let count = 0
  for (const _seg of GRAPHEME_SEGMENTER.segment(stripAnsi(text))) count += 1
  return count
}

/** Pad plain or ANSI-colored text on the right to `width` visible columns. */
export function padEndVisible(text: string, width: number): string {
  const diff = width - visibleWidth(text)
  return diff > 0 ? `${text}${' '.repeat(diff)}` : text
}

/** Center text within `width` visible columns. */
export function centerVisible(text: string, width: number): string {
  const w = visibleWidth(text)
  if (w >= width) return text
  const left = Math.floor((width - w) / 2)
  return `${' '.repeat(left)}${text}`
}

/** Truncate ANSI-containing text cleanly to `maxWidth` visible columns with ellipsis. */
export function truncateVisible(text: string, maxWidth: number): string {
  if (maxWidth <= 0) return ''
  if (visibleWidth(text) <= maxWidth) return text
  if (maxWidth === 1) return '…'
  const chars = Array.from(GRAPHEME_SEGMENTER.segment(stripAnsi(text)), s => s.segment)
  return `${chars.slice(0, maxWidth - 1).join('')}…`
}

/** Word-wrap plain text into lines of at most `width` characters. */
export function wrapText(text: string, width: number): string[] {
  const limit = Math.max(12, width)
  const out: string[] = []
  for (const paragraph of text.split(/\r?\n/u)) {
    if (paragraph === '') {
      out.push('')
      continue
    }
    const words = paragraph.split(/(\s+)/u)
    let line = ''
    for (const token of words) {
      if (line.length + token.length <= limit) {
        line += token
        continue
      }
      if (line.trim().length > 0) {
        out.push(line.trimEnd())
        line = token.trimStart()
      } else {
        // Hard-break long tokens (paths, hashes, URLs)
        let rem = token
        while (rem.length > limit) {
          out.push(rem.slice(0, limit))
          rem = rem.slice(limit)
        }
        line = rem
      }
    }
    out.push(line.trimEnd())
  }
  return out
}

/** Format a compact timestamp (`HH:MM`). */
export function formatShortTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/** Format a full timestamp (`HH:MM:SS`). */
export function formatFullTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

/**
 * Normalized keyboard event model for the FORGE TUI across Windows PowerShell,
 * Windows Terminal, and Linux POSIX terminals.
 */

export interface TuiKeyEvent {
  readonly name: string
  readonly sequence: string
  readonly ctrl: boolean
  readonly meta: boolean
  readonly shift: boolean
  readonly paste?: boolean
}

export interface NodeKeypress {
  name?: string
  sequence?: string
  ctrl?: boolean
  meta?: boolean
  shift?: boolean
}

/** Normalize a Node `readline` keypress event into a predictable `TuiKeyEvent`. */
export function normalizeKeypress(str: string | undefined, key: NodeKeypress | undefined): TuiKeyEvent {
  const sequence = key?.sequence ?? str ?? ''
  const name = key?.name ?? (str === '\n' ? 'enter' : str ?? '')
  return {
    name,
    sequence,
    ctrl: key?.ctrl === true,
    meta: key?.meta === true,
    shift: key?.shift === true,
  }
}

/** True when the keypress requests a newline inside the multi-line prompt composer. */
export function isNewlineKey(event: TuiKeyEvent): boolean {
  if (event.name === 'return' || event.name === 'enter') {
    return event.shift || event.meta
  }
  if (event.ctrl && event.name === 'j') return true
  if (event.sequence === '\x1b\r' || event.sequence === '\x1b\n') return true
  return false
}

/** True when the keypress submits the current prompt or confirms selection. */
export function isSubmitKey(event: TuiKeyEvent): boolean {
  if (event.name !== 'return' && event.name !== 'enter') return false
  return !event.shift && !event.meta
}

/** True when the keypress is a printable text insertion (not a control shortcut). */
export function isPrintableKey(event: TuiKeyEvent): boolean {
  if (event.paste) return true
  if (event.ctrl || event.meta) return false
  if (!event.sequence) return false
  if (event.name === 'return' || event.name === 'enter' || event.name === 'tab' || event.name === 'escape') {
    return false
  }
  if (event.name === 'backspace' || event.name === 'delete') return false
  if (event.sequence.startsWith('\x1b')) return false
  const code = event.sequence.codePointAt(0) ?? 0
  return code >= 0x20
}

/** Extract bracketed paste chunks (`\x1b[200~ ... \x1b[201~`) if present. */
export function stripBracketedPasteMarkers(raw: string): string {
  return raw.replaceAll('\x1b[200~', '').replaceAll('\x1b[201~', '')
}

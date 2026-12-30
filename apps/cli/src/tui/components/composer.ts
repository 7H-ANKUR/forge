/**
 * Real editable multi-line prompt composer buffer with cursor movement,
 * paste support, history navigation, and draft preservation.
 */

export interface ComposerSnapshot {
  readonly text: string
  readonly cursor: number
  readonly lines: readonly string[]
  readonly cursorRow: number
  readonly cursorCol: number
}

export class PromptComposer {
  private text = ''
  private cursor = 0
  private history: string[] = []
  private historyIndex = -1
  private draftBackup = ''

  get value(): string {
    return this.text
  }

  get cursorOffset(): number {
    return this.cursor
  }

  setValue(next: string, cursorPos: number = next.length): void {
    this.text = next
    this.cursor = Math.max(0, Math.min(next.length, cursorPos))
  }

  clear(): void {
    this.text = ''
    this.cursor = 0
    this.historyIndex = -1
    this.draftBackup = ''
  }

  insert(chunk: string): void {
    const normalized = chunk.replace(/\r\n/gu, '\n').replace(/\r/gu, '\n')
    this.text = this.text.slice(0, this.cursor) + normalized + this.text.slice(this.cursor)
    this.cursor += normalized.length
    this.historyIndex = -1
  }

  insertNewline(): void {
    this.insert('\n')
  }

  backspace(): void {
    if (this.cursor <= 0) return
    this.text = this.text.slice(0, this.cursor - 1) + this.text.slice(this.cursor)
    this.cursor -= 1
    this.historyIndex = -1
  }

  deleteForward(): void {
    if (this.cursor >= this.text.length) return
    this.text = this.text.slice(0, this.cursor) + this.text.slice(this.cursor + 1)
    this.historyIndex = -1
  }

  moveLeft(): void {
    if (this.cursor > 0) this.cursor -= 1
  }

  moveRight(): void {
    if (this.cursor < this.text.length) this.cursor += 1
  }

  moveHome(): void {
    const snap = this.snapshot()
    this.cursor -= snap.cursorCol
  }

  moveEnd(): void {
    const snap = this.snapshot()
    const lineLen = (snap.lines[snap.cursorRow] ?? '').length
    this.cursor += lineLen - snap.cursorCol
  }

  /** Move cursor up a visual line, or browse prompt history when on the first line. */
  moveUp(): void {
    const snap = this.snapshot()
    if (snap.cursorRow > 0) {
      const prevLine = snap.lines[snap.cursorRow - 1] ?? ''
      const targetCol = Math.min(snap.cursorCol, prevLine.length)
      const currentLineStart = this.cursor - snap.cursorCol
      this.cursor = currentLineStart - 1 - prevLine.length + targetCol
      return
    }
    this.historyPrev()
  }

  /** Move cursor down a visual line, or browse forward in prompt history. */
  moveDown(): void {
    const snap = this.snapshot()
    if (snap.cursorRow < snap.lines.length - 1) {
      const curLineLen = (snap.lines[snap.cursorRow] ?? '').length
      const nextLine = snap.lines[snap.cursorRow + 1] ?? ''
      const targetCol = Math.min(snap.cursorCol, nextLine.length)
      const currentLineEnd = this.cursor + (curLineLen - snap.cursorCol)
      this.cursor = currentLineEnd + 1 + targetCol
      return
    }
    this.historyNext()
  }

  historyPrev(): void {
    if (this.history.length === 0) return
    if (this.historyIndex === -1) {
      this.draftBackup = this.text
      this.historyIndex = this.history.length - 1
    } else if (this.historyIndex > 0) {
      this.historyIndex -= 1
    }
    const entry = this.history[this.historyIndex]
    if (entry !== undefined) {
      this.text = entry
      this.cursor = entry.length
    }
  }

  historyNext(): void {
    if (this.historyIndex === -1) return
    if (this.historyIndex < this.history.length - 1) {
      this.historyIndex += 1
      const entry = this.history[this.historyIndex] ?? ''
      this.text = entry
      this.cursor = entry.length
    } else {
      this.historyIndex = -1
      this.text = this.draftBackup
      this.cursor = this.text.length
    }
  }

  /** Submit current text (recording non-empty entries in history) and return trimmed prompt. */
  commit(): string {
    const submitted = this.text.trim()
    if (submitted.length > 0 && this.history[this.history.length - 1] !== submitted) {
      this.history.push(submitted)
      if (this.history.length > 50) this.history.shift()
    }
    this.clear()
    return submitted
  }

  /** Detect active `/` slash prefix when typing a command at the start of input. */
  activeSlashQuery(): string | null {
    if (!this.text.startsWith('/') || this.text.includes('\n')) return null
    const spaceIdx = this.text.indexOf(' ')
    if (spaceIdx >= 0) return null
    return this.text.slice(1).toLowerCase()
  }

  /** Detect active `@` file/symbol token right before the cursor. */
  activeMentionQuery(): string | null {
    const before = this.text.slice(0, this.cursor)
    const match = /(?:^|\s)@([^\s]*)$/u.exec(before)
    return match ? (match[1] ?? '') : null
  }

  snapshot(): ComposerSnapshot {
    const lines = this.text.split('\n')
    let remaining = this.cursor
    let cursorRow = 0
    let cursorCol = 0
    for (let i = 0; i < lines.length; i++) {
      const len = (lines[i] ?? '').length
      if (remaining <= len) {
        cursorRow = i
        cursorCol = remaining
        break
      }
      remaining -= len + 1
      cursorRow = i + 1
      cursorCol = 0
    }
    return { text: this.text, cursor: this.cursor, lines, cursorRow, cursorCol }
  }
}

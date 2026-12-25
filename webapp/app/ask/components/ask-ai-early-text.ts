type Caret = { start: number; end: number; leftAt: number }

let text = ""
let caret: Caret | null = null

/** The next box mounts in the same moment; a caret left longer ago than this is another visit's. */
const CARET_FRESH_MS = 1_500

export const readAskAIEarlyText = () => text

export function writeAskAIEarlyText(next: string): void {
  text = next
}

export function leaveAskAIEarlyInput(el: HTMLTextAreaElement | null): void {
  if (el && document.activeElement === el) caret = { start: el.selectionStart, end: el.selectionEnd, leftAt: Date.now() }
}

export function resumeAskAIEarlyInput(el: HTMLTextAreaElement | null): void {
  const left = caret
  caret = null
  if (!el || !left || Date.now() - left.leftAt > CARET_FRESH_MS) return
  el.focus({ preventScroll: true })
  el.setSelectionRange(left.start, left.end)
}

export function takenAskAIEarlyText(): void {
  text = ""
}

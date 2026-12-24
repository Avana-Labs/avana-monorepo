/**
 * What someone types in the loading view's box (ask-ai-skeleton), kept until the live composer takes it over with the
 * caret where it was. The view is drawn up to five times as the page boots, so each copy also takes over from the last:
 * the box was disabled for that whole wait, and typed words were lost.
 */

type Caret = { start: number; end: number; leftAt: number }

let text = ""
let caret: Caret | null = null

/** The next box mounts in the same moment; a caret left longer ago than this is another visit's. */
const CARET_FRESH_MS = 1_500

export const readAskAIEarlyText = () => text

export function writeAskAIEarlyText(next: string): void {
  text = next
}

/** A loading box leaves: with its caret when it was being typed in. */
export function leaveAskAIEarlyInput(el: HTMLTextAreaElement | null): void {
  if (el && document.activeElement === el) caret = { start: el.selectionStart, end: el.selectionEnd, leftAt: Date.now() }
}

/** The box that replaces it: takes the focus and caret back if they were in the last one a moment ago. */
export function resumeAskAIEarlyInput(el: HTMLTextAreaElement | null): void {
  const left = caret
  caret = null
  if (!el || !left || Date.now() - left.leftAt > CARET_FRESH_MS) return
  el.focus({ preventScroll: true })
  el.setSelectionRange(left.start, left.end)
}

/** The live composer has the words. */
export function takenAskAIEarlyText(): void {
  text = ""
}

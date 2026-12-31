/** The search palette's global shortcuts: Ctrl/Cmd+K opens it from anywhere, "/" everywhere but Ask AI (where it focuses the input). One shared listener calls only the first registered opener, so a key press opens one palette, never one per trigger. */

const openers = new Set<() => void>()
let listening = false

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return target.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
}

function onAskPage(): boolean {
  const path = window.location.pathname
  return path === "/ask" || path.startsWith("/ask/")
}

export function isSearchShortcut(event: KeyboardEvent): boolean {
  // Chrome sends keydown without a key on autofill; a held key repeats and would open a second trigger's palette.
  if (typeof event.key !== "string" || event.defaultPrevented || event.repeat || event.isComposing || event.altKey) {
    return false
  }
  // An open pop-up keeps its keys; one that is closing does not (the focus stays in it until it has faded out).
  const dialog = event.target instanceof Element ? event.target.closest('[role="dialog"], [role="alertdialog"]') : null
  if (dialog && dialog.getAttribute("data-state") !== "closed") return false
  if (event.key === "/") return !event.metaKey && !event.ctrlKey && !isTypingTarget(event.target) && !onAskPage()
  if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.shiftKey) return true
  return false
}

function onKeyDown(event: KeyboardEvent) {
  if (!isSearchShortcut(event)) return
  const open = openers.values().next().value
  if (!open) return
  event.preventDefault()
  open()
}

export function registerSearchShortcut(open: () => void): () => void {
  openers.add(open)
  if (!listening) {
    window.addEventListener("keydown", onKeyDown)
    listening = true
  }
  return () => {
    openers.delete(open)
    if (openers.size === 0 && listening) {
      window.removeEventListener("keydown", onKeyDown)
      listening = false
    }
  }
}

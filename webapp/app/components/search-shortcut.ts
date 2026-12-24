/**
 * The search palette's global shortcuts: "/" and Ctrl/Cmd+K open it from anywhere on the page.
 *
 * Every search trigger stays mounted at once (the desktop header's and the phone header's; CSS hides one), and each
 * owns a palette. One shared listener calls only the first registered opener, so a key press opens one palette,
 * never one per trigger.
 */

const openers = new Set<() => void>()
let listening = false

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return target.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
}

/** The Ask AI page keeps Ctrl/Cmd+K for a new chat and "/" for its message box, so the palette leaves both to it. */
function onAskPage(): boolean {
  const path = window.location.pathname
  return path === "/ask" || path.startsWith("/ask/")
}

/** Whether a key press should open the search palette. */
export function isSearchShortcut(event: KeyboardEvent): boolean {
  // Chrome sends keydown without a key on autofill; a held key repeats and would open a second trigger's palette.
  if (typeof event.key !== "string" || event.defaultPrevented || event.repeat || event.isComposing || event.altKey) {
    return false
  }
  // Inside another dialog the keys stay that dialog's, and a palette would stack on top of it.
  if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"]')) return false
  if (event.key === "/") return !event.metaKey && !event.ctrlKey && !isTypingTarget(event.target) && !onAskPage()
  if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.shiftKey) return !onAskPage()
  return false
}

function onKeyDown(event: KeyboardEvent) {
  if (!isSearchShortcut(event)) return
  const open = openers.values().next().value
  if (!open) return
  // Stops the browser's own Ctrl/Cmd+K (its address bar search) and keeps "/" out of the field that gets focus.
  event.preventDefault()
  open()
}

/** Adds a trigger's opener to the shared shortcut; returns the function that removes it. */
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

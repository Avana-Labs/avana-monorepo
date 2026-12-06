"use client"

/**
 * A view transition started while the tab is hidden is refused by the browser ("Transition was aborted because of
 * invalid state. Document hidden"). React means to skip that error quietly, but it matches the message without
 * Chrome's ". Document hidden" ending, so it surfaces as a recoverable error (UX11): a switch or navigation that lands
 * while the user is on another tab. While the tab is hidden the guard throws at the start instead, which React already
 * handles by applying the update without an animation, the same result with no error. A visible tab is untouched.
 */
type StartViewTransition = (this: Document, ...args: unknown[]) => unknown

const GUARDED = Symbol.for("avana.view-transition-guard")

export function installHiddenViewTransitionGuard(doc: Document | undefined = globalThis.document): void {
  // The method lives on Document.prototype; HTMLDocument inherits it.
  const owner = doc ? findOwner(Object.getPrototypeOf(doc) as Record<PropertyKey, unknown> | null) : null
  const native = owner?.startViewTransition as StartViewTransition | undefined
  if (!owner || typeof native !== "function" || (native as unknown as Record<symbol, boolean>)[GUARDED]) return
  const guarded = function (this: Document, ...args: unknown[]) {
    if (this.visibilityState === "hidden") throw new DOMException("The document is hidden.", "InvalidStateError")
    return native.apply(this, args)
  }
  Object.defineProperty(guarded, GUARDED, { value: true })
  Object.defineProperty(owner, "startViewTransition", { configurable: true, writable: true, value: guarded })
}

function findOwner(start: Record<PropertyKey, unknown> | null): Record<PropertyKey, unknown> | null {
  let current: Record<PropertyKey, unknown> | null = start
  while (current && !Object.prototype.hasOwnProperty.call(current, "startViewTransition")) {
    current = Object.getPrototypeOf(current) as Record<PropertyKey, unknown> | null
  }
  return current
}

if (typeof document !== "undefined") installHiddenViewTransitionGuard()

/** Mounted once in the root layout, so the guard is installed on every page before any transition. */
export function ViewTransitionGuard(): null {
  return null
}

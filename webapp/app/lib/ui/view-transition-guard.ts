"use client"

/** A view transition started while the tab is hidden is refused by the browser ("Transition was aborted because of invalid state. */
type StartViewTransition = (this: Document, ...args: unknown[]) => unknown

const GUARDED = Symbol.for("avana.view-transition-guard")

export function installHiddenViewTransitionGuard(doc: Document | undefined = globalThis.document): void {
  const owner = doc ? findOwner(Object.getPrototypeOf(doc) as Record<PropertyKey, unknown> | null) : null
  const native = owner?.startViewTransition as StartViewTransition | undefined
  if (!owner || typeof native !== "function" || (native as unknown as Record<symbol, boolean>)[GUARDED]) return
  const guarded = function (this: Document, ...args: unknown[]) {
    if (this.visibilityState === "hidden") throw new DOMException("The document is hidden.", "InvalidStateError")
    if (movesNothing(this, args[0])) throw new DOMException("Nothing to animate.", "InvalidStateError")
    return native.apply(this, args)
  }
  Object.defineProperty(guarded, GUARDED, { value: true })
  Object.defineProperty(owner, "startViewTransition", { configurable: true, writable: true, value: guarded })
}

function movesNothing(doc: Document, options: unknown): boolean {
  if (!options || typeof options !== "object" || !("types" in options)) return false
  const types = options.types as ArrayLike<unknown> | null
  return !types?.length && doc.querySelector('[style*="view-transition-name"]') === null
}

function findOwner(start: Record<PropertyKey, unknown> | null): Record<PropertyKey, unknown> | null {
  let current: Record<PropertyKey, unknown> | null = start
  while (current && !Object.prototype.hasOwnProperty.call(current, "startViewTransition")) {
    current = Object.getPrototypeOf(current) as Record<PropertyKey, unknown> | null
  }
  return current
}

if (typeof document !== "undefined") installHiddenViewTransitionGuard()

export function ViewTransitionGuard(): null {
  return null
}

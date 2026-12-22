/**
 * How the tab's live reads follow the Sandbox engine (`react.tsx`, `sandbox-mode/convex-client.ts`). The engine answers
 * every read with a fresh copy, and a page load brings about ten engine changes (the starter wallet, two price
 * refreshes, the pools' reprice): each used to hand every reader new objects, one reader at a time, so the Portfolio
 * drew all its rows 32 times while it loaded.
 */

let arrived: Array<() => void> | null = null

/** Runs `apply` with every other answer that arrives in the same turn, so the page draws them once, together. */
export function applyTogether(apply: () => void) {
  if (arrived) {
    arrived.push(apply)
    return
  }
  arrived = [apply]
  setTimeout(() => {
    const batch = arrived ?? []
    arrived = null
    for (const run of batch) run()
  }, 0)
}

/** A background change waits this long for the ones that follow it: a price refresh writes the quotes, then every pool's price. */
const SETTLE_MS = 300
/** Changes the visitor did not make: price refreshes and the starter wallet's checks. */
const inBackground = (mutation: string) => mutation.startsWith("prices:") || mutation.includes(":ensure")

/** Calls `reload` after engine changes: at once after the visitor's own action, once for a run of background ones. */
export function followChanges(
  engine: { subscribe: (listener: (mutation: string) => void) => () => void },
  reload: () => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let waiting = false
  let soon = false
  const unsubscribe = engine.subscribe((mutation) => {
    const background = inBackground(mutation)
    // The first change of a run starts the wait: a steady stream of them must not put the reload off for ever.
    if (waiting && (soon || background)) return
    clearTimeout(timer)
    waiting = true
    soon = !background
    timer = setTimeout(
      () => {
        waiting = soon = false
        reload()
      },
      background ? SETTLE_MS : 0,
    )
  })
  return () => {
    clearTimeout(timer)
    unsubscribe()
  }
}

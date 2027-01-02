/**
 * Idle scheduling for the Sandbox's in-tab engine. A first visit is mostly the engine's work (booting, then copying
 * every table to sessionStorage after each change): done during hydration it kept a phone's main thread busy for about
 * a second (TBT ~1 s on /, /lend, /borrow and /dashboard). It now waits for idle moments.
 */

type IdleWindow = {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
  setTimeout: (callback: () => void, ms: number) => unknown
}

/** Resolves once the browser is idle, at most `timeoutMs` later; after a short delay where it has no idle callback. */
export function whenIdle(timeoutMs: number, win: IdleWindow = window): Promise<void> {
  return new Promise((resolve) => {
    if (typeof win.requestIdleCallback === "function") win.requestIdleCallback(() => resolve(), { timeout: timeoutMs })
    else win.setTimeout(() => resolve(), Math.min(timeoutMs, 200))
  })
}

type YieldingScheduler = { yield?: () => Promise<void> }

/**
 * Resolves in a later task, so the browser can paint and handle input in between: the engine's boot is a chain of
 * mutations that otherwise ran as one long task on a phone.
 */
export function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: YieldingScheduler }).scheduler
  if (typeof scheduler?.yield === "function") return scheduler.yield()
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Runs `save` once changes settle: `debounceMs` after the last one, then at the next idle moment (at most
 * `idleTimeoutMs` later). `flush` saves at once, for a tab that is being hidden or closed.
 */
export function createIdleSaver(save: () => void, debounceMs: number, idleTimeoutMs: number, win: IdleWindow = window) {
  let timer: unknown = null
  let pending = false
  const run = () => {
    if (!pending) return
    pending = false
    save()
  }
  return {
    schedule() {
      pending = true
      if (timer !== null) clearTimeout(timer as ReturnType<typeof setTimeout>)
      timer = win.setTimeout(() => {
        timer = null
        void whenIdle(idleTimeoutMs, win).then(run)
      }, debounceMs)
    },
    flush() {
      if (timer !== null) {
        clearTimeout(timer as ReturnType<typeof setTimeout>)
        timer = null
      }
      run()
    },
  }
}

import { vi } from "vitest"

/**
 * The window answers `(min-width: Npx)` queries as one `px` wide, so `useWindowTier` knows its tier (jsdom has no
 * `matchMedia`: without this every layout is drawn). Undo with `unstubWindow()`.
 */
export function stubWindowWidth(px: number) {
  vi.stubGlobal("innerWidth", px)
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: px >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  }))
}

/** Undoes a test's own window stubs, keeping the `ResizeObserver` every test file starts with. */
export function unstubWindow() {
  vi.unstubAllGlobals()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
}

/**
 * The page's idle moments, run by hand: `next()` runs the oldest one waiting, `settle()` runs them until none is left.
 * Wrap either in `act`.
 */
export function stubIdleMoments() {
  const waiting = new Map<number, () => void>()
  let lastId = 0
  vi.stubGlobal("requestIdleCallback", (run: () => void) => {
    lastId += 1
    waiting.set(lastId, run)
    return lastId
  })
  vi.stubGlobal("cancelIdleCallback", (id: number) => void waiting.delete(id))
  const next = () => {
    const first = waiting.entries().next().value
    if (!first) return false
    waiting.delete(first[0])
    first[1]()
    return true
  }
  return { next, count: () => waiting.size }
}

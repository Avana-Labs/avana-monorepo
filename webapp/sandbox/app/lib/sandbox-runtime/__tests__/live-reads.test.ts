import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { applyTogether, followChanges } from "../live-reads"

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function engine() {
  const listeners = new Set<(mutation: string) => void>()
  return {
    subscribe: (listener: (mutation: string) => void) => (listeners.add(listener), () => listeners.delete(listener)),
    change: (mutation: string) => listeners.forEach((listener) => listener(mutation)),
  }
}

it("applies the answers of one turn together", () => {
  const seen: string[] = []
  applyTogether(() => seen.push("a"))
  applyTogether(() => seen.push("b"))
  expect(seen).toEqual([])
  vi.advanceTimersByTime(0)
  expect(seen).toEqual(["a", "b"])
})

it("reloads once for a run of price writes, and at once for the visitor's own action", () => {
  const { subscribe, change } = engine()
  const reload = vi.fn()
  const stop = followChanges({ subscribe }, reload)
  change("prices:upsertPrices")
  vi.advanceTimersByTime(200)
  change("prices:refreshPoolLpPrices")
  expect(reload).not.toHaveBeenCalled()
  vi.advanceTimersByTime(300)
  expect(reload).toHaveBeenCalledTimes(1)

  // An action is not held back by a price write around it, before or after.
  change("prices:upsertPrices")
  change("sandbox/transactions:recordTransaction")
  change("prices:refreshPoolLpPrices")
  vi.advanceTimersByTime(0)
  expect(reload).toHaveBeenCalledTimes(2)
  stop()
  change("sandbox/transactions:recordTransaction")
  vi.advanceTimersByTime(1_000)
  expect(reload).toHaveBeenCalledTimes(2)
})

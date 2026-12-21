import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { MemoryDatabase } from "@sandbox/app/lib/sandbox-engine/runtime/db"
import { sameValue } from "@/app/lib/same-value"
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

it("tells a fresh copy of the same answer from a changed one", () => {
  const answer = { rows: [{ id: "a", amount: 10n, note: undefined }, null], at: new Date(5) }
  expect(sameValue(answer, structuredClone(answer))).toBe(true)
  expect(sameValue(answer, { ...structuredClone(answer), at: new Date(6) })).toBe(false)
  expect(sameValue([1, 2], [1, 2, 3])).toBe(false)
  expect(sameValue({ a: undefined }, { b: undefined })).toBe(false)
  expect(sameValue([], {})).toBe(false)
  expect(sameValue(new Map([["a", 1]]), new Map([["a", 2]]))).toBe(false)
  expect(sameValue(NaN, NaN)).toBe(true)
})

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

it("reloads during endless price writes all the same", () => {
  const { subscribe, change } = engine()
  const reload = vi.fn()
  followChanges({ subscribe }, reload)
  for (let i = 0; i < 20; i++) {
    change("prices:upsertPrices")
    vi.advanceTimersByTime(200)
  }
  expect(reload.mock.calls.length).toBeGreaterThan(5)
})

it("counts writes, so a mutation that wrote nothing is no change", async () => {
  const db = new MemoryDatabase({})
  const before = db.writes
  await db.transaction(async () => db.query("prices").collect())
  expect(db.writes).toBe(before)
  db.insertRaw("prices", { symbol: "usdc" })
  expect(db.writes).toBe(before + 1)
})

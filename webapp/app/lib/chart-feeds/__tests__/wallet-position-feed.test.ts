import { describe, expect, it } from "vitest"
import {
  buildWalletPositionFeed,
  hasWalletPosition,
  indexedPositionEvents,
  mergePositionEvents,
  type IndexedWalletActivityRow,
} from "../wallet-position-feed"

describe("wallet position chart feed", () => {
  it("reconstructs wallet value changes from transactions and runs the line to now", () => {
    const feed = buildWalletPositionFeed(125, [
      { timestamp: 1, deltaUsd: 100 },
      { timestamp: 2, deltaUsd: 50 },
      { timestamp: 3, deltaUsd: -25 },
    ])
    expect(feed.rangeData.All.map((point) => point.value)).toEqual([0, 100, 150, 125, 125])
    expect(feed.rangeData.All.at(-1)?.label).toBe("Now")
    expect(feed.headlineValue).toBe("$125.00")
  })

  it("starts at zero when the walk back leaves only rounding", () => {
    const feed = buildWalletPositionFeed(43_750.000_001, [{ timestamp: 1, deltaUsd: 43_750 }])
    expect(feed.rangeData.All[0]?.value).toBe(0)
  })

  it("draws a position without events over the last day, not as two points a millisecond apart", () => {
    const feed = buildWalletPositionFeed(43_750, [])
    const [start, end] = feed.rangeData.All
    expect(feed.rangeData.All).toHaveLength(2)
    expect(start?.value).toBe(43_750)
    expect(end!.time - start!.time).toBeGreaterThanOrEqual(86_400_000)
  })
})

const at = (minute: number) => new Date(Date.UTC(2026, 11, 31, 16, minute)).toISOString()

const rows: IndexedWalletActivityRow[] = [
  { at: at(1), kind: "supply", amountUsd: 9_851, txHash: "0xA", page: { scope: "pool", slug: "market-3-8" } },
  { at: at(2), kind: "borrow", amountUsd: 19_364, txHash: "0xB", page: { scope: "pool", slug: "market-3-8" } },
  { at: at(2), kind: "borrow", amountUsd: 19_364, txHash: "0xB", page: { scope: "asset", slug: "stable-gho" } },
  { at: at(3), kind: "repay", amountUsd: 300, txHash: "0xC", page: { scope: "asset", slug: "stable-gho" } },
  { at: at(4), kind: "supply", amountUsd: 1_000, txHash: "0xD", page: { scope: "lend", slug: "gho" } },
  { at: at(5), kind: "withdraw", amountUsd: 400, txHash: "0xE", page: { scope: "lend", slug: "gho" } },
  // Older than the indexed window: no USD value, skipped.
  { at: at(0), kind: "supply", txHash: "0xF", page: { scope: "lend", slug: "gho" } },
  { at: at(6), kind: "supply", amountUsd: 5, txHash: "0x1", page: { scope: "pool", slug: "other-market" } },
]

describe("indexed position events", () => {
  it("counts a Borrow pool's pledges and leaves its debt-side rows out", () => {
    expect(indexedPositionEvents(rows, "pool", "market-3-8").map((e) => e.deltaUsd)).toEqual([9_851])
  })

  it("reads a Loop market's pool rows, with each loop step's borrow adding to the position", () => {
    expect(indexedPositionEvents(rows, "loop", "market-3-8").map((e) => e.deltaUsd)).toEqual([9_851, 19_364])
  })

  it("values an asset's debt and a Lend supply from their own page's rows", () => {
    expect(indexedPositionEvents(rows, "asset", "stable-gho").map((e) => e.deltaUsd)).toEqual([19_364, -300])
    expect(indexedPositionEvents(rows, "lend", "gho").map((e) => e.deltaUsd)).toEqual([1_000, -400])
  })

  it("counts a session event the index already holds once", () => {
    const indexed = indexedPositionEvents(rows, "lend", "gho")
    const merged = mergePositionEvents(indexed, [
      { timestamp: 1, deltaUsd: 1_000, hash: "0xd" },
      { timestamp: 2, deltaUsd: 50, hash: "0x99" },
    ])
    expect(merged.map((e) => e.deltaUsd)).toEqual([1_000, -400, 50])
  })
})

describe("whether the wallet has a position", () => {
  it("is false with no value and no history, so the chart shows its empty state", () => {
    expect(hasWalletPosition(0, [])).toBe(false)
    expect(hasWalletPosition(0.001, [])).toBe(false)
  })

  it("is true with a current value or a past position", () => {
    expect(hasWalletPosition(43_750, [])).toBe(true)
    expect(hasWalletPosition(0, [{ timestamp: 1, deltaUsd: 100 }, { timestamp: 2, deltaUsd: -100 }])).toBe(true)
  })
})

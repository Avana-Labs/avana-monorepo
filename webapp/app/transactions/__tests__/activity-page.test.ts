import { describe, expect, it } from "vitest"
import { activityFilterItem, activityRowMatches, activityRowSearchMatches } from "../activity-page-client"

// Check 108 (17 Dec): /transactions redirected to the Portfolio; the full Activity page filters the feed by product.
describe("the Activity page's filter", () => {
  const row = (product: string, kind: string) => ({ product, kind }) as Parameters<typeof activityRowMatches>[1]

  it("keeps every row under All", () => {
    expect(activityRowMatches("all", row("swap", "swap"))).toBe(true)
    expect(activityRowMatches("all", row("rewards", "redeem"))).toBe(true)
  })

  it("lists a pool's pledge and remove under Borrow, and a loop's actions under Loop only", () => {
    expect(activityRowMatches("borrow", row("pool", "pledge"))).toBe(true)
    expect(activityRowMatches("borrow", row("borrow", "repay"))).toBe(true)
    expect(activityRowMatches("borrow", row("borrow", "loop"))).toBe(false)
    expect(activityRowMatches("loop", row("borrow", "deleverage"))).toBe(true)
    expect(activityRowMatches("loop", row("borrow", "borrow"))).toBe(false)
  })

  it("lists swaps, deposits and rewards under their own filter", () => {
    expect(activityRowMatches("swap", row("swap", "swap"))).toBe(true)
    expect(activityRowMatches("lend", row("lend", "supply"))).toBe(true)
    expect(activityRowMatches("rewards", row("rewards", "claim"))).toBe(true)
    expect(activityRowMatches("swap", row("lend", "supply"))).toBe(false)
  })
})

describe("the Activity page's filter bar and search", () => {
  const supply = {
    id: "1",
    at: "2026-12-20T10:00:00Z",
    product: "lend",
    kind: "supply",
    status: "confirmed",
    primaryLabel: "Supply USDC",
    secondaryLabel: "",
    txHash: "0x1",
    marketId: "usdc",
  } as Parameters<typeof activityFilterItem>[0]

  it("reads a row's action and token as the bar's facets, with no chain", () => {
    const item = activityFilterItem(supply)
    expect(item.chains).toEqual([])
    expect(item.markets).toEqual(["Supply"])
    expect(item.assets).toEqual(["USDC"])
  })

  it("searches the row's title, action and token", () => {
    expect(activityRowSearchMatches(supply, "usdc")).toBe(true)
    expect(activityRowSearchMatches(supply, "supply")).toBe(true)
    expect(activityRowSearchMatches(supply, "wbtc")).toBe(false)
    expect(activityRowSearchMatches(supply, "  ")).toBe(true)
  })
})

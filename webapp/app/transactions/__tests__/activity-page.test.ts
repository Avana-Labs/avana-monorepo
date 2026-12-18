import { describe, expect, it } from "vitest"
import { activityRowMatches } from "../activity-page-client"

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

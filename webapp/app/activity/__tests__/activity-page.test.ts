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

describe("every action is under one tab of its own (S7-76, S7-78)", () => {
  const row = (product: string, kind: string) => ({ product, kind }) as Parameters<typeof activityRowMatches>[1]
  const tabsOf = (r: ReturnType<typeof row>) =>
    (["swap", "lend", "borrow", "loop", "umbrella", "rewards"] as const).filter((tab) => activityRowMatches(tab, r))

  it("lists Umbrella's stake, cooldown, unstake and claim under Umbrella alone", () => {
    for (const kind of ["stake", "startCooldown", "unstake", "claim"]) expect(tabsOf(row("lend", kind))).toEqual(["umbrella"])
    expect(tabsOf(row("borrow", "claim"))).toEqual(["borrow"])
    expect(tabsOf(row("rewards", "claim"))).toEqual(["rewards"])
  })

  it("lists every other action once, and test funds under All only", () => {
    expect(tabsOf(row("lend", "withdraw"))).toEqual(["lend"])
    expect(tabsOf(row("borrow", "withdraw"))).toEqual(["borrow"])
    expect(tabsOf(row("pool", "close"))).toEqual(["loop"])
    expect(tabsOf(row("pool", "grant"))).toEqual([])
    expect(tabsOf(row("wallet", "grant"))).toEqual([])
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
    expect(item.markets).toEqual(["Deposit"])
    expect(item.assets).toEqual(["USDC"])
  })

  it("finds a grant by the tokens it sent, never by a stand-in icon (S7-79)", () => {
    const grant = { ...supply, product: "wallet", kind: "grant", marketId: undefined } as typeof supply
    const lp = { ...grant, primaryLabel: "USDC / DAI LP" }
    expect(activityRowSearchMatches(lp, "dai")).toBe(true)
    expect(activityRowSearchMatches(lp, "usdc/dai")).toBe(true)
    expect(activityRowSearchMatches(lp, "eth")).toBe(false)
    expect(activityRowSearchMatches({ ...grant, primaryLabel: "Uniswap v4 LP" }, "dai")).toBe(false)
  })

  it("searches the row's title, action and token", () => {
    expect(activityRowSearchMatches(supply, "usdc")).toBe(true)
    expect(activityRowSearchMatches(supply, "supply")).toBe(true)
    expect(activityRowSearchMatches(supply, "wbtc")).toBe(false)
    expect(activityRowSearchMatches(supply, "  ")).toBe(true)
  })
})

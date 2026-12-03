import { describe, expect, it } from "vitest"
import { hasDepeggedToken, rankHotMarkets, sparklinePath, type HotMarketCandidate } from "../hot-markets-model"

const market = (overrides: Partial<HotMarketCandidate>): HotMarketCandidate => ({
  id: "m",
  product: "lend",
  name: "USDC Lend",
  subtitle: "",
  apyPct: 5,
  tvlUsd: 1_000_000,
  active: true,
  href: "/",
  ...overrides,
})

describe("rankHotMarkets", () => {
  const candidates = [
    market({ id: "a", product: "loop", apyPct: 18.6, series: [17.7, 18.6] }),
    market({ id: "b", product: "borrow", apyPct: 14.2 }),
    market({ id: "c", product: "lend", apyPct: 30, tvlUsd: 1_000 }),
    market({ id: "d", product: "lend", apyPct: 40, active: false }),
    market({ id: "e", product: "borrow", apyPct: 50, depegged: true }),
    market({ id: "f", product: "lend", apyPct: 5.22 }),
    market({ id: "g", product: "lend", apyPct: 0 }),
  ]

  it("ranks active, liquid, pegged markets by APY", () => {
    const ranked = rankHotMarkets(candidates)
    expect(ranked.map((entry) => entry.id)).toEqual(["a", "b", "f"])
    expect(ranked[0].changePct).toBeCloseTo(0.9)
    expect(ranked[1].changePct).toBeNull()
  })

  it("filters to one product and caps the count", () => {
    expect(rankHotMarkets(candidates, { product: "lend" }).map((entry) => entry.id)).toEqual(["f"])
    expect(rankHotMarkets(candidates, { limit: 1 })).toHaveLength(1)
  })
})

describe("hasDepeggedToken", () => {
  it("flags a USD stablecoin more than 2% off $1", () => {
    const prices: Record<string, number> = { USDC: 0.97, USDT: 1.001, WETH: 3_000 }
    expect(hasDepeggedToken(["USDC", "WETH"], (symbol) => prices[symbol])).toBe(true)
    expect(hasDepeggedToken(["USDT", "WETH"], (symbol) => prices[symbol])).toBe(false)
    expect(hasDepeggedToken(["GHO"], () => undefined)).toBe(false)
  })
})

describe("sparklinePath", () => {
  it("draws two or more distinct points and nothing otherwise", () => {
    expect(sparklinePath([1, 2], 10, 10)).toBe("M0.00,8.00L10.00,2.00")
    expect(sparklinePath([1, 1], 10, 10)).toBe("")
    expect(sparklinePath(undefined, 10, 10)).toBe("")
  })
})

import { describe, expect, it } from "vitest"
import {
  compactPairLabel,
  HOT_MARKET_LIMIT,
  hasDepeggedToken,
  hotMarketCaption,
  pairName,
  rankHotMarkets,
  sparklinePath,
  sparklinePointAt,
  umbrellaStakeUsd,
  type HotMarketCandidate,
} from "../hot-markets-model"

// P17: a row names its pair or token alone, short enough to show whole.
describe("row names", () => {
  it("writes a pair without spaces round the slash", () => {
    expect(pairName(["WETH", "USDC", "DAI"])).toBe("WETH/USDC")
    expect(compactPairLabel(" WBTC / USDT ")).toBe("WBTC/USDT")
  })
})

const market = (overrides: Partial<HotMarketCandidate>): HotMarketCandidate => ({
  id: "m",
  product: "lend",
  // Each market its own name unless a test says otherwise: the ranking keeps one row per name.
  name: overrides.id ?? "USDC",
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
    market({ id: "h", product: "umbrella", apyPct: 7.8 }),
    market({ id: "i", product: "lend", apyPct: -1 }),
  ]

  it("ranks active, liquid, pegged markets by APY, one earning nothing yet after the rest", () => {
    const ranked = rankHotMarkets(candidates, { limit: 6 })
    expect(ranked.map((entry) => entry.id)).toEqual(["a", "b", "h", "f", "g"])
    expect(ranked[0].changePct).toBeCloseTo(0.9)
    expect(ranked[1].changePct).toBeNull()
  })

  // Portfolio 2 ranks every kind of market, as on the v4 mockup; P34b shows four rows.
  it("gives each product's best market a place before filling the rest by APY", () => {
    const loops = [30, 29, 28, 27, 26, 25].map((apyPct, index) => market({ id: `loop-${index}`, product: "loop", apyPct }))
    const all = [
      ...loops,
      market({ id: "pool", product: "borrow", apyPct: 9.8 }),
      market({ id: "umbrella", product: "umbrella", apyPct: 7.8 }),
      market({ id: "usdc", product: "lend", apyPct: 5.22 }),
    ]
    expect(rankHotMarkets(all, { limit: 6 }).map((entry) => entry.id)).toEqual([
      "loop-0",
      "loop-1",
      "loop-2",
      "pool",
      "umbrella",
      "usdc",
    ])
    // Four by default: one of each kind.
    expect(HOT_MARKET_LIMIT).toBe(4)
    expect(rankHotMarkets(all).map((entry) => entry.id)).toEqual(["loop-0", "pool", "umbrella", "usdc"])
  })

  it("lists a token once, at its best APY, when two products offer it (Lend GHO beside Umbrella GHO)", () => {
    const ranked = rankHotMarkets(
      [
        market({ id: "lend-gho", product: "lend", name: "GHO", apyPct: 4 }),
        market({ id: "stk-gho", product: "umbrella", name: "GHO", apyPct: 7 }),
        market({ id: "lend-usdc", product: "lend", name: "USDC", apyPct: 5 }),
        market({ id: "stk-usdc", product: "umbrella", name: "usdc ", apyPct: 3 }),
        market({ id: "pool", product: "borrow", name: "WETH/USDC", apyPct: 9 }),
      ],
      { limit: 6 },
    )
    expect(ranked.map((entry) => entry.id)).toEqual(["pool", "stk-gho", "lend-usdc"])
  })

  it("lists a pair once per product when two Hubs list it (WETH/USDT on two Spokes)", () => {
    const ranked = rankHotMarkets(
      [
        market({ id: "core", product: "borrow", name: "WETH/USDT", apyPct: 34.8 }),
        market({ id: "avana", product: "borrow", name: "WETH/USDT", apyPct: 34.8 }),
        market({ id: "loop", product: "loop", name: "WETH/USDT", apyPct: 20 }),
      ],
      { limit: 6 },
    )
    expect(ranked.map((entry) => entry.id)).toEqual(["core", "loop"])
  })

  it("ranks only the products asked for, capped at the limit", () => {
    expect(rankHotMarkets(candidates, { products: ["lend"] }).map((entry) => entry.id)).toEqual(["f", "g"])
    expect(rankHotMarkets(candidates, { limit: 1 })).toHaveLength(1)
  })
})

describe("umbrellaStakeUsd", () => {
  it("values the staked units at the 8-decimal price", () => {
    expect(umbrellaStakeUsd(2_500n * 10n ** 18n, 18, 100_000_000n)).toBeCloseTo(2_500)
    expect(umbrellaStakeUsd(0n, 18, 100_000_000n)).toBe(0)
    expect(umbrellaStakeUsd(10n ** 6n, 6, 0n)).toBe(0)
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
  // P17: every Hot markets row draws a line; a steady APY is a level one.
  it("draws two or more points, a steady series as a level line, and nothing for fewer", () => {
    expect(sparklinePath([1, 2], 10, 10)).toBe("M0.00,8.00L10.00,2.00")
    expect(sparklinePath([1, 1], 10, 10)).toBe("M0.00,5.00L10.00,5.00")
    expect(sparklinePath([1], 10, 10)).toBe("")
    expect(sparklinePath(undefined, 10, 10)).toBe("")
  })
})

// P34b: the muted line under each row's name.
describe("hotMarketCaption", () => {
  it("gives a token market its price and a pair its deposits, falling back to deposits without a price", () => {
    expect(hotMarketCaption({ product: "lend", priceUsd: 3_000, tvlUsd: 1e6 })).toEqual({ kind: "price", usd: 3_000 })
    expect(hotMarketCaption({ product: "umbrella", priceUsd: 1, tvlUsd: 1e6 })).toEqual({ kind: "stake" })
    expect(hotMarketCaption({ product: "borrow", priceUsd: 5, tvlUsd: 2e6 })).toEqual({ kind: "deposits", usd: 2e6 })
    expect(hotMarketCaption({ product: "loop", tvlUsd: 3e6 })).toEqual({ kind: "deposits", usd: 3e6 })
    expect(hotMarketCaption({ product: "lend", priceUsd: 0, tvlUsd: 1e6 })).toEqual({ kind: "deposits", usd: 1e6 })
    expect(hotMarketCaption({ product: "loop", tvlUsd: 0 })).toEqual({ kind: "product", product: "loop" })
    expect(hotMarketCaption({ product: "borrow", tvlUsd: 0 })).toEqual({ kind: "product", product: "borrow" })
    expect(hotMarketCaption({ product: "lend", tvlUsd: 0 })).toBeNull()
  })
})

describe("sparklinePointAt", () => {
  it("finds the point nearest the pointer, on the line sparklinePath draws", () => {
    expect(sparklinePointAt([1, 3, 2], 0, 56, 22)).toEqual({ index: 0, value: 1, x: 0, y: 20 })
    expect(sparklinePointAt([1, 3, 2], 0.45, 56, 22)).toEqual({ index: 1, value: 3, x: 28, y: 2 })
    expect(sparklinePointAt([1, 3, 2], 2, 56, 22)?.index).toBe(2)
    expect(sparklinePointAt([5, 5], 0.5, 56, 22)?.y).toBe(11)
    expect(sparklinePointAt([5], 0.5, 56, 22)).toBeNull()
  })
})

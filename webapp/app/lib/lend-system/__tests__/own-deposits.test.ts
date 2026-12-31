import { describe, expect, it } from "vitest"
import type { LendPageData } from "@/app/lib/data/providers/lend/types"
import type { LendMarketDetail } from "@/app/lib/lend-detail/types"
import { withOwnDepositDetail, withOwnDeposits, withShownAvailableDetail } from "../own-deposits"

const row = {
  symbol: "USDC",
  name: "USD Coin",
  apy: "3.63%",
  apyValue: 3.63,
  unitPriceUsd: 1,
  totalDepositsPrimary: "47.83M USDC",
  totalDepositsSecondary: "$47.83M",
  totalDepositsValue: 47_830_000,
  availableLiquidityPrimary: "13.00M USDC",
  availableLiquiditySecondary: "$13.00M",
  availableLiquidityValue: 13_000_000,
  hub: "0xhub",
  market: "usdc",
  marketId: "usdc",
  totalDepositsTokens: 47_830_000,
  totalDepositsSortValue: 47_830_000,
  availableLiquidityTokens: 13_000_000,
  availableLiquiditySortValue: 13_000_000,
  utilizationValue: 0.5,
}

const page = {
  markets: [{ symbol: "USDC", name: "USD Coin", apy: 3.63, apyChange24h: 0, tvl: "$47.83M", tvlUsd: 47_830_000, utilization: 50, type: "low", protocol: "USDC", color: "", bg: "", soon: false, event: null }],
  featuredAssets: {},
  featuredSequence: [],
  featuredSnapshots: [],
  featuredGho: null,
  assetGroups: [{ title: "Forex Based", rows: [row] }],
} as unknown as LendPageData

// Sandbox: a 20,000 USDC deposit moved neither the USDC row nor Hub deposits, even after a reload.
describe("the Earn list with the visitor's own Sandbox deposits", () => {
  it("adds a deposit to its row, its liquidity and the hero's market", () => {
    const shown = withOwnDeposits(page, [{ marketId: "usdc", amount: 20_000 }])
    const usdc = shown.assetGroups[0]!.rows[0] as typeof row & { totalDepositsLabel: string; utilizationValue: number }
    expect(usdc.totalDepositsTokens).toBe(47_850_000)
    expect(usdc.totalDepositsSortValue).toBe(47_850_000)
    expect(usdc.totalDepositsLabel).toBe("47.85M USDC")
    expect(usdc.availableLiquidityTokens).toBe(13_020_000)
    // What is borrowed stays: the same debt over a larger total.
    expect(usdc.utilizationValue).toBeCloseTo((47_830_000 * 0.5) / 47_850_000, 9)
    expect(shown.markets[0]!.tvlUsd).toBe(47_850_000)
    expect(shown.markets[0]!.utilization).toBeCloseTo((50 * 47_830_000) / 47_850_000, 9)
  })
})

// The Sandbox's market page carries USD figures only (no token totals, no price): detail = list.
describe("a market's Earn page with the visitor's own Sandbox deposit", () => {
  const feedPoint = (value: number) => ({ time: 0, value })
  const detail = {
    id: "usdc",
    utilizationPct: 84.52,
    heroFeed: {
      headlineValue: "$47.82M",
      valueFormat: "usdCompact",
      rangeData: { "1M": [feedPoint(47_000_000), feedPoint(47_821_479)] },
    },
    quickStats: [
      { id: "price", label: "Price", value: "$0.999799" },
      { id: "available", label: "Available Liquidity", value: "$7.40M" },
    ],
    supplyBorrow: {
      supplied: { id: "s", label: "Supplied", points: [{ t: "2026-12-23", v: 47_000_000 }, { t: "2026-12-24", v: 47_821_479 }] },
      borrowed: { id: "b", label: "Borrowed", points: [{ t: "2026-12-24", v: 40_418_714 }] },
      utilization: { id: "u", label: "Utilization", points: [{ t: "2026-12-23", v: 80 }, { t: "2026-12-24", v: 84.52 }] },
    },
    row: {
      marketId: "usdc",
      assetPriceUsd: null,
      totalSupplied: null,
      totalBorrowed: null,
      availableLiquidity: null,
      totalSuppliedUsd: 47_821_479,
      totalBorrowedUsd: 40_418_714,
      availableLiquidityUsd: 7_402_765,
      utilization: 0.8452,
    },
  } as unknown as LendMarketDetail

  it("adds the deposit to Deposited, Available Liquidity and the charts' latest point, at the page's price", () => {
    const shown = withOwnDepositDetail(detail, 20_000, 1)
    expect(shown.row.totalSuppliedUsd).toBe(47_841_479)
    expect(shown.heroFeed!.headlineValue).not.toBe("$47.82M")
    expect(shown.heroFeed!.rangeData["1M"]!.at(-1)!.value).toBe(47_841_479)
    // The history stays as sampled.
    expect(shown.heroFeed!.rangeData["1M"]![0]!.value).toBe(47_000_000)
    expect(shown.supplyBorrow.supplied.points.map((p) => p.v)).toEqual([47_000_000, 47_841_479])
    expect(shown.quickStats.find((s) => s.id === "available")!.value).toBe("$7.42M")
    const utilization = (40_418_714 / 47_841_479) * 100
    expect(shown.utilizationPct).toBeCloseTo(utilization, 9)
    expect(shown.supplyBorrow.utilization.points.at(-1)!.v).toBeCloseTo(utilization, 9)
    expect(shown.supplyBorrow.utilization.points[0]!.v).toBe(80)
  })

  it("moves the Risk Module's Hub utilization with the page's utilization", () => {
    const risk = { factors: [{ id: "debtLiquidity", label: "Hub utilization", value: "84.52%" }, { id: "capacityUsed", label: "Capacity used", value: "84.52%" }] }
    const shown = withOwnDepositDetail({ ...detail, risk } as unknown as LendMarketDetail, 20_000, 1)
    const factors = shown.risk.factors!
    expect(factors[0]!.value).toBe(`${shown.utilizationPct.toFixed(2)}%`)
    expect(factors[0]!.value).not.toBe("84.52%")
    expect(factors[1]!.value).toBe("84.52%")
  })
})

// Sepolia cbBTC: the Earn row read $384.45K (tokens × the live price) and its page $385.51K (the snapshot's dollars).
describe("a market page's Available Liquidity", () => {
  const detail = {
    id: "cbbtc",
    quickStats: [{ id: "available", label: "Available Liquidity", value: "$385.51K" }],
    row: {
      marketId: "cbbtc",
      assetPriceUsd: 49_012.6,
      availableLiquidity: 385_510 / 49_012.6,
      availableLiquidityUsd: 385_510,
    },
  } as unknown as LendMarketDetail

  it("is the row's tokens at the price the page shows, as the Earn row reprices it", () => {
    const shown = withShownAvailableDetail(detail, 48_877.85)
    const usd = (385_510 / 49_012.6) * 48_877.85
    expect(shown.row.availableLiquidityUsd).toBeCloseTo(usd, 6)
    expect(shown.quickStats[0]!.value).toBe("$384.45K")
  })

  it("keeps the stated dollars of a market whose totals are in dollars", () => {
    const sandbox = { ...detail, row: { ...detail.row, usdTotals: true } } as unknown as LendMarketDetail
    expect(withShownAvailableDetail(sandbox, 48_877.85).quickStats[0]!.value).toBe("$385.51K")
  })
})

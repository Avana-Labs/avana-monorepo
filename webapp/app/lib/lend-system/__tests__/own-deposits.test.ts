import { describe, expect, it } from "vitest"
import type { LendPageData } from "@/app/lib/data/providers/lend/types"
import { withOwnDeposits } from "../own-deposits"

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

// Sandbox #24 (23 Dec): a 20,000 USDC deposit moved neither the USDC row nor Hub deposits, even after a reload.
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

  it("leaves the page as it is with no deposit, or one in a market it does not list", () => {
    expect(withOwnDeposits(page, [])).toBe(page)
    expect(withOwnDeposits(page, [{ marketId: "usdc", amount: 0 }])).toBe(page)
    expect(withOwnDeposits(page, [{ marketId: "dai", amount: 5 }])).toBe(page)
  })
})

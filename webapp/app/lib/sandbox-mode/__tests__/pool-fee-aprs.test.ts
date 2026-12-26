/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { poolFeeAprShare, sandboxPoolFeeApr } from "@sandbox/app/lib/sandbox-data/pool-fee-aprs"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { loopHeadline, loopMarketToRow, loopNetApy } from "@/app/lib/loop-system/read-model"
import { formatMultiple } from "@/app/lib/format"
import { loopOpeningLeverage } from "@/app/lib/loop-system/leverage-limits"
import { sandboxLoopMarkets } from "../loop-markets"

/** Sandbox pool fee APRs: one 30-day figure per pair, read by the Loop markets and the Borrow pools alike. */

const loop = (poolSlug: string) => sandboxLoopMarkets().find((market) => market.poolSlug === poolSlug)!

describe("Sandbox pool fee APRs", () => {
  it("quotes every Loop market's Net APY at its stated leverage, with no display cap", () => {
    const markets = sandboxLoopMarkets()
    expect(markets.length).toBe(MULTIPLY_MARKET_CATALOG.length)
    for (const market of markets) {
      const quote = loopHeadline(market.swapFeeApr, market.debt.borrowApy, market.collateralFactor, market.category, market.maxLeverage)
      // Quoted where a new loop opens: the form's first leverage, never past the category's target.
      expect(market.targetLeverage, market.id).toBe(loopOpeningLeverage(market))
      expect(market.targetLeverage!, market.id).toBeLessThanOrEqual(quote.targetLeverage + 1e-9)
      expect(market.netApyAtMax, market.id).toBeCloseTo(loopNetApy(market.swapFeeApr, market.debt.borrowApy, market.targetLeverage!), 9)
      expect(market.targetLeverage, market.id).toBeGreaterThanOrEqual(1)
      expect(market.targetLeverage, market.id).toBeLessThanOrEqual(market.maxLeverage + 1e-9)
      // The list states the leverage beside the figure.
      expect(loopMarketToRow(market).apyLeverage, market.id).toBe(formatMultiple(market.targetLeverage!))
    }
    // ETH / GHO read 31.20% at 1x under the old cap, below what a position at its leverage earns.
    expect(loop("eth-gho").targetLeverage).toBeGreaterThan(1)
    expect(loop("eth-gho").netApyAtMax).toBeGreaterThan(loop("eth-gho").swapFeeApr)
    expect(loopMarketToRow(loop("eth-usdt")).swapFeeApr).toBe("41.62%")
    // Named as Borrow names the pool.
    expect(loop("eth-usdt").pairLabel).toBe("WETH / USDT")
    expect(loopMarketToRow(loop("usdc-usdt")).swapFeeApr).toBe("8.76%")
  })

  it("gives each Borrow pool of a pair its own fee APY, the Uniswap v3 pool the pair's", async () => {
    const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
    const apr = (slug: string) => rows.find((row) => row.slug === slug)?.supplyApyPct
    expect(apr("uni-v3-bluechip-weth-usdt")).toBe(34.8)
    expect(apr("uni-v3-stable-usdc-usdt")).toBe(4.2)
    expect(apr("uni-v3-bluechip-wbtc-usdc")).toBe(25.1)
    expect(apr("uni-v2-weth-usdt")).not.toBe(34.8)
    expect(apr("uni-v2-weth-usdt")).toBe(Math.round(0.348 * poolFeeAprShare("uni-v2-weth-usdt") * 10_000) / 100)
    // The Loop pool's average is the v3 Borrow pool's figure.
    expect(sandboxPoolFeeApr("ETH", "USDT")! * 100).toBeCloseTo(apr("uni-v3-bluechip-weth-usdt"), 6)
  })

  it("keeps the venue pool's TVL by scaling fees and volume with the fee APY", async () => {
    const row = await resolveSnapshotQuery("markets:getMarketSnapshot", { scope: "pool", slug: "uni-v3-bluechip-weth-usdt" })
    expect(row.supplyApyPct).toBe(34.8)
    expect((row.feesUsd * 365) / (row.supplyApyPct / 100)).toBeCloseTo((7331 * 365) / 0.0243, -3)
    expect(row.volumeUsd).toBe(Math.round(11_219_131 * (34.8 / 2.43)))
    const detail = await resolveSnapshotQuery("detailHydration:getBorrowPoolDetail", { slug: "uni-v3-bluechip-weth-usdt" })
    expect(detail.keyStats.feeApr24hPct).toBe(34.8)
    expect(detail.keyStats.poolTvlUsd).toBeGreaterThanOrEqual(detail.keyStats.pledgedUsd)
    expect(detail.keyStats.poolTvlUsd).toBeLessThan(detail.keyStats.pledgedUsd * 2)
  })

  it("shows the same figure in the pool's Key Statistics and fee APY history", async () => {
    const stats = (await resolveSnapshotQuery("markets:getQuickStats", { scope: "pool", slug: "uni-v3-bluechip-weth-usdt" })) as any[]
    expect(stats.find((stat) => stat.id === "supplyApy")?.value).toBe("34.80%")
    const series = await resolveSnapshotQuery("markets:getPoolHeroSeries", {
      slug: "uni-v3-bluechip-weth-usdt",
      metric: "apy",
      range: "1M",
    })
    const last = series.points.at(-1).v
    expect(last).toBeGreaterThan(30)
    expect(last).toBeLessThan(40)
  })
})

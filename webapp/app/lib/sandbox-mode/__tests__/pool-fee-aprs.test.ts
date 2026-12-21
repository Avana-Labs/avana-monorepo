/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { poolPairKey, sandboxPoolFeeApr } from "@sandbox/app/lib/sandbox-data/pool-fee-aprs"
import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { loopMarketToRow } from "@/app/lib/loop-system/read-model"
import { sandboxLoopMarkets } from "../loop-markets"

/** Sandbox pool fee APRs: one 30-day figure per pair, read by the Loop markets and the Borrow pools alike. */

const loop = (poolSlug: string) => sandboxLoopMarkets().find((market) => market.poolSlug === poolSlug)!

describe("Sandbox pool fee APRs", () => {
  it("keys a pair the same way in either order, WETH as ETH", () => {
    expect(poolPairKey("WETH", "USDT")).toBe("ETH/USDT")
    expect(poolPairKey("usdt", "eth")).toBe("ETH/USDT")
    expect(sandboxPoolFeeApr("cbBTC", "WBTC")).toBe(sandboxPoolFeeApr("WBTC", "cbBTC"))
    expect(sandboxPoolFeeApr("PEPE", "USDC")).toBeNull()
  })

  it("quotes the design record's Loop fee APRs", () => {
    expect(loop("eth-usdt").swapFeeApr).toBeCloseTo(0.348, 6)
    // Stable and Smart bands earn twice the pool's average.
    expect(loop("usdc-usdt").swapFeeApr).toBeCloseTo(0.084, 6)
    expect(loop("cbbtc-wbtc").swapFeeApr).toBeCloseTo(0.066, 6)
    expect(loop("wbtc-usdt").swapFeeApr).toBeGreaterThan(0.2)
  })

  it("keeps every Loop market's shown Net APY within 25% or at its fee APR, each market still listed", () => {
    const markets = sandboxLoopMarkets()
    expect(markets.length).toBe(MULTIPLY_MARKET_CATALOG.length)
    for (const market of markets) {
      // Leverage never lifts a Net APY above 25%; a fee APR that alone passes it is quoted at 1x.
      expect(market.netApyAtMax, market.id).toBeLessThanOrEqual(Math.max(0.25, market.swapFeeApr) + 1e-9)
      if (market.swapFeeApr > 0.25) expect(market.targetLeverage, market.id).toBe(1)
      expect(market.netApyAtMax, market.id).toBeGreaterThan(0)
      expect(market.targetLeverage, market.id).toBeGreaterThanOrEqual(1)
      expect(market.targetLeverage, market.id).toBeLessThanOrEqual(market.maxLeverage + 1e-9)
    }
    // The two that read 70.74% and 69.24% before the cap: quoted at 1x, the Net APY is the fee APR.
    expect(loop("eth-usdt").netApyAtMax).toBeCloseTo(0.348, 6)
    expect(loop("eth-gho").targetLeverage).toBe(1)
    // The four rows whose fee APR alone passes the cap read the Borrow pool page's Fee APR, and add up.
    for (const slug of ["eth-usdt", "eth-gho", "cbbtc-usdt", "wbtc-usdt"]) {
      const market = loop(slug)
      const row = loopMarketToRow(market)
      expect(row.swapFeeApr, slug).toBe(`${(market.swapFeeApr * 100).toFixed(2)}%`)
      expect(row.apy, slug).toBe(row.swapFeeApr)
      // The Max multiple column shows the market's achievable multiple, not the 1x the Net APY is quoted at.
      expect(Number.parseFloat(row.partnerRewards ?? "0"), slug).toBeGreaterThan(1)
    }
    expect(loopMarketToRow(loop("eth-usdt")).swapFeeApr).toBe("34.80%")
    expect(loopMarketToRow(loop("usdc-usdt")).swapFeeApr).toBe("8.40%")
    // Capped markets do not all read one figure.
    expect(new Set(markets.map((market) => market.netApyAtMax.toFixed(4))).size).toBeGreaterThan(3)
  })

  it("lists the Borrow pools of the same pair at the same fee APR", async () => {
    const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
    const apr = (slug: string) => rows.find((row) => row.slug === slug)?.supplyApyPct
    expect(apr("uni-v3-bluechip-weth-usdt")).toBe(34.8)
    expect(apr("uni-v2-weth-usdt")).toBe(34.8)
    expect(apr("uni-v3-stable-usdc-usdt")).toBe(4.2)
    expect(apr("uni-v3-bluechip-wbtc-usdc")).toBe(25.1)
    // The Loop pool's average is the Borrow pool's figure.
    expect(sandboxPoolFeeApr("ETH", "USDT")! * 100).toBeCloseTo(apr("uni-v3-bluechip-weth-usdt"), 6)
  })

  it("keeps the venue pool's TVL by scaling fees and volume with the fee APR", async () => {
    const row = await resolveSnapshotQuery("markets:getMarketSnapshot", { scope: "pool", slug: "uni-v3-bluechip-weth-usdt" })
    expect(row.supplyApyPct).toBe(34.8)
    expect((row.feesUsd * 365) / (row.supplyApyPct / 100)).toBeCloseTo((7331 * 365) / 0.0243, -3)
    expect(row.volumeUsd).toBe(Math.round(11_219_131 * (34.8 / 2.43)))
    const detail = await resolveSnapshotQuery("detailHydration:getBorrowPoolDetail", { slug: "uni-v3-bluechip-weth-usdt" })
    expect(detail.keyStats.feeApr24hPct).toBe(34.8)
    expect(detail.keyStats.poolTvlUsd).toBeGreaterThanOrEqual(detail.keyStats.pledgedUsd)
    expect(detail.keyStats.poolTvlUsd).toBeLessThan(detail.keyStats.pledgedUsd * 2)
  })

  it("shows the same figure in the pool's Key Statistics and fee APR history", async () => {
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

  it("leaves Multiply rows and other chains' pools as captured", async () => {
    const multiply = (await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots", {})) as any[]
    expect(multiply.find((row) => row.slug === "eth-usdt")?.supplyApyPct).toBe(4.01)
    const rows = (await resolveSnapshotQuery("markets:listBorrowMarketSnapshots", {})) as any[]
    expect(rows.find((row) => row.slug === "aero-basic-stable-usdc-usdt")?.supplyApyPct).toBe(1.91)
  })
})

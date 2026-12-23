/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest"
import globals from "@sandbox/app/lib/sandbox-data/snapshot/globals.json"
import { sandboxCollateralRiskBps } from "@sandbox/app/lib/sandbox-data/collateral-risk"

const markets = (globals as any)["markets.listMarketSnapshots"] as any[]
const loops = (globals as any)["markets.listMultiplyMarketSnapshots"] as any[]

describe("sandboxCollateralRiskBps", () => {
  it("prices collateral risk on Aave's scale", () => {
    expect(sandboxCollateralRiskBps(["USDC", "USDT"])).toBe(1_000)
    expect(sandboxCollateralRiskBps(["GHO", "USDC"])).toBe(1_200)
    expect(sandboxCollateralRiskBps(["USDC", "USDT"], { loop: true })).toBe(1_200)
    expect(sandboxCollateralRiskBps(["USDC", "GHO"], { loop: true })).toBe(1_500)
    expect(sandboxCollateralRiskBps(["WSTETH", "WETH"])).toBe(1_500)
    expect(sandboxCollateralRiskBps(["RETH", "ETH"])).toBe(1_800)
    expect(sandboxCollateralRiskBps(["CBBTC", "WBTC"])).toBe(1_500)
    expect(sandboxCollateralRiskBps(["TBTC", "WBTC"])).toBe(2_000)
    expect(sandboxCollateralRiskBps(["WETH", "USDC"])).toBe(2_500)
    expect(sandboxCollateralRiskBps(["WBTC", "USDC"])).toBe(3_000)
    expect(sandboxCollateralRiskBps(["WBTC", "WETH"])).toBe(3_000)
    expect(sandboxCollateralRiskBps(["WETH", "USDT"], { fullRange: true })).toBe(3_000)
    expect(sandboxCollateralRiskBps(["WETH", "USDC"], { fullRange: true })).toBe(3_500)
    expect(sandboxCollateralRiskBps(["WBTC", "USDC"], { fullRange: true })).toBe(3_500)
    expect(sandboxCollateralRiskBps(["LINK", "WETH"])).toBe(4_000)
    expect(sandboxCollateralRiskBps(["UNI", "USDC"])).toBe(4_500)
    expect(sandboxCollateralRiskBps(["WETH", "AAVE"])).toBe(5_000)
    expect(sandboxCollateralRiskBps(["PEPE", "WETH"])).toBe(5_000)
  })

  it("is the premium every Sandbox pool and loop carries", () => {
    const pools = markets.filter((row) => row.scope === "pool")
    expect(pools.length).toBeGreaterThan(50)
    for (const pool of pools) {
      const symbols = (pool.visuals ?? []).map((visual: any) => String(visual.symbol).toUpperCase())
      expect(pool.premiumBps, pool.slug).toBe(sandboxCollateralRiskBps(symbols, { fullRange: pool.spokeId === "uni-v2" }))
    }
    expect(loops.length).toBeGreaterThan(10)
    for (const loop of loops) {
      const symbols = String(loop.slug).toUpperCase().split("-")
      expect(loop.premiumBps, loop.slug).toBe(sandboxCollateralRiskBps(symbols, { loop: true }))
    }
  })

  it("a Spoke asset carries its Spoke's pools' premiums weighted by what each owes", () => {
    const pools = markets.filter((row) => row.scope === "pool")
    for (const asset of markets.filter((row) => row.scope === "asset")) {
      const own = pools.filter((pool) => pool.spokeId === asset.spokeId && pool.borrowedUsd > 0)
      const debt = own.reduce((sum, pool) => sum + pool.borrowedUsd, 0)
      if (!debt) continue
      const mean = own.reduce((sum, pool) => sum + pool.premiumBps * pool.borrowedUsd, 0) / debt
      expect(asset.premiumBps, asset.slug).toBe(Math.round(mean))
    }
  })
})

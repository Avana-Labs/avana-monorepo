/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { hubSlugOf } from "@sandbox/app/lib/sandbox-data/hub-spoke-ledger"
import { sandboxAssetFactors } from "@sandbox/app/lib/sandbox-data/risk-module"

/**
 * QA 22 Dec (F8): a collateral pool's "Hub utilization" row read the pool's own borrowed ÷ pledged (57.1%) while the
 * debt asset's Hub stood at 70.9%. It is the Hub's utilization of the pool's main debt asset, as the chain's reads it.
 */
describe("Sandbox pool Risk Module", () => {
  it("reads Hub utilization from the pool's main debt asset's Hub, not the pool's own usage", async () => {
    const rows = (await resolveSnapshotQuery("markets:listMarketSnapshots", {})) as any[]
    const lend = new Map(rows.filter((row) => row.scope === "lend").map((row) => [row.slug, row]))
    const assets = rows.filter((row) => row.scope === "asset")
    const pools = rows.filter((row) => row.scope === "pool" && typeof row.hubUtilizationPct === "number")
    expect(pools.length).toBeGreaterThan(5)
    for (const pool of pools.slice(0, 12)) {
      const debts = assets.filter((asset) => asset.spokeId === pool.spokeId).map((asset) => hubSlugOf(asset.symbol))
      const hubUtils = debts.map((slug) => lend.get(slug)?.utilizationPct).filter((value) => typeof value === "number")
      expect(hubUtils.some((value) => Math.abs(value - pool.hubUtilizationPct) < 0.01), pool.slug).toBe(true)
    }
    const pool = pools[0]
    const risk = (await resolveSnapshotQuery("borrow/riskAssessment:getRisk", { slug: pool.slug })) as any
    const row = risk?.factors?.find((factor: any) => factor.id === "debtLiquidity")
    expect(row?.label).toBe("Hub utilization")
    expect(Number.parseFloat(row.value)).toBeCloseTo(pool.hubUtilizationPct, 0)
  })

  it("reads a Loop market's Hub utilization from its debt asset's Hub (USDT's, on ETH / USDT)", async () => {
    const rows = (await resolveSnapshotQuery("markets:listMarketSnapshots", {})) as any[]
    const usdt = rows.find((row) => row.scope === "lend" && row.slug === hubSlugOf("USDT"))
    // The Loop page's Risk Module rows are built from this snapshot (sandbox-mode/loop-detail-data `sandboxLoopRisk`).
    const snapshot = (await resolveSnapshotQuery("markets:getMarketSnapshot", { scope: "multiply", slug: "eth-usdt" })) as any
    expect(snapshot.hubUtilizationPct).toBeCloseTo(usdt.utilizationPct, 6)
    const [row] = sandboxAssetFactors(snapshot).filter((factor) => factor.id === "debtLiquidity")
    expect(row?.label).toBe("Hub utilization")
    expect(Number.parseFloat(row!.value!)).toBeCloseTo(usdt.utilizationPct, 0)
  })
})

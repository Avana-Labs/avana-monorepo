import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { sandboxLoopMarkets } from "../loop-markets"
import { formatMaxLtvPct } from "@/app/lib/borrow-market-rows"
import {
  maxLiquidationBonus,
  sandboxLoopChangelog,
  sandboxLoopCollateralBands,
  sandboxLoopParameters,
  sandboxLoopRisk,
} from "../loop-detail-data"

/** A Sandbox Loop detail page is complete: risk parameters, Risk Module, Governance Activity and Activity History. */

const SLUG = "eth-usdt"
const market = sandboxLoopMarkets().find((entry) => entry.poolSlug === SLUG)!
const read = (path: string) => resolveSnapshotQuery(path, { slug: SLUG })

describe("Sandbox Loop detail data", () => {
  it("ends Governance Activity at the parameters the page shows", async () => {
    const parameters = sandboxLoopParameters((await read("multiply/riskParameters:getRiskParameters")).parameters, market)
    const content = await read("multiply/content:getContent")
    const changelog = sandboxLoopChangelog(content.changelog, parameters, market)
    expect(changelog.length).toBeGreaterThan(0)
    const maxLtv = formatMaxLtvPct(market.collateralFactor * 100, market.liquidationThreshold != null ? market.liquidationThreshold * 100 : undefined)
    const fallback = sandboxLoopChangelog([], parameters, market)
    // The factor's changes read as the Max LTV the parameters show, never the raw factor beside it.
    for (const list of [changelog, fallback]) {
      expect(list.some((entry) => entry.parameter === "Collateral factor")).toBe(false)
      const newest = list.find((entry) => entry.parameter === "Max LTV")
      expect(newest).toMatchObject({ current: maxLtv })
      expect(newest?.previous).not.toBe(maxLtv)
      expect(newest?.previous).toMatch(/^\d+%$/)
    }
    expect(fallback.length).toBeGreaterThan(3)
    expect(fallback.every((entry) => entry.previous !== "—" && entry.current !== "—" && /^\d{4}-\d{2}-\d{2}$/.test(entry.date))).toBe(true)
  })

  it("states Max LTV as the tables do, never the raw collateral factor", async () => {
    const parameters = sandboxLoopParameters((await read("multiply/riskParameters:getRiskParameters")).parameters, market)
    const maxLtv = formatMaxLtvPct(market.collateralFactor * 100, market.liquidationThreshold != null ? market.liquidationThreshold * 100 : undefined)
    expect(parameters.find((p) => p.id === "collateralFactor")).toMatchObject({ label: "Max LTV", value: maxLtv })
    const snapshot = await resolveSnapshotQuery("markets:getMarketSnapshot", { scope: "multiply", slug: SLUG })
    for (const risk of [await read("multiply/riskAssessment:getRisk"), null]) {
      const metrics = sandboxLoopRisk(risk, market, snapshot, parameters).metrics
      expect(metrics.find((m) => m.id === "collateralFactor")).toMatchObject({ label: "Max LTV", value: maxLtv })
      expect(metrics.find((m) => m.id === "lt")?.label ?? "Liquidation at").toBe("Liquidation at")
    }
  })

  it("names the liquidation threshold \"Liquidation at\" in the parameters and the changelog, as the risk metrics do", async () => {
    const parameters = sandboxLoopParameters((await read("multiply/riskParameters:getRiskParameters")).parameters, market)
    expect(parameters.find((p) => p.id === "liquidationThreshold")?.label).toBe("Liquidation at")
    expect(parameters.some((p) => p.label === "Liquidation threshold")).toBe(false)
    const content = await read("multiply/content:getContent")
    for (const changelog of [sandboxLoopChangelog(content.changelog, parameters, market), sandboxLoopChangelog([], parameters, market)]) {
      expect(changelog.some((entry) => entry.parameter === "Liquidation threshold")).toBe(false)
      const newest = changelog.find((entry) => entry.parameter === "Liquidation at")
      expect(newest?.current).toBe(`${(market.liquidationThreshold! * 100).toFixed(2)}%`)
    }
  })

  it("gives the risk card the Loop row's figures and the Risk Module rows", async () => {
    const parameters = sandboxLoopParameters((await read("multiply/riskParameters:getRiskParameters")).parameters, market)
    const snapshot = await resolveSnapshotQuery("markets:getMarketSnapshot", { scope: "multiply", slug: SLUG })
    const risk = sandboxLoopRisk(await read("multiply/riskAssessment:getRisk"), market, snapshot, parameters)
    expect(risk.metrics.find((m) => m.id === "leverage")?.value).toBe(`${market.maxLeverage.toFixed(2)}×`)
    const factors = risk.factors ?? []
    for (const id of ["collateralRiskPremium", "debtLiquidity", "capacityUsed", "reportedDeficit"]) {
      expect(factors.find((f) => f.id === id)?.value).toBeTruthy()
    }
    expect(sandboxLoopRisk(null, market, snapshot, parameters).metrics.length).toBeGreaterThan(0)
  })

  it("splits the market across its bands at the parameters' liquidation bonus", async () => {
    const parameters = sandboxLoopParameters((await read("multiply/riskParameters:getRiskParameters")).parameters, market)
    const bonus = maxLiquidationBonus(parameters, market)
    expect(bonus).toBeCloseTo(0.07, 6)
    const bands = sandboxLoopCollateralBands(market, bonus)
    expect(bands.map((band) => band.kind)).toEqual(["full", "custom"])
    expect(bands.reduce((sum, band) => sum + (band.tvlUsd ?? 0), 0)).toBeCloseTo(market.tvlUsd, 6)
    expect(bands.every((band) => band.liquidationBonus === bonus)).toBe(true)
  })
})

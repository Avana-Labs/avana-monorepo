/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { sandboxLoopMarkets } from "../loop-markets"
import {
  catalogLoopParameters,
  maxLiquidationBonus,
  sandboxLoopActivity,
  sandboxLoopChangelog,
  sandboxLoopCollateralBands,
  sandboxLoopParameters,
  sandboxLoopRisk,
} from "../loop-detail-data"

/** A Sandbox Loop detail page is complete: risk parameters, Risk Module, Governance Activity and Activity History. */

const SLUG = "eth-usdt"
const NOW = Date.UTC(2026, 11, 2, 12)
const market = sandboxLoopMarkets().find((entry) => entry.poolSlug === SLUG)!
const read = (path: string) => resolveSnapshotQuery(path, { slug: SLUG })
const CANONICAL = ["collateralFactor", "liquidationPenalty", "depositCapacity", "borrowCapacity", "liquidationThreshold"]

describe("Sandbox Loop detail data", () => {
  it("lists every risk parameter, with the Loop row's collateral factor", async () => {
    const snapshot = (await read("multiply/riskParameters:getRiskParameters")).parameters
    const parameters = sandboxLoopParameters(snapshot, market)
    for (const id of CANONICAL) expect(parameters.find((p) => p.id === id)?.value).toBeTruthy()
    expect(parameters.every((p) => p.value !== "—")).toBe(true)
    expect(parameters.find((p) => p.id === "collateralFactor")?.value).toBe(`${(market.collateralFactor * 100).toFixed(2)}%`)
  })

  it("fills the parameters from the catalog when the snapshot has none", () => {
    const parameters = sandboxLoopParameters(null, market)
    expect(parameters.map((p) => p.id)).toEqual(catalogLoopParameters(market).map((p) => p.id))
    for (const id of CANONICAL) expect(parameters.find((p) => p.id === id)?.value).toMatch(/\d/)
    expect(sandboxLoopParameters([{ id: "depositCapacity", label: "Deposit capacity", value: "—" }], market)
      .find((p) => p.id === "depositCapacity")?.value).toMatch(/^\$\d/)
  })

  it("ends Governance Activity at the parameters the page shows", async () => {
    const parameters = sandboxLoopParameters((await read("multiply/riskParameters:getRiskParameters")).parameters, market)
    const content = await read("multiply/content:getContent")
    const changelog = sandboxLoopChangelog(content.changelog, parameters, market)
    expect(changelog.length).toBeGreaterThan(0)
    const newestCf = changelog.find((entry) => entry.parameter === "Collateral factor")
    expect(newestCf?.current).toBe(parameters.find((p) => p.id === "collateralFactor")?.value)
    const fallback = sandboxLoopChangelog([], parameters, market)
    expect(fallback.length).toBeGreaterThan(3)
    expect(fallback.every((entry) => entry.previous !== "—" && entry.current !== "—" && /^\d{4}-\d{2}-\d{2}$/.test(entry.date))).toBe(true)
  })

  it("gives the risk card the Loop row's figures and the Risk Module rows", async () => {
    const parameters = sandboxLoopParameters((await read("multiply/riskParameters:getRiskParameters")).parameters, market)
    const snapshot = await resolveSnapshotQuery("markets:getMarketSnapshot", { scope: "multiply", slug: SLUG })
    const risk = sandboxLoopRisk(await read("multiply/riskAssessment:getRisk"), market, snapshot, parameters)
    expect(risk.metrics.find((m) => m.id === "leverage")?.value).toBe(`${market.maxLeverage.toFixed(2)}x`)
    const factors = risk.factors ?? []
    for (const id of ["collateralRiskPremium", "debtLiquidity", "capacityUsed", "reportedDeficit"]) {
      expect(factors.find((f) => f.id === id)?.value).toBeTruthy()
    }
    expect(sandboxLoopRisk(null, market, snapshot, parameters).metrics.length).toBeGreaterThan(0)
  })

  it("lists recent activity from the snapshot, else the market's own, newest first", async () => {
    const rows = await resolveSnapshotQuery("markets:getRecentTransactions", { scope: "multiply", slug: SLUG })
    const activity = sandboxLoopActivity(rows, market, NOW)
    expect(activity.length).toBeGreaterThan(0)
    expect(activity.every((row) => ["loop", "deleverage", "close"].includes(row.kind) && !row.txHashShort.startsWith("sim-"))).toBe(true)
    const fallback = sandboxLoopActivity([], market, NOW)
    expect(fallback).toHaveLength(10)
    expect(fallback).toEqual(sandboxLoopActivity(null, market, NOW))
    const times = fallback.map((row) => Date.parse(row.at))
    expect([...times].sort((a, b) => b - a)).toEqual(times)
    expect(times[0]).toBeLessThan(NOW)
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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { emptyLendSystemState, mergeConvexLendSnapshots } from "@/app/lib/lend-system/market-hydration"
import { buildLendPageData } from "@/app/lib/lend-system/read-model"
import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import {
  fixtureUtilizationPct,
  lendFixtureRates,
  withFixtureReserveFactor,
  withFixtureReserveFactorChanges,
  withLendFixture,
  withLendHistoryFixture,
  withoutFixtureStats,
  withRiskFixture,
  withUtilizationFeedFixture,
} from "@/app/lib/market-fixtures"
import { aaveCurveOf, curveBorrowAprPct, curveSupplyApyPct } from "@/app/lib/rates/aave-reference"

const snap = (symbol: string, supplyApyPct: number, utilizationPct: number, chainId = 11155111) => ({
  slug: symbol.toLowerCase(),
  symbol,
  name: symbol,
  scope: "lend",
  chainId,
  assetPriceUsd: 1,
  suppliedUsd: 1_000_000,
  borrowedUsd: utilizationPct * 10_000,
  availableUsd: 1_000_000 - utilizationPct * 10_000,
  supplyApyPct,
  borrowAprPct: 5.2,
  reserveFactorPct: 10,
  utilizationPct,
})
const marketsOf = (...snaps: ReturnType<typeof snap>[]) => mergeConvexLendSnapshots(emptyLendSystemState("w"), snaps)

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "on"))
afterEach(() => vi.unstubAllEnvs())

describe("Earn markets on a test network (S7-09)", () => {
  it("add up: borrowed and available split the real deposits, and the APY is Aave's curve at Aave's usage", () => {
    // GHO earned "<0.01%" with a few hundred dollars borrowed out of millions.
    const gho = marketsOf(snap("GHO", 0.004, 0.003)).markets.gho!
    const curve = aaveCurveOf("GHO")
    expect(fixtureUtilizationPct(11155111, "GHO", 0)).toBe(curve.usagePct)
    const share = curve.usagePct / 100
    expect(gho.utilization).toBeCloseTo(share, 12)
    expect(gho.totalSuppliedUsd).toBe(1_000_000)
    expect(gho.totalBorrowedUsd! + gho.availableLiquidityUsd!).toBeCloseTo(1_000_000, 3)
    // Not the chain's 5.2% at ~0% usage: Aave's curve at 90.3%, less Aave's 10% fee, compounded; the borrowers' risk
    // premiums on top (B5), so the base is what the curve gives.
    const base = (gho.supplyApy - gho.riskPremiumApy!) * 100
    expect(base).toBeCloseTo(curveSupplyApyPct(curve, curve.usagePct), 12)
    expect(base).toBeCloseTo(Math.expm1(share * curveBorrowAprPct(curve, curve.usagePct) * 0.9 / 100) * 100, 12)
    expect(gho.riskPremiumApy!).toBeGreaterThan(0)
    expect(gho.reserveFactor).toBeCloseTo(0.1, 12)
    expect(gho.totalApy).toBeCloseTo(gho.supplyApy + gho.rewardsApy, 12)
  })

  it("read Aave's figures on every row, its hero included", () => {
    const symbols = ["GHO", "USDC", "USDT", "USDe", "USDS", "tBTC", "WETH"]
    const state = marketsOf(...symbols.map((symbol) => snap(symbol, 0, 0)))
    const page = buildLendPageData("w", state)
    const rows = page.assetGroups.flatMap((group) => group.rows)
    expect(rows).toHaveLength(7)
    for (const symbol of symbols) {
      const curve = aaveCurveOf(symbol)
      const market = state.markets[symbol.toLowerCase()]!
      expect(market.utilization * 100).toBeCloseTo(curve.usagePct, 9)
      expect((market.supplyApy - market.riskPremiumApy!) * 100).toBeCloseTo(curveSupplyApyPct(curve, curve.usagePct), 9)
    }
    for (const row of rows) expect(row.supplyApyValue).toBeGreaterThan(0)
    // B5: every row carries the green "+X%" (14 of Sepolia's 16 rows had none).
    for (const row of rows) expect((row as { riskPremiumApyPct?: number }).riskPremiumApyPct).toBeGreaterThanOrEqual(0.01)
    expect(page.featuredGho!.supplyApyPct).toBeGreaterThan(1)
  })

  it("show the real figures once people borrow, on a mainnet, and with the switch off", () => {
    expect(marketsOf(snap("USDC", 3.1, 61)).markets.usdc!.supplyApy).toBeCloseTo(0.031, 12)
    expect(marketsOf(snap("USDC", 0, 0, 1)).markets.usdc!.supplyApy).toBe(0)
    vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "off")
    expect(marketsOf(snap("USDC", 0, 0)).markets.usdc!.supplyApy).toBe(0)
  })

  // B6: WETH's Governance card read the chain's "Reserve factor 0%" beside a Deposit APY priced with Aave's 15%.
  it("state the reserve factor their Deposit APY is priced with, on the Governance card too", () => {
    const row = snap("WETH", 0, 0)
    const rates = lendFixtureRates(row)!
    expect(rates.reserveFactorPct).toBe(15)
    const parameters = [
      { id: "reserveFactor", label: "Reserve factor", value: "0.00%" },
      { id: "oracle", label: "Oracle source", value: "Aave oracle" },
    ]
    expect(withFixtureReserveFactor(parameters, rates).map((parameter) => parameter.value)).toEqual(["15.00%", "Aave oracle"])
    expect(withFixtureReserveFactor(parameters, null)).toEqual(parameters)
    // Governance activity: the chain's "Reserve factor — 0%" row reads the factor used; other rows stay the chain's.
    const changes = [
      { id: "a", parameter: "Reserve factor", previous: "—", current: "0%", date: "2026-12-03" },
      { id: "b", parameter: "Deposit cap", previous: "—", current: "Unlimited", date: "2026-12-03" },
    ]
    expect(withFixtureReserveFactorChanges(changes, rates)).toEqual([
      { ...changes[0], current: "15.00%" },
      changes[1],
    ])
    expect(withFixtureReserveFactorChanges(changes, null)).toEqual(changes)
    // The card's figures give the headline: usage × borrow rate × (1 − that factor), compounded.
    const market = marketsOf(row).markets.weth!
    const base = (market.supplyApy - market.riskPremiumApy!) * 100
    expect(base).toBeCloseTo(Math.expm1((rates.utilizationPct / 100) * rates.borrowAprPct * (1 - 0.15) / 100) * 100, 12)
    expect(market.reserveFactor).toBeCloseTo(0.15, 12)
  })

  it("keep a page's stored stats from overwriting the figures it shows", () => {
    const stats = [{ id: "supplyApy" }, { id: "utilization" }, { id: "borrowApy" }, { id: "reserveFactor" }, { id: "price" }]
    expect(withoutFixtureStats(stats, { fixture: true })).toEqual([{ id: "price" }])
    expect(withoutFixtureStats(stats, {})).toBe(stats)
  })

  // S7-101: the page read 61.80% on its rate card, 0.00% on its chart and 0.00% in its Risk Module.
  describe("one utilization on the whole page", () => {
    const days = ["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"]
    const flat = (id: string, v: number) => ({ id, label: id, aggregate: v, points: days.map((t) => ({ t, v })) })
    const history = { supplied: flat("supplied", 1_000_000), borrowed: flat("borrowed", 0), utilization: flat("utilization", 0) }

    it("on the charts: they end at the page's figures, and borrowed is the utilization of each day's deposits", () => {
      const row = withLendFixture(snap("USDT", 0, 0))
      const shown = withLendHistoryFixture(history, row)
      expect(shown.supplied).toBe(history.supplied)
      expect(shown.utilization.aggregate).toBe(row.utilizationPct)
      expect(shown.utilization.points.at(-1)!.v).toBeCloseTo(row.utilizationPct, 9)
      expect(shown.borrowed.points.at(-1)!.v).toBeCloseTo(row.borrowedUsd, 3)
      shown.utilization.points.forEach((point, index) => {
        expect(point.v).toBeGreaterThan(40)
        expect(shown.borrowed.points[index]!.v).toBeCloseTo(point.v * 10_000, 3)
      })
      expect(withLendHistoryFixture(history, withLendFixture(snap("USDT", 3, 61)))).toBe(history)
    })

    it("on a Borrow asset's chart, on every range", () => {
      const hours = ["2026-12-21T09:00:00Z", "2026-12-21T17:00:00Z"].map((t) => ({ t, v: 0 }))
      const feed = buildHeroFeedFromConvexSeries(history.utilization.points, "percent", hours)!
      const shown = withUtilizationFeedFixture(feed, { fixture: true, symbol: "USDT", utilizationPct: 70.92 })!
      expect(shown.headlineValue).toBe("70.92%")
      for (const points of Object.values(shown.rangeData)) expect(points.at(-1)!.value).toBeCloseTo(70.92, 9)
      expect(withUtilizationFeedFixture(feed, { symbol: "USDT", utilizationPct: 0 })).toBe(feed)
    })

    it("in the Risk Module", () => {
      const risk = { factors: [{ id: "debtLiquidity", value: "0.00%" }, { id: "capacityUsed", value: "12.00%" }] }
      expect(withRiskFixture(risk, 11155111, "USDT").factors.map((factor) => factor.value)).toEqual(["70.92%", "12.00%"])
      expect(withRiskFixture(risk, 1, "USDT")).toEqual(risk)
    })
  })
})

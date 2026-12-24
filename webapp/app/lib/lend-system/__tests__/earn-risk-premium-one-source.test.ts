import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import type { RiskAssessment } from "@/app/lib/borrow-detail"
import { alignRiskPremiumYield, buildLendMarketDetail } from "@/app/lib/lend-detail/detail-base"
import { earnMarketApyFigures } from "@/app/lib/lend-system/earn-apy"
import { lendMarketFromSnapshot, type LendConvexSnapshot } from "@/app/lib/lend-system/market-hydration"
import { withLendRateDetail } from "@/app/lib/lend-system/own-deposits"

// 23 Dec QA: Sepolia's Earn pages read the green "+0.20%" (WETH), "+0.45%" (DAI), "+0.98%" (AAVE) and "+0.23%" (cbBTC)
// beside a Risk Module of "0 bps (0.00%)". The label is the fixture Hub's premium (`withLendFixture`), the card
// services/convex's, priced from the chain's own ~0% usage. Both now read the market row.

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "on"))
afterEach(() => vi.unstubAllEnvs())

/** services/convex's Lend premium card on a Hub with no real debt. */
const CONVEX_RISK: RiskAssessment = {
  premiumBps: 0,
  level: "low",
  score: 10,
  headline: "0.00% premium yield",
  summary: "",
  breakdown: [{ id: "premiumYield", label: "Premium yield", bps: 0, level: "low", description: "" }],
  metrics: [],
}

function sepoliaRow(symbol: string): LendConvexSnapshot {
  return {
    slug: `sepolia-${symbol.toLowerCase()}`,
    scope: "lend",
    symbol,
    chainId: 11155111,
    suppliedUsd: 1_000_000,
    borrowedUsd: 1_000,
    availableUsd: 999_000,
    utilizationPct: 0.1,
    supplyApyPct: 0,
    borrowAprPct: 0.5,
    riskPremiumApyPct: 0,
  }
}

/** The Risk Module's figure as RiskSection prints it on an Earn page: "(0.20%)". */
const cardPct = (risk: RiskAssessment) => `+${(risk.premiumBps / 100).toFixed(2)}%`

describe("an Earn page's Risk Module reads the row's green premium", () => {
  it.each(["WETH", "DAI", "AAVE", "cbBTC"])("Sepolia %s: the card and the label agree", (symbol) => {
    const row = sepoliaRow(symbol)
    const market = lendMarketFromSnapshot(row, 1, 0)
    const detail = buildLendMarketDetail(market, { ...row, supplyApyPct: market.supplyApy * 100, borrowAprPct: 0.5 })
    const label = detail.quickStats.find((stat) => stat.id === "supplyApy")?.riskPremiumLabel
    expect(label).toBeTruthy()
    const risk = alignRiskPremiumYield(CONVEX_RISK, market)
    expect(risk.premiumBps).toBeGreaterThan(0)
    expect(label?.replace(/[^\d.+%]/g, "")).toBe(cardPct(risk))
    expect(risk.breakdown.find((item) => item.id === "premiumYield")?.bps).toBe(risk.premiumBps)
  })

  it("a Hub whose card already states the row's premium stays as served (GHO 55 bps, +0.55%)", () => {
    const market = { ...lendMarketFromSnapshot(sepoliaRow("GHO"), 1, 0), supplyApy: 0.03, riskPremiumApy: 0.0055 }
    const served = { ...CONVEX_RISK, premiumBps: 55, breakdown: [{ ...CONVEX_RISK.breakdown[0]!, bps: 55 }] }
    expect(alignRiskPremiumYield(served, market)).toBe(served)
  })

  it("the Sandbox's own rate moves the card with the label", () => {
    const row = sepoliaRow("WETH")
    const market = lendMarketFromSnapshot(row, 1, 0)
    const detail = { ...buildLendMarketDetail(market, { ...row, borrowAprPct: 0.5 }), risk: CONVEX_RISK }
    const moved = withLendRateDetail(detail, { supplyApy: 0.024, riskPremiumApy: 0.0037 })
    expect(earnMarketApyFigures(moved.row).premiumApyPct).toBe(0.37)
    expect(riskPremiumLabel(0.37)?.replace(/[^\d.+%]/g, "")).toBe(cardPct(moved.risk))
  })

  it("a row with no stated premium keeps services/convex's card", () => {
    const market = lendMarketFromSnapshot({ ...sepoliaRow("WETH"), chainId: 1 }, 1, 0)
    const { riskPremiumApy: _none, ...bare } = market
    expect(alignRiskPremiumYield(CONVEX_RISK, bare)).toBe(CONVEX_RISK)
  })
})

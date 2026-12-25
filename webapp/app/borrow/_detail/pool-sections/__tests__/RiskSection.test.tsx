import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import type { RiskAssessment } from "@/app/lib/borrow-detail"
import { reconcileBreakdown, RiskSection } from "../RiskSection"

afterEach(cleanup)

describe("RiskSection (Risk Module)", () => {

  it("restates the premium's components so they add up to the headline", () => {
    expect(
      reconcileBreakdown(
        [
          { id: "a", bps: 20 },
          { id: "b", bps: 10 },
          { id: "c", bps: 10 },
          { id: "d", bps: 6 },
          { id: "e", bps: 4 },
        ],
        52,
      ).map((item) => item.bps),
    ).toEqual([22, 10, 10, 6, 4])
    // A gap rounding cannot explain is left alone.
    expect(reconcileBreakdown([{ id: "a", bps: 10 }], 40).map((item) => item.bps)).toEqual([10])
  })

  // One score per card, the gauge's; the market's second "Risk score" row is gone.
  it("shows one score per card, and a zero premium as a plain zero", () => {
    render(
      <RiskSection
        detail={{
          risk: {
            premiumBps: 0,
            level: "moderate",
            score: 38,
            headline: "WETH/USDC",
            summary: "",
            breakdown: [],
            metrics: [
              { id: "score:pairVolatility", label: "Pair volatility", value: "Volatile", points: 24 },
              { id: "score:poolDepth", label: "Pool depth", value: "$250K", points: 9.6 },
            ],
            factors: [{ id: "collateralRiskPremium", label: "Collateral risk premium", level: "low", value: "0.00% (0 bps)", description: "", ratesBorrow: true }],
          } as unknown as RiskAssessment,
        }}
      />,
    )
    expect(screen.getByTestId("risk-premium-figure").textContent).toBe("0 bps")
    expect(screen.getByText("(0.00% of base rate)")).toBeInTheDocument()
    expect(document.querySelector('[data-risk-row="riskScore"]')).toBeNull()
    expect(screen.getAllByRole("img", { name: /Risk gauge/ })).toHaveLength(1)
  })
})

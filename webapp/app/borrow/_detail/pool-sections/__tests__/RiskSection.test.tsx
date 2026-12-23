import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import type { RiskAssessment } from "@/app/lib/borrow-detail"
import { reconcileBreakdown, RiskSection } from "../RiskSection"

afterEach(cleanup)

const base: RiskAssessment = {
  premiumBps: 150,
  premiumBasis: "baseRate",
  level: "low",
  score: 8,
  headline: "1.50% collateral risk premium",
  summary: "",
  breakdown: [
    { id: "collateralRisk", label: "Collateral risk (% of base rate)", bps: 150, level: "low", description: "x" },
  ],
  metrics: [],
}

describe("RiskSection (Risk Module)", () => {
  it("shows only the premium and the key checks, each a row that opens to its explanation", () => {
    const { container } = render(
      <RiskSection
        detail={{
          risk: {
            ...base,
            factors: [
              {
                id: "collateralRiskPremium",
                label: "Collateral risk premium",
                level: "low",
                value: "1.50% (150 bps)",
                description: "Aave V4 collateral risk.",
                ratesBorrow: true,
              },
              { id: "keeperCoverage", label: "Keeper coverage", level: "moderate", value: "1", description: "Keepers." },
              { id: "liquidationDepth", label: "Liquidation depth", level: null, value: null, description: "Depth." },
              { id: "oraclePrice", label: "Oracle price", level: "low", value: "Live", translateValue: true, description: "Oracle." },
              { id: "capacityUsed", label: "Capacity used", level: "moderate", value: "84.0%", description: "Cap use." },
              { id: "debtLiquidity", label: "Debt reserve utilization", level: "low", value: "42.0%", description: "Lent out." },
              { id: "reportedDeficit", label: "Reported deficit", level: null, value: null, description: "Deficit." },
            ],
          },
        }}
      />,
    )
    expect(screen.getByText("Risk module")).toBeInTheDocument()
    // One level for the card, the gauge's: a "Moderate" check keeps its own pill, the card reads its score's "Low". The
    // premium's bps is the headline, its share of the base rate small beside it (Josue, 23 Dec); not green (R2#4).
    const figure = screen.getByTestId("risk-premium-figure")
    expect(figure).toHaveAttribute("data-risk-level", "low")
    expect(figure).not.toHaveClass("text-success")
    expect(figure.textContent).toBe("150 bps")
    expect(screen.getByText("(1.50% of base rate)")).toBeInTheDocument()
    expect([...container.querySelectorAll("[data-risk-row]")].map((row) => row.getAttribute("data-risk-row"))).toEqual([
      "collateralRiskPremium",
      "debtLiquidity",
      "capacityUsed",
    ])
    // The premium row states the share too.
    expect(screen.getAllByText(/1\.50% of base rate/).length).toBeGreaterThanOrEqual(1)
    // The long list of checks is not on the page.
    expect(screen.queryByText("Keeper coverage")).toBeNull()
    expect(screen.queryByText("Oracle price")).toBeNull()
    expect(screen.queryByText("Market checks")).toBeNull()
    expect(screen.queryByText(/Only the collateral risk premium changes the borrow rate/)).toBeNull()
    // The premium row carries the premium's name, so the headline does not repeat it.
    expect(screen.getAllByText("Collateral risk premium")).toHaveLength(1)
    // The "moderate" check shows on its own row only; the header pill and the gauge agree on "Low". The gauge reads the
    // premium on the one 10–50% band scale (riskScoreFromBps): 150 bps is 3/100 (22 Dec QA).
    expect(screen.getAllByText("Moderate")).toHaveLength(1)
    expect(screen.getByRole("img", { name: /Risk gauge: 3 out of 100 \(low\)/ })).toBeInTheDocument()
    expect(screen.queryByText("Cap use.")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Capacity used/ }))
    expect(screen.getByText("Cap use.")).toBeInTheDocument()
    // The old premium accordion row is gone: the premium is a Risk Module row now.
    expect(screen.queryByText("Collateral risk (% of base rate)")).toBeNull()
  })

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

  it("keeps the premium card without factors", () => {
    render(<RiskSection detail={{ risk: base }} />)
    expect(screen.getByText("Risk module")).toBeInTheDocument()
    expect(screen.getByText("Collateral risk (% of base rate)")).toBeInTheDocument()
  })

  it("hides the premium header on a card that only carries the rows", () => {
    render(
      <RiskSection
        detail={{
          risk: {
            premiumBps: 0,
            level: "low",
            score: 0,
            headline: "",
            summary: "",
            breakdown: [],
            metrics: [],
            factors: [{ id: "reportedDeficit", label: "Reported deficit", level: "low", value: "None", translateValue: true, description: "Deficit." }],
          },
        }}
      />,
    )
    expect(screen.queryByText("0.00%")).toBeNull()
    expect(screen.getByText("Reported deficit")).toBeInTheDocument()
    expect(screen.queryByText("Deficit.")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Reported deficit/ }))
    expect(screen.getByText("Deficit.")).toBeInTheDocument()
  })

  // R2#4: one score per card, the gauge's; the market's second "Risk score" row is gone.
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

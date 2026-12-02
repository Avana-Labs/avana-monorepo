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
  it("shows two rows, the premium and the market checks, each opening to its detail", () => {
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
            ],
          },
        }}
      />,
    )
    expect(screen.getByText("Risk Module")).toBeInTheDocument()
    expect(container.querySelectorAll("[data-risk-row]")).toHaveLength(2)
    expect(container.querySelector('[data-risk-row="collateralRiskPremium"]')).not.toBeNull()
    expect(container.querySelector('[data-risk-row="marketChecks"]')).not.toBeNull()
    expect(screen.getByText("1.50% (150 bps)")).toBeInTheDocument()
    // The checks stay folded until the row opens; the row says how many there are.
    expect(screen.getByText("3 checks")).toBeInTheDocument()
    // The premium row carries the premium's name, so the headline does not repeat it.
    expect(screen.getAllByText("Collateral risk premium")).toHaveLength(1)
    // A "moderate" check lifts the headline level above the premium's "low".
    expect(screen.getAllByText("Moderate")).toHaveLength(2)
    expect(screen.queryByText("Live")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Market checks/ }))
    expect(screen.getByText("Keeper coverage")).toBeInTheDocument()
    expect(screen.getByText("Not measured")).toBeInTheDocument()
    expect(screen.getByText("Live")).toBeInTheDocument()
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
    expect(screen.getByText("Risk Module")).toBeInTheDocument()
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
    fireEvent.click(screen.getByRole("button", { name: /Market checks/ }))
    expect(screen.getByText("Reported deficit")).toBeInTheDocument()
  })
})

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import type { RiskAssessment } from "@/app/lib/borrow-detail"
import { RiskSection } from "../RiskSection"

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
  it("renders the Risk Module rows with tags, values and help, replacing the premium breakdown row", () => {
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
    expect(container.querySelectorAll("[data-factor]")).toHaveLength(4)
    expect(screen.getByText("1.50% (150 bps)")).toBeInTheDocument()
    expect(screen.getByText("Sets borrow rate")).toBeInTheDocument()
    expect(screen.getAllByText("Sets borrow rate")).toHaveLength(1)
    expect(screen.getByText("Not measured")).toBeInTheDocument()
    expect(screen.getByText("Live")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "More information about Keeper coverage" })).toBeInTheDocument()
    // The old premium accordion row is gone: the premium is a Risk Module row now.
    expect(screen.queryByText("Collateral risk (% of base rate)")).toBeNull()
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
    expect(screen.getByText("Reported deficit")).toBeInTheDocument()
  })
})

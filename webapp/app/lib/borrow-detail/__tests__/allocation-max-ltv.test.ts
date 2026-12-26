import { describe, expect, it } from "vitest"
import { collateralFactorFromRiskParameters } from "@/app/lib/borrow-detail/convex-detail"

describe("a pool's factors from its risk parameters", () => {
  it("reads the listed LTV as the factor and the collateral factor, where liquidation starts, as the threshold", () => {
    const parameters = [
      { id: "collateralFactor", value: "80.00%" },
      { id: "ltv", value: "75.00%" },
      { id: "liquidationThreshold", value: "80.00%" },
    ]
    expect(collateralFactorFromRiskParameters(parameters)).toEqual({ collateralFactorPct: 75, liquidationThresholdPct: 80 })
  })

  it("keeps the collateral factor for both when the list has no LTV", () => {
    expect(collateralFactorFromRiskParameters([{ id: "collateralFactor", value: "78%" }])).toEqual({
      collateralFactorPct: 78,
      liquidationThresholdPct: 78,
    })
    expect(collateralFactorFromRiskParameters([])).toBeUndefined()
  })
})

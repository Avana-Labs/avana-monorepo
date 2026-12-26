import { describe, expect, it } from "vitest"
import { formatMaxLtvPct, maxLtvPctFromCollateralFactor } from "@/app/lib/borrow-market-rows"
import { borrowLimits } from "@/app/lib/borrow-system/borrow-limits"

describe("Max LTV", () => {
  it("is the borrow limit the forms stop at: the collateral factor over a health factor of 1.10", () => {
    expect(formatMaxLtvPct(75)).toBe("68%")
    expect(formatMaxLtvPct(85)).toBe("77%")
    expect(formatMaxLtvPct(90)).toBe("81%")
  })

  it("matches the Borrowing power a pledge review shows ($672 on $986 at 75%)", () => {
    const collateralUsd = 986.03
    const safe = borrowLimits({ liquidationValueUsd: collateralUsd * 0.75, debtUsd: 0, borrowPowerUsd: collateralUsd * 0.75, liquidityUsd: null }).safeUsd
    expect(Math.round(safe * 100) / 100).toBe(672.29)
    expect(Math.round(((collateralUsd * maxLtvPctFromCollateralFactor(75)) / 100) * 100) / 100).toBe(672.29)
    expect(maxLtvPctFromCollateralFactor(75)).toBeCloseTo(68.1818, 4)
  })

  it("never reads above the collateral factor when the liquidation threshold is higher", () => {
    expect(maxLtvPctFromCollateralFactor(70, 90)).toBe(70)
    expect(maxLtvPctFromCollateralFactor(78, 83)).toBeCloseTo(75.45, 2)
  })

  it("rounds down, never above where Max stops", () => {
    // 90 / 1.10 = 81.82%: Max stops there, so the table reads 81%.
    expect(formatMaxLtvPct(90)).toBe("81%")
    expect(formatMaxLtvPct(77, 77)).toBe("70%")
    expect(formatMaxLtvPct(70, 77)).toBe("70%")
  })

  it("is 0 for a market with no collateral factor", () => {
    expect(maxLtvPctFromCollateralFactor(0)).toBe(0)
    expect(maxLtvPctFromCollateralFactor(Number.NaN)).toBe(0)
  })
})

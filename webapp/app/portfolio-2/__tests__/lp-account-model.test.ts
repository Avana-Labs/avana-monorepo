import { describe, expect, it } from "vitest"
import { loopNetApy } from "@/app/lib/loop-system/read-model"
import { loopKindKey, lpAccountFigures, usageLevel, weightedBorrowAprPct, yearlyCashflow } from "../lp-account-model"

// The open LP card's figures (lp-row-final), shared by the Borrow and Loop tabs.
describe("lpAccountFigures", () => {
  it("reads the limit, the room left, the share used and the bar from collateral, debt, CF and LT", () => {
    const figures = lpAccountFigures({ collateralUsd: 18_240, debtUsd: 8_900, collateralFactorPct: 70, liquidationThresholdPct: 80 })
    expect(figures.borrowLimitUsd).toBeCloseTo(12_768)
    expect(figures.availableUsd).toBeCloseTo(3_868)
    expect(figures.usedPct).toBeCloseTo(69.705, 2)
    expect(figures.debtPctOfCollateral).toBeCloseTo(48.794, 2)
    // Debt 48.79% of collateral on a 0 → 80% scale, the tick at 70/80.
    expect(figures.barFillPct).toBeCloseTo(60.99, 2)
    expect(figures.tickPct).toBe(87.5)
  })

  it("uses Max LTV as the limit: a debt at the safe maximum reads 100% used and fills the bar to the tick", () => {
    // One factor for both, as Aave V4: Max LTV is 75 / 1.10 = 68.18%.
    const collateralUsd = 1_000
    const debtUsd = (collateralUsd * 75) / 100 / 1.1
    const figures = lpAccountFigures({ collateralUsd, debtUsd, collateralFactorPct: 75, liquidationThresholdPct: 75 })
    expect(figures.limitPct).toBeCloseTo(68.18, 2)
    expect(figures.borrowLimitUsd).toBeCloseTo(681.82, 2)
    expect(figures.usedPct).toBeCloseTo(100, 6)
    expect(figures.availableUsd).toBeCloseTo(0, 6)
    expect(figures.barFillPct).toBeCloseTo(figures.tickPct!, 6)
  })

  it("never shows less than $0 available, and keeps the bar inside its track past the threshold", () => {
    const figures = lpAccountFigures({ collateralUsd: 1_000, debtUsd: 900, collateralFactorPct: 70, liquidationThresholdPct: 80 })
    expect(figures.availableUsd).toBe(0)
    expect(figures.barFillPct).toBe(100)
  })

  it("leaves what a missing factor or no collateral needs null, never a guess", () => {
    expect(lpAccountFigures({ collateralUsd: 1_000, debtUsd: 100, collateralFactorPct: 70, liquidationThresholdPct: null })).toMatchObject({
      // Without a threshold the factor is both, as the forms read it: 70 / 1.10.
      borrowLimitUsd: 7_000 / 11,
      barFillPct: null,
      tickPct: null,
    })
    expect(lpAccountFigures({ collateralUsd: 1_000, debtUsd: 100, collateralFactorPct: undefined, liquidationThresholdPct: 80 })).toMatchObject({
      borrowLimitUsd: null,
      availableUsd: null,
      usedPct: null,
      tickPct: null,
      debtPctOfCollateral: 10,
    })
    expect(lpAccountFigures({ collateralUsd: 0, debtUsd: 0, collateralFactorPct: 70, liquidationThresholdPct: 80 }).usedPct).toBeNull()
  })
})

describe("usageLevel", () => {
  it("names the Used tag's level as the health bands do", () => {
    expect([0, 29.9, 30, 59.9, 60, 84.9, 85, 120].map(usageLevel)).toEqual([
      "safe",
      "safe",
      "moderate",
      "moderate",
      "watch",
      "watch",
      "danger",
      "danger",
    ])
    expect(usageLevel(null)).toBe("safe")
  })
})

describe("weightedBorrowAprPct", () => {
  it("weights several debts' rates by their size, and is null without debt", () => {
    expect(weightedBorrowAprPct([{ usd: 3_000, aprPct: 4 }, { usd: 1_000, aprPct: 8 }])).toBe(5)
    expect(weightedBorrowAprPct([])).toBeNull()
    expect(weightedBorrowAprPct([{ usd: 0, aprPct: 4 }])).toBeNull()
  })
})

describe("yearlyCashflow", () => {
  it("earns fees on the collateral, pays interest on the debt, and nets them over the collateral on Borrow", () => {
    const flow = yearlyCashflow({ collateralUsd: 18_240, debtUsd: 8_900, feeAprPct: 10, borrowAprPct: 5, baseUsd: 18_240 })
    expect(flow.earnUsd).toBeCloseTo(1_824)
    expect(flow.payUsd).toBeCloseTo(445)
    expect(flow.netPct).toBeCloseTo(7.56, 2)
  })

  it("pays nothing without debt, even with a quoted rate", () => {
    expect(yearlyCashflow({ collateralUsd: 1_000, debtUsd: 0, feeAprPct: 10, borrowAprPct: 5, baseUsd: 1_000 })).toEqual({
      earnUsd: 100,
      payUsd: 0,
      netPct: 10,
    })
  })

  // On Loop the net is over the deposit (collateral − debt), so it is the row's Net APY.
  it("nets a loop over its deposit to the loop's own net APY", () => {
    const collateralUsd = 60_935.34
    const debtUsd = 20_305
    const equity = collateralUsd - debtUsd
    const flow = yearlyCashflow({ collateralUsd, debtUsd, feeAprPct: 23.8, borrowAprPct: 4.85, baseUsd: equity })
    expect(flow.netPct).toBeCloseTo(loopNetApy(23.8, 4.85, collateralUsd / equity), 9)
  })
})

describe("loopKindKey", () => {
  it("names a loop by its market's kind", () => {
    expect(loopKindKey({ category: "stable" })).toBe("Stable Leverage")
    expect(loopKindKey({ category: "blue-chip" })).toBe("Blue-chip Leverage")
    expect(loopKindKey({ category: "smart" })).toBe("Smart Leverage")
    expect(loopKindKey({ category: undefined })).toBe("Leverage")
  })
})

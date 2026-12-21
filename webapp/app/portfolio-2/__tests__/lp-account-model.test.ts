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

  it("never shows less than $0 available, and keeps the bar inside its track past the threshold", () => {
    const figures = lpAccountFigures({ collateralUsd: 1_000, debtUsd: 900, collateralFactorPct: 70, liquidationThresholdPct: 80 })
    expect(figures.availableUsd).toBe(0)
    expect(figures.barFillPct).toBe(100)
  })

  it("leaves what a missing factor or no collateral needs null, never a guess", () => {
    expect(lpAccountFigures({ collateralUsd: 1_000, debtUsd: 100, collateralFactorPct: 70, liquidationThresholdPct: null })).toMatchObject({
      borrowLimitUsd: 700,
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
    expect(loopKindKey({ category: "stable" })).toBe("Stable loop")
    expect(loopKindKey({ category: "blue-chip" })).toBe("Blue-chip loop")
    expect(loopKindKey({ category: "smart" })).toBe("Smart loop")
    expect(loopKindKey({ category: undefined })).toBe("Loop")
  })
})

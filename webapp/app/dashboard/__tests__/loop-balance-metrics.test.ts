import { describe, expect, it } from "vitest"
import {
  buildLoopBalanceMetrics,
  buildLoopPositionLiveApy,
  type LoopBalanceRow,
} from "@/app/dashboard/dashboard-tab-metrics"

const YEAR_MS = 365 * 24 * 60 * 60 * 1000
const NOW = 10 * YEAR_MS

function row(partial: Partial<LoopBalanceRow> & Pick<LoopBalanceRow, "accountKey">): LoopBalanceRow {
  return { collateralValueUsd: 1_000, debtValueUsd: 500, healthFactor: 1.5, netApyPct: 10, ...partial }
}

describe("buildLoopBalanceMetrics — wallet aggregate formulas", () => {
  it("exposes Position Value, Leverage, combined Health Factor, and equity-weighted Net APY", () => {
    const balance = buildLoopBalanceMetrics(
      [
        row({ accountKey: "a", collateralValueUsd: 1_000, debtValueUsd: 500, healthFactor: 3.0, netApyPct: 10 }),
        row({ accountKey: "b", collateralValueUsd: 3_000, debtValueUsd: 1_500, healthFactor: 1.2, netApyPct: 2 }),
      ],
      NOW,
    )

    // Position Value = gross collateral sum
    expect(balance.positionValueUsd).toBeCloseTo(4_000, 6)
    // Net Value = equity
    expect(balance.netValueUsd).toBeCloseTo(2_000, 6)
    expect(balance.totalBorrowedUsd).toBeCloseTo(2_000, 6)
    // Leverage = gross / equity = 2
    expect(balance.leverageX).toBeCloseTo(2, 6)
    // Equity-weighted Net APY (not flat mean 6%)
    expect(balance.netApyPct).toBeCloseTo(4, 6)
    // Combined HF = liquidation value / debt = (500×3 + 1500×1.2) / 2000 — NOT min(3.0, 1.2) = 1.2
    expect(balance.healthFactor).toBeCloseTo(3_300 / 2_000, 6)
    expect(balance.healthFactor!).not.toBeCloseTo(1.2, 5)
    // Lowest Position Health reports the riskiest loop
    expect(balance.lowestHealthFactor).toBe(1.2)
    expect(balance.liquidationBufferUsd).toBeCloseTo(1_300, 6)
  })

  it("counts a shared account's debt and liquidation value once", () => {
    const balance = buildLoopBalanceMetrics(
      [
        row({ accountKey: "1:1", collateralValueUsd: 2_000, debtValueUsd: 1_000, healthFactor: 1.5 }),
        row({ accountKey: "1:1", collateralValueUsd: 1_000, debtValueUsd: 1_000, healthFactor: 1.5 }),
        row({ accountKey: "x", collateralValueUsd: 1_000, debtValueUsd: 500, healthFactor: 1.2 }),
      ],
      NOW,
    )
    expect(balance.positionValueUsd).toBe(4_000)
    expect(balance.totalBorrowedUsd).toBe(1_500)
    expect(balance.netValueUsd).toBe(2_500)
    expect(balance.leverageX).toBeCloseTo(1.6)
    expect(balance.healthFactor).toBeCloseTo((1_000 * 1.5 + 500 * 1.2) / 1_500, 6)
    expect(balance.lowestHealthFactor).toBe(1.2)
  })

  it("accrues Interest Earned from each loop's opening, and has none when an opening time is unknown", () => {
    const opened = buildLoopBalanceMetrics([row({ accountKey: "a", openedAtMs: NOW - YEAR_MS })], NOW)
    // equity 500 × 10% × 1 year
    expect(opened.interestEarnedUsd).toBeCloseTo(50, 6)
    expect(opened.interestPerYearUsd).toBeCloseTo(50, 6)
    expect(opened.accrualSinceMs).toBe(NOW)

    const chain = buildLoopBalanceMetrics([row({ accountKey: "a" })], NOW)
    expect(chain.interestEarnedUsd).toBeNull()
    expect(chain.interestPerYearUsd).toBeCloseTo(50, 6)
  })

  it("handles zero debt safely (null HF, 1× leverage when only equity)", () => {
    const balance = buildLoopBalanceMetrics(
      [row({ accountKey: "a", collateralValueUsd: 5_000, debtValueUsd: 0, healthFactor: null })],
      NOW,
    )
    expect(balance.healthFactor).toBeNull()
    expect(balance.lowestHealthFactor).toBeNull()
    expect(balance.totalBorrowedUsd).toBe(0)
    expect(balance.leverageX).toBeCloseTo(1, 6)
    expect(balance.netValueUsd).toBeCloseTo(5_000, 6)
    expect(balance.positionValueUsd).toBeCloseTo(5_000, 6)
  })

  it("returns zeros for an empty wallet", () => {
    expect(buildLoopBalanceMetrics([], NOW)).toEqual({
      netValueUsd: 0,
      positionValueUsd: 0,
      totalBorrowedUsd: 0,
      leverageX: 0,
      netApyPct: 0,
      healthFactor: null,
      lowestHealthFactor: null,
      liquidationBufferUsd: 0,
      interestEarnedUsd: 0,
      interestPerYearUsd: 0,
      accrualSinceMs: NOW,
    })
  })
})

describe("buildLoopPositionLiveApy", () => {
  it("carries the loop's net APY and its live carry terms", () => {
    const apy = buildLoopPositionLiveApy(
      { collateralValueUsd: 3_000, debtValueUsd: 1_000, netApyPct: 5, openedAtMs: NOW - YEAR_MS / 2 },
      NOW,
    )
    expect(apy.netApyPct).toBe(5)
    expect(apy.carry).toEqual({ ratePerYearUsd: 100, baseUsd: 50, accrualSinceMs: NOW })
  })

  it("has no carry when the opening time is unknown", () => {
    expect(
      buildLoopPositionLiveApy({ collateralValueUsd: 3_000, debtValueUsd: 1_000, netApyPct: 5 }, NOW).carry,
    ).toBeNull()
  })
})

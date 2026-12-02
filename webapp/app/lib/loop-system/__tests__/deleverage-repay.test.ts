import { describe, expect, it } from "vitest"
import {
  deleverageRepayInput,
  deleverageRepayUsdForTarget,
  deleverageTargetForRepayUsd,
} from "@/app/lib/loop-system/deleverage-repay"

// $10,000 of collateral, $8,000 of debt: 5x on $2,000 of equity.
const position = { collateralValueUsd: 10_000, debtValueUsd: 8_000 }

describe("deleverage repay amount", () => {
  it("turns the debt to repay into the target leverage, holding equity", () => {
    expect(deleverageTargetForRepayUsd(position, 4_000)).toBeCloseTo(3, 9)
    // All of the debt (or more) reaches 1x.
    expect(deleverageTargetForRepayUsd(position, 8_000)).toBe(1)
    expect(deleverageTargetForRepayUsd(position, 9_000)).toBe(1)
  })

  it("has no target without an amount or without debt", () => {
    expect(deleverageTargetForRepayUsd(position, 0)).toBeNull()
    expect(deleverageTargetForRepayUsd({ collateralValueUsd: 10_000, debtValueUsd: 0 }, 100)).toBeNull()
  })

  it("repays a position just above 1x, which the leverage ruler cannot reach", () => {
    // $570.67 of debt on $10,000: 1.06x.
    const low = { collateralValueUsd: 10_000, debtValueUsd: 570.67 }
    const target = deleverageTargetForRepayUsd(low, 300)!
    expect(target).toBeGreaterThan(1)
    expect(target).toBeLessThan(10_000 / (10_000 - 570.67))
  })

  it("inverts: the target back to the debt to repay, within 0 and the debt", () => {
    expect(deleverageRepayUsdForTarget(position, 3)).toBeCloseTo(4_000, 9)
    expect(deleverageRepayUsdForTarget(position, 1)).toBe(8_000)
    expect(deleverageRepayUsdForTarget(position, 6)).toBe(0)
  })

  it("writes the field text floored, never above what is owed", () => {
    expect(deleverageRepayInput(1.23456789)).toBe("1.234567")
    expect(deleverageRepayInput(570.679, 2)).toBe("570.67")
    expect(deleverageRepayInput(0)).toBe("")
  })
})

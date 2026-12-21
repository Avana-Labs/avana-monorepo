import { describe, expect, it } from "vitest"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { loopsOutsideBorrow } from "../loop-groups"

function loop(marketSlug: string, debtValueUsd: number, collateralValueUsd: number, debtSymbol = "GHO", borrowApy = 0.05) {
  return {
    position: { marketSlug, debtValueUsd, collateralValueUsd },
    market: { debt: { symbol: debtSymbol, borrowApy } },
  } as unknown as Pick<DashboardLoopRow, "position" | "market">
}

// C1: Borrowed counts every loan, the loops' too, without counting a chain loop's account twice.
describe("loopsOutsideBorrow", () => {
  it("counts the Sandbox's loops, whose accounts the Borrow tab does not hold", () => {
    const outside = loopsOutsideBorrow([loop("aave-gho", 4_000, 10_000), loop("weth-usdc", 2_500, 6_000)], new Set())
    expect(outside.debtUsd).toBe(6_500)
    expect(outside.collateralUsd).toBe(16_000)
    expect(outside.debts).toEqual([
      { symbol: "GHO", usd: 4_000, aprPct: 5 },
      { symbol: "GHO", usd: 2_500, aprPct: 5 },
    ])
  })

  it("leaves out a loop whose Borrow account already carries its debt (a chain loop)", () => {
    const outside = loopsOutsideBorrow([loop("weth-usdc", 2_500, 6_000)], new Set(["weth-usdc"]))
    expect(outside).toEqual({ debtUsd: 0, collateralUsd: 0, debts: [] })
  })

  it("counts a shared account's debt once, and each loop's own collateral", () => {
    const outside = loopsOutsideBorrow([loop("weth-usdc", 3_000, 5_000), loop("weth-usdc", 3_000, 4_000)], new Set())
    expect(outside.debtUsd).toBe(3_000)
    expect(outside.collateralUsd).toBe(9_000)
  })

  it("counts no loop outside the Borrow accounts on a chain, where each loop sits in one (Sepolia counted its debt twice)", () => {
    const outside = loopsOutsideBorrow([loop("weth-usdc", 1_346, 3_306)], new Set(), true)
    expect(outside).toEqual({ debtUsd: 0, collateralUsd: 0, debts: [] })
  })
})

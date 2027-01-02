import { describe, expect, it } from "vitest"
import {
  buildLoopOverCapPreviewUi,
  exceedsLoopCollateralCap,
  maxLoopCollateralAmount,
  loopOverCapReason,
  resolveLoopCollateralPriceUsd,
} from "@/app/lib/loop-system/collateral-limits"

describe("loop collateral limits", () => {
  it("derives the max amount from market liquidity and price", () => {
    expect(maxLoopCollateralAmount(8_400_000, 280)).toBe(30_000)
    expect(maxLoopCollateralAmount(5_000_000, 2_500)).toBe(2_000)
  })

  it("flags amounts over the cap and absurd/non-finite magnitudes", () => {
    const max = maxLoopCollateralAmount(8_400_000, 280)!
    expect(exceedsLoopCollateralCap(999_999_999, max)).toBe(true)
    expect(exceedsLoopCollateralCap(30_001, max)).toBe(true)
    expect(exceedsLoopCollateralCap(30_000, max)).toBe(false)
    expect(exceedsLoopCollateralCap(1, max)).toBe(false)
    expect(exceedsLoopCollateralCap(Number.POSITIVE_INFINITY, max)).toBe(true)
  })

  it("values at the live price only when it is a usable positive number", () => {
    expect(resolveLoopCollateralPriceUsd(0.9998, 1)).toBe(0.9998)
    expect(resolveLoopCollateralPriceUsd(0, 1)).toBe(1)
    expect(resolveLoopCollateralPriceUsd(Number.NaN, 1)).toBe(1)
    expect(resolveLoopCollateralPriceUsd(-1, 1)).toBe(1)
    expect(resolveLoopCollateralPriceUsd(undefined, 1)).toBe(1)
    expect(resolveLoopCollateralPriceUsd(null, 1)).toBe(1)
  })

  it("builds a blocked preview with a clear over-cap reason", () => {
    const ui = buildLoopOverCapPreviewUi({
      collateralSymbol: "USDC / USDT",
      borrowSymbol: "USDC",
      borrowAmount: 2_500_000,
      borrowPriceUsd: 1,
      marketLabel: "USDC / USDT · USDC",
      leverage: 5,
      maxBorrowAmount: 2_000,
    })

    expect(ui.allowed).toBe(false)
    expect(ui.blockedReason).toBe(loopOverCapReason("USDC", 2_000))
    expect(ui.blockedReason).toContain("more than the market can lend")
    expect(ui.blockedReason).toContain("2,000.00 USDC")
    expect(ui.validationErrors[0]).toBe(ui.blockedReason)
    expect(ui.metrics).toEqual([])
    // The fee row stays: the front-end fee of a loop on its borrow, in the borrowed token as the loop review reads it (it read "~ $…").
    expect(ui.platformFeeLabel).toMatch(/^[\d,]+\.\d{2} USDC$/)
  })
})

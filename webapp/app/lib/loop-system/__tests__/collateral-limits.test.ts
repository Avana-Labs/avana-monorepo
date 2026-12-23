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

  it("caps the max by the wallet-side budget when it is the smaller constraint", () => {
    expect(maxLoopCollateralAmount(8_400_000, 280, 12_500)).toBeCloseTo(12_500 / 280, 6)
    expect(maxLoopCollateralAmount(1_400, 280, 12_500)).toBeCloseTo(1_400 / 280, 6)
  })

  it("treats a zero budget as a zero cap, not an unknown cap", () => {
    const max = maxLoopCollateralAmount(8_400_000, 280, 0)
    expect(max).toBe(0)
    expect(exceedsLoopCollateralCap(1, max)).toBe(true)
  })

  it("returns null when liquidity or price is missing or non-finite", () => {
    expect(maxLoopCollateralAmount(0, 280)).toBeNull()
    expect(maxLoopCollateralAmount(8_400_000, 0)).toBeNull()
    expect(maxLoopCollateralAmount(Number.NaN, 280)).toBeNull()
    expect(maxLoopCollateralAmount(8_400_000, Number.POSITIVE_INFINITY)).toBeNull()
  })

  it("flags amounts over the cap and absurd/non-finite magnitudes", () => {
    const max = maxLoopCollateralAmount(8_400_000, 280)!
    expect(exceedsLoopCollateralCap(999_999_999, max)).toBe(true)
    expect(exceedsLoopCollateralCap(30_001, max)).toBe(true)
    expect(exceedsLoopCollateralCap(30_000, max)).toBe(false)
    expect(exceedsLoopCollateralCap(1, max)).toBe(false)
    expect(exceedsLoopCollateralCap(Number.POSITIVE_INFINITY, max)).toBe(true)
  })

  it("never blocks when no cap is known", () => {
    expect(exceedsLoopCollateralCap(999_999_999, null)).toBe(false)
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
    // The fee row stays: the front-end fee of a loop on its borrow.
    expect(ui.platformFeeLabel).toMatch(/^~ /)
  })

  it("translates the reason through t()", () => {
    const t = (key: string) => (key.startsWith("The loop borrows") ? "Trop emprunté. Max {amount}." : key)
    expect(loopOverCapReason("USDC", 10, t)).toBe("Trop emprunté. Max 10.00 USDC.")
  })
})

import { describe, expect, it } from "vitest"
import type { TransactionPreview } from "@/app/lib/borrow-system/contracts"
import { mapBorrowTransactionPreviewToActionUi } from "../adapters/borrow-preview-mapper"

const snapshot = (borrowedUsd6: bigint, capacityUsd6: bigint) => ({
  collateralValueUsd6: 135_540_000_000n,
  totalBorrowedUsd6: borrowedUsd6,
  availableBorrowCapacityUsd6: capacityUsd6,
  healthFactorWad: 3n * 10n ** 18n,
  currentLtvWad: 10n ** 17n,
})

function borrowPreview(allowed: boolean, validationErrors: string[] = []) {
  return {
    intent: { id: "borrow" },
    allowed,
    before: snapshot(0n, 74_243_330_000n),
    after: snapshot(10_000_000_000n, 64_243_330_000n),
    validationErrors,
    warnings: [],
  } as unknown as TransactionPreview
}

const borrowOptions = {
  symbol: "USDC",
  priceUsd: 1,
  marketLabel: "USDC / AAPLc",
  ratePct: 5,
  balanceLabel: "Available to borrow",
  balanceUsd: 74_243.33,
  maxBorrowUsd: 74_243.33,
}

describe("borrow max and market liquidity", () => {
  it("caps Max and Available to borrow at the asset's liquidity", () => {
    const result = mapBorrowTransactionPreviewToActionUi(borrowPreview(true), {
      ...borrowOptions,
      amountUsd: 10_000,
      availableLiquidityUsd: 43_000,
    })
    expect(result.maxAmount).toBe(43_000)
    expect(result.balanceValue).toBe("$43,000.00")
    expect(result.allowed).toBe(true)
  })

  it("blocks an amount above the liquidity and names liquidity as the limit", () => {
    const result = mapBorrowTransactionPreviewToActionUi(borrowPreview(true), {
      ...borrowOptions,
      amountUsd: 50_000,
      availableLiquidityUsd: 43_000,
    })
    expect(result.allowed).toBe(false)
    expect(result.blockedReason).toBe("Maximum safe borrow is $43,000.00, limited by available market liquidity.")
  })
})




import { describe, expect, it } from "vitest"
import type { TransactionPreview } from "@/app/lib/borrow-system/contracts"
import { mapBorrowRepayPreviewToActionUi } from "../adapters/borrow-preview-mapper"

const preview = {
  intent: { id: "repay-one-reserve" }, allowed: true,
  before: { totalBorrowedUsd6: 2001_500_000n, collateralValueUsd6: 5000_000_000n, availableBorrowCapacityUsd6: 1000_000_000n, healthFactorWad: 2n * 10n ** 18n },
  after: { totalBorrowedUsd6: 2000_500_000n, collateralValueUsd6: 5000_000_000n, availableBorrowCapacityUsd6: 1001_000_000n, healthFactorWad: 3n * 10n ** 18n },
  validationErrors: [], warnings: [],
} as unknown as TransactionPreview

describe("repay maximum with several debt reserves", () => {
  it("uses only the selected debt for Max and the remaining-debt summary", () => {
    const result = mapBorrowRepayPreviewToActionUi(preview, {
      symbol: "GHO", priceUsd: 1, amountUsd: 1, selectedDebtUsd: 1,
      yearlyInterestSavedUsd: 0, marketLabel: "USDC / USDT",
    })
    expect(result.maxAmount).toBe(1)
    expect(result.allowed).toBe(true)
    expect(result.metrics.find((metric) => metric.id === "remaining-debt")?.after).toBe("$0.00")
  })
})

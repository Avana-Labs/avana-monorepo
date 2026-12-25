import { describe, expect, it } from "vitest"
import type { TransactionPreview } from "@/app/lib/borrow-system/contracts"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { mapBorrowRepayPreviewToActionUi, reviewReceiptRows } from "../adapters/borrow-preview-mapper"
import { withChargedFeeToken } from "../adapters/loop-preview-mapper"

const repay = (amountUsd: number, walletBalance: number | null) =>
  mapBorrowRepayPreviewToActionUi(
    {
      intent: { id: "repay" },
      allowed: true,
      before: { totalBorrowedUsd6: 1_000_000_000n, collateralValueUsd6: 2_500_000_000n, availableBorrowCapacityUsd6: 500_000_000n, healthFactorWad: 2n * 10n ** 18n },
      after: { totalBorrowedUsd6: 600_000_000n, collateralValueUsd6: 2_500_000_000n, availableBorrowCapacityUsd6: 900_000_000n, healthFactorWad: 3n * 10n ** 18n },
      validationErrors: [],
      warnings: [],
    } as unknown as TransactionPreview,
    { symbol: "GHO", priceUsd: 1, amountUsd, selectedDebtUsd: 1_000, yearlyInterestSavedUsd: 5, marketLabel: "GHO / USDC", walletBalance },
  )

describe("Repay's Max", () => {
  it("is what the wallet can pay, fee included, when it holds less than the debt", () => {
    const max = repay(400, 500).maxAmount!
    expect(max).toBeLessThan(500)
    expect(max + frontendFeeUsd("repay", max)).toBeCloseTo(500, 6)
  })

  it("blocks an amount over the wallet's balance before Review", () => {
    expect(repay(400, 500).allowed).toBe(true)
    expect(repay(600, 500)).toMatchObject({ allowed: false, blockedReason: "The amount exceeds your wallet balance." })
  })
})

describe("a Sandbox loop's fee", () => {
  const preview = {
    tokenCollateral: true,
    platformFee: { action: "deleverage", usd: 6.5 },
    fees: [{ symbol: "CRV", amount: 48.61, usd: 6.5 }],
  } as unknown as LoopTransactionPreview

  it("is named in the token the ledger takes", () => {
    expect(withChargedFeeToken(preview, [{ assetId: "crv", amount: 10 }, { assetId: "usdc", amount: 50 }]).fees).toEqual([
      { symbol: "USDC", amount: 6.5, usd: 6.5 },
    ])
    expect(withChargedFeeToken(preview, [{ assetId: "crv", amount: 100 }]).fees).toEqual(preview.fees)
    expect(withChargedFeeToken(preview, null)).toBe(preview)
  })

  it("counts what the action sends first", () => {
    const sending = { ...preview, sends: [{ symbol: "CRV", amount: 80, usd: 10 }] }
    expect(withChargedFeeToken(sending, [{ assetId: "crv", amount: 100 }, { assetId: "gho", amount: 50 }]).fees?.[0]?.symbol).toBe("GHO")
  })
})

describe("a receipt's rows", () => {
  it("are the review's, as the action left them", () => {
    const rows = reviewReceiptRows(repay(400, null))
    expect(rows.map((row) => row.label)).toEqual([
      "Remaining Loan",
      "Net balance",
      "Borrowing power",
      "Health factor",
      "Market",
      "Interest saved (est. yearly)",
    ])
    expect(rows[0]!.value).toBe("$600.00")
  })
})

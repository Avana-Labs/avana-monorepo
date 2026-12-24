import { describe, expect, it } from "vitest"
import type { TransactionPreview } from "@/app/lib/borrow-system/contracts"
import type { LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { mapBorrowRepayPreviewToActionUi, repayMaxTokens, reviewReceiptRows } from "../adapters/borrow-preview-mapper"
import { mapLendDepositPreviewToActionUi, mapLendWithdrawPreviewToActionUi } from "../adapters/lend-preview-mapper"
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

  it("is the debt when the wallet holds enough, or is not read yet", () => {
    expect(repay(400, 5_000).maxAmount).toBe(1_000)
    expect(repay(400, null).maxAmount).toBe(1_000)
    expect(repayMaxTokens(1_000, 1, 0)).toBe(0)
  })

  it("blocks an amount over the wallet's balance before Review", () => {
    expect(repay(400, 500).allowed).toBe(true)
    expect(repay(600, 500)).toMatchObject({ allowed: false, blockedReason: "The amount exceeds your wallet balance." })
  })
})

describe("the Deposit APY of an Earn action", () => {
  const preview = {
    intent: { id: "earn" },
    allowed: true,
    before: { suppliedAmount: 100, suppliedValueUsd: 100, currentApy: 0.0352, interestEarned: 0, rewardsEarnedUsd: 0, totalEarnedUsd: 0 },
    after: { suppliedAmount: 200, suppliedValueUsd: 200, currentApy: 0.0352, interestEarned: 0, rewardsEarnedUsd: 0, totalEarnedUsd: 0 },
    validationErrors: [],
    warnings: [],
  } as unknown as LendTransactionPreview
  const shared = { symbol: "frxUSD", amount: 100, marketLabel: "frxUSD", balanceAmount: 1_000, assetPriceUsd: 1 }

  it("leaves the rewards to their own row", () => {
    const ui = mapLendDepositPreviewToActionUi(preview, { ...shared, rewardsApy: 0.01 })
    expect(ui.rateValue).toBe("2.52%")
    expect(ui.metrics.find((row) => row.id === "rewards")?.value).toBe("1.00%")
    expect(mapLendWithdrawPreviewToActionUi(preview, { ...shared, supplyApy: 0.0252 }).rateValue).toBe("2.52%")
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

  it("never names a token the action spends whole: a Max loop's fee leaves in another one", () => {
    const max = {
      ...preview,
      platformFee: { action: "loop", usd: 149.69 },
      fees: [{ symbol: "USDC", amount: 149.69, usd: 149.69 }],
      sends: [{ symbol: "USDC", amount: 26_410.93, usd: 26_410.93 }],
    }
    const usdc = { assetId: "usdc", amount: 26_410.93, valueUsd: 26_410.93 }
    const usdt = { assetId: "usdt", amount: 5_000, valueUsd: 5_000 }
    expect(withChargedFeeToken(max, [usdc, usdt]).fees).toEqual([{ symbol: "USDT", amount: 149.69, usd: 149.69 }])
    // No stablecoin left: its largest other token.
    expect(withChargedFeeToken(max, [usdc, { assetId: "eth", amount: 1, valueUsd: 2_000 }]).fees?.[0]?.symbol).toBe("ETH")
    expect(withChargedFeeToken(max, [usdc]).fees).toBeUndefined()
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

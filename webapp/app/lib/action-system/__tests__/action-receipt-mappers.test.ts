import { describe, expect, it } from "vitest"
import type { TransactionPreview } from "@/app/lib/borrow-system/contracts"
import type { LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import {
  mapBorrowSuccessToActionUi,
  mapBorrowTransactionPreviewToActionUi,
} from "../adapters/borrow-preview-mapper"
import { mapLendDepositPreviewToActionUi, mapLendWithdrawPreviewToActionUi } from "../adapters/lend-preview-mapper"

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

  it("names borrowing power when it is the smaller limit, whatever the engine's message says", () => {
    const result = mapBorrowTransactionPreviewToActionUi(borrowPreview(false, ["Not enough liquidity"]), {
      ...borrowOptions,
      amountUsd: 80_000,
      availableLiquidityUsd: 100_000,
    })
    expect(result.maxAmount).toBe(74_243.33)
    expect(result.blockedReason).toBe("Maximum safe borrow is $74,243.33, limited by available borrowing power.")
  })
})

// A12 (Josue, 3 Dec 2026): the Borrow card's summary shows the Borrow APY, the debt before → after and the fees with
// the health factor's bar; the borrowing power and the rest open under "Show more".
describe("borrow summary rows", () => {
  it("keeps the debt and the health factor up front and puts the borrowing power under Show more", () => {
    const result = mapBorrowTransactionPreviewToActionUi(borrowPreview(true), { ...borrowOptions, amountUsd: 10_000 })
    expect(result.rateLabel).toBe("Borrow APY")
    expect(result.metrics.filter((row) => row.priority !== "detail").map((row) => row.id)).toEqual([
      "total-debt",
      "health-factor",
    ])
    expect(result.metrics.filter((row) => row.priority === "detail").map((row) => row.id)[0]).toBe("borrowing-power")
  })
})

// S7-50: the title, the transaction, then rows. The rows carry the amount, what the wallet moved and the fee.
describe("receipt wording", () => {
  it("has no sentence, and hands on what the wallet moved", () => {
    const success = mapBorrowSuccessToActionUi({
      title: "Borrow successful",
      receiptHash: "sim-1",
      metrics: [],
      href: "/borrow",
      preview: {
        quoteId: "q",
        amountLabel: "10,000 USDC",
        amountUsd: 10_000,
        rateLabel: "",
        rateValue: "",
        marketValue: "",
        walletReceives: "9,990 USDC",
        platformFeeTokens: "10 USDC",
        platformFeeUsd: 10,
      },
    })
    expect(success.description).toBeUndefined()
    expect(success.receiptContext).toMatchObject({
      amountLabel: "10,000 USDC",
      walletReceives: "9,990 USDC",
      platformFeeTokens: "10 USDC",
      platformFeeUsd: 10,
    })
  })
})

function lendPreview(beforeApy: number, afterApy: number) {
  return {
    intent: { id: "lend" },
    allowed: true,
    before: { suppliedValueUsd: 0, currentApy: beforeApy, totalEarnedUsd: 0, rewardsEarnedUsd: 0 },
    after: { suppliedValueUsd: 1_000, currentApy: afterApy, totalEarnedUsd: 0, rewardsEarnedUsd: 0 },
    validationErrors: [],
    warnings: [],
  } as unknown as LendTransactionPreview
}

const lendOptions = { symbol: "USDC", amount: 1_000, marketLabel: "USDC · Core", balanceAmount: 5_000 }

describe("lend APY rows", () => {
  // S7-11, S7-46: a first deposit has earned nothing, so it has no rewards or earnings row.
  it("shows a first deposit's position and wallet, with no zero rows", () => {
    const result = mapLendDepositPreviewToActionUi(lendPreview(0.0458, 0.0458), { ...lendOptions, rewardsApy: 0 })
    expect(result.rateLabel).toBe("Deposit APY")
    expect(result.metrics.map((row) => row.id)).toEqual(["supplied-value", "wallet-balance"])
    expect(result.metrics.filter((row) => row.priority !== "detail").map((row) => row.id)).toEqual(["supplied-value", "wallet-balance"])
  })

  // C22 (3 Dec 2026): Show more's "APY" row repeated the Deposit APY, so the deposit has none, whatever the rate does.
  it("adds no second APY row next to the Deposit APY", () => {
    const result = mapLendDepositPreviewToActionUi(lendPreview(0.05, 0.0458), { ...lendOptions, rewardsApy: 0 })
    expect(result.rateValue).toBe("4.58%")
    expect(result.metrics.map((row) => row.label)).not.toContain("APY")
  })

  // 22 Dec QA: the Earn row and Key Statistics showed "+1.17%" under the APY, the deposit summary did not.
  it("shows the APY's risk premium in green right under the Deposit APY, as the Earn row does", () => {
    const result = mapLendDepositPreviewToActionUi(lendPreview(0.048, 0.048), { ...lendOptions, rewardsApy: 0, riskPremiumApy: 0.0117 })
    const premium = result.metrics.find((row) => row.id === "risk-premium")
    expect(premium).toMatchObject({ label: "Risk premium", value: "+1.17%", tone: "positive", priority: "detail" })
    const none = mapLendDepositPreviewToActionUi(lendPreview(0.048, 0.048), { ...lendOptions, rewardsApy: 0, riskPremiumApy: 0 })
    expect(none.metrics.some((row) => row.id === "risk-premium")).toBe(false)
  })

  it("shows an unchanged withdraw APY once", () => {
    const result = mapLendWithdrawPreviewToActionUi(lendPreview(0.0458, 0.0458), lendOptions)
    expect(result.rateLabel).toBe("Deposit APY")
    expect(result.rateValue).toBe("4.58%")
    expect(result.metrics.map((row) => row.label)).not.toContain("APY")
  })
})

describe("Withdraw's supply", () => {
  it("reads once, as the Supplied row: no Remaining supply row that says the same (S7-45)", () => {
    const preview = lendPreview(0.0458, 0.0458)
    preview.after = { ...preview.after, suppliedAmount: 25_944.62, suppliedValueUsd: 25_920 }
    const result = mapLendWithdrawPreviewToActionUi(preview, { ...lendOptions, symbol: "GHO" })
    expect(result.metrics.find((row) => row.label === "Deposited")?.after).toContain("25,944.62 GHO")
    expect(result.rateLabel).not.toBe("Remaining supply")
  })
})

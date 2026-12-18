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
    expect(result.balanceValue).toBe("$43,000")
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

// A12 (Josue, 3 Dec 2026): the Borrow card's summary shows the Borrow APR, the debt before → after and the fees with
// the health factor's bar; the borrowing power and the rest open under "Show more".
describe("borrow summary rows", () => {
  it("keeps the debt and the health factor up front and puts the borrowing power under Show more", () => {
    const result = mapBorrowTransactionPreviewToActionUi(borrowPreview(true), { ...borrowOptions, amountUsd: 10_000 })
    expect(result.rateLabel).toBe("Borrow APR")
    expect(result.metrics.filter((row) => row.priority !== "detail").map((row) => row.id)).toEqual([
      "total-debt",
      "health-factor",
    ])
    expect(result.metrics.filter((row) => row.priority === "detail").map((row) => row.id)[0]).toBe("borrowing-power")
  })
})

describe("receipt wording", () => {
  const success = (description: string, amountLabel: string) =>
    mapBorrowSuccessToActionUi({
      title: "Borrow successful",
      description,
      receiptHash: "sim-1",
      metrics: [],
      href: "/borrow",
      preview: { quoteId: "q", amountLabel, amountUsd: 10_000, rateLabel: "", rateValue: "", marketValue: "" },
    })

  it("states the token amount for every action; the USD value has its own row", () => {
    expect(success("$10,000.00 processed.", "10,000 USDC").description).toBe("10,000 USDC processed.")
    expect(success("1,000 USDC processed.", "1,000 USDC").description).toBe("1,000 USDC processed.")
  })

  it("keeps the caller's line when the amount is not in a token", () => {
    expect(success("$43.75 processed.", "$43.75").description).toBe("$43.75 processed.")
    expect(success("$5.00 processed.", "25%").description).toBe("$5.00 processed.")
    expect(success("Your loop now runs at 3.00x.", "$1,000").description).toBe("Your loop now runs at 3.00x.")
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
  // Josue, 2 and 3 Dec 2026: every row a first deposit used to show is back, the zero ones included; the supplied value
  // shows with the Deposit APY, the rest under "Show more".
  it("keeps the earnings rows of a first deposit under Show more, next to the Deposit APY row", () => {
    const result = mapLendDepositPreviewToActionUi(lendPreview(0.0458, 0.0458), { ...lendOptions, rewardsApy: 0 })
    expect(result.rateLabel).toBe("Deposit APY")
    expect(result.metrics.map((row) => row.id)).toEqual(["supplied-value", "wallet-balance", "rewards", "rewards-earned", "total-earned"])
    expect(result.metrics.filter((row) => row.priority !== "detail").map((row) => row.id)).toEqual(["supplied-value", "wallet-balance"])
  })

  // C22 (3 Dec 2026): Show more's "APY" row repeated the Deposit APY, so the deposit has none, whatever the rate does.
  it("adds no second APY row next to the Deposit APY", () => {
    const result = mapLendDepositPreviewToActionUi(lendPreview(0.05, 0.0458), { ...lendOptions, rewardsApy: 0 })
    expect(result.rateValue).toBe("4.58%")
    expect(result.metrics.map((row) => row.label)).not.toContain("APY")
  })

  it("shows an unchanged withdraw APY once", () => {
    const result = mapLendWithdrawPreviewToActionUi(lendPreview(0.0458, 0.0458), lendOptions)
    const row = result.metrics.find((entry) => entry.id === "apy-impact")
    expect(row?.label).toBe("APY")
    expect(row?.before).toBeUndefined()
  })
})

describe("Withdraw's Remaining supply", () => {
  // Josue, 18 Dec 2026: "25,944.62 GHO ($25,920)" wrapped on the phone receipt; it reads as the review's rows do.
  it("is one short piece: the token amount compact, the symbol once, no dollars in brackets", () => {
    const preview = lendPreview(0.0458, 0.0458)
    preview.after = { ...preview.after, suppliedAmount: 25_944.62, suppliedValueUsd: 25_920 }
    const result = mapLendWithdrawPreviewToActionUi(preview, { ...lendOptions, symbol: "GHO" })
    expect(result.rateLabel).toBe("Remaining supply")
    expect(result.rateValue).toBe("25.94K GHO")
  })
})

import { describe, expect, it } from "vitest"
import { lendDepositMax, lendWithdrawCloses, sandboxDepositAmount } from "@/app/lib/action-system/adapters/lend-preview-mapper"
import { lendReceiptRows, withdrawEarnedRows } from "@/app/components/action-page/lend-action-page-client"
import { mapBorrowSuccessToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { mapLendDepositPreviewToActionUi, mapLendWithdrawPreviewToActionUi } from "@/app/lib/action-system/adapters/lend-preview-mapper"
import type { LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"

// The receipt says what the wallet received, the fee and what the deposit earned; the review's other rows stay there.
describe("withdrawEarnedRows", () => {
  it("freezes the live accrued earnings at submit time", () => {
    const year = 365 * 24 * 3600 * 1000
    const rows = withdrawEarnedRows(
      [
        {
          id: "earnings",
          label: "Accrued earnings",
          value: "$0.00 → $0.00",
          liveUsd: {
            anchorMs: 0,
            before: { baseUsd: 0, ratePerYearUsd: 3.65 },
            after: { baseUsd: 0, ratePerYearUsd: 3.4 },
          },
        },
      ],
      year / 12,
    )
    // The review's own label: the receipt row reads as the review's.
    expect(rows).toEqual([{ id: "earned", label: "Accrued earnings", value: "$0.30" }])
  })

  it("has no row without earnings", () => {
    expect(withdrawEarnedRows([{ id: "supplied-remaining", label: "Supplied", value: "25,896.1 GHO" }])).toEqual([])
  })
})

// The withdraw review listed Deposited, Deposit APY 4.05%, Risk premium +0.99% and Market; the receipt only
// the amount and its costs. Review rows = receipt rows.
describe("the withdraw receipt", () => {
  const preview = {
    intent: { id: "withdraw" },
    allowed: true,
    before: { suppliedAmount: 20_000, suppliedValueUsd: 20_000, currentApy: 0.0504, interestEarned: 0 },
    after: { suppliedAmount: 19_990, suppliedValueUsd: 19_990, currentApy: 0.0504, interestEarned: 0 },
    validationErrors: [],
    warnings: [],
  } as unknown as LendTransactionPreview
  const review = mapLendWithdrawPreviewToActionUi(preview, {
    symbol: "GHO",
    amount: 10,
    marketLabel: "GHO · Core",
    balanceAmount: 20_000,
    assetPriceUsd: 1,
    supplyApy: 0.0504,
    riskPremiumApy: 0.0099,
  })

  it("states the Deposit APY with its green premium, as Deposit does", () => {
    expect(review.rateLabel).toBe("Deposit APY")
    expect(review.rateValue).toBe("4.05%")
    expect(review.metrics.find((row) => row.id === "risk-premium")).toMatchObject({ value: "+0.99%", tone: "positive" })
    const success = mapBorrowSuccessToActionUi({
      title: "Withdraw successful",
      receiptHash: "sim-1",
      metrics: review.metrics,
      href: "/portfolio",
      preview: review,
    })
    expect(success.receiptContext).toMatchObject({ rateLabel: "Deposit APY", rateValue: "4.05%", ratePremium: "+0.99%" })
  })

  it("keeps the review's balance and market rows", () => {
    const rows = lendReceiptRows(review)
    expect(rows.map((row) => row.label)).toEqual(["Net balance", "Market"])
    expect(rows[0]!.value).toContain("19,990")
    expect(rows[0]!.value).toContain("GHO")
    expect(rows[1]!.value).toBe("GHO · Core")
  })
})

describe("the full withdraw receipt", () => {
  const preview = {
    intent: { id: "withdraw-all" },
    allowed: true,
    before: { suppliedAmount: 999.53, suppliedValueUsd: 999.53, currentApy: 0.0293, interestEarned: 1.25 },
    after: { suppliedAmount: 0, suppliedValueUsd: 0, currentApy: 0, interestEarned: 0 },
    validationErrors: [],
    warnings: [],
  } as unknown as LendTransactionPreview
  const review = mapLendWithdrawPreviewToActionUi(preview, {
    symbol: "GHO",
    amount: 999.53,
    marketLabel: "GHO",
    balanceAmount: 999.53,
    assetPriceUsd: 1,
    supplyApy: 0.0293,
    riskPremiumApy: 0.0055,
  })

  it("closes the position", () => {
    expect(lendWithdrawCloses(preview)).toBe(true)
  })

  it("lists the interest earned and the market, never an empty balance", () => {
    const rows = lendReceiptRows(review, Date.now(), { closed: true })
    expect(rows.map((row) => row.label)).toEqual(["Interest earned", "Market"])
    expect(rows[0]!.value).toBe("$1.25")
  })
})

// The same rule for a deposit: its receipt dropped the balance, Wallet balance, Market and Lifetime earnings.
describe("the deposit receipt", () => {
  const preview = {
    intent: { id: "deposit" },
    allowed: true,
    before: { suppliedAmount: 54_597.51, suppliedValueUsd: 54_597.51, currentApy: 0.0284, totalEarnedUsd: 10.84, rewardsEarnedUsd: 0 },
    after: { suppliedAmount: 54_607.51, suppliedValueUsd: 54_607.51, currentApy: 0.0284, totalEarnedUsd: 10.84, rewardsEarnedUsd: 0 },
    validationErrors: [],
    warnings: [],
  } as unknown as LendTransactionPreview
  const review = mapLendDepositPreviewToActionUi(preview, {
    symbol: "USDT",
    amount: 10,
    marketLabel: "USDT · Core",
    balanceAmount: 15_009.99,
    rewardsApy: 0,
    riskPremiumApy: 0.005,
    assetPriceUsd: 1,
  })

  it("keeps the review's rows in its order, each where it ended, the premium under the APY only", () => {
    const rows = lendReceiptRows(review)
    expect(rows.map((row) => row.label)).toEqual(["Net balance", "Wallet balance", "Market", "Lifetime earnings"])
    expect(rows[0]!.value).toContain("54,607.51 USDT")
    expect(rows[1]!.value).toContain("USDT")
    expect(rows[1]!.value).not.toContain("→")
    expect(rows[2]!.value).toBe("USDT · Core")
    expect(rows[3]!.value).toBe("$10.84")
    const success = mapBorrowSuccessToActionUi({ title: "Deposit successful", receiptHash: "sim-2", metrics: review.metrics, href: "/portfolio", preview: review })
    expect(success.receiptContext).toMatchObject({ rateLabel: "Deposit APY", ratePremium: "+0.50%" })
  })
})

// A first deposit: nothing held reads "—", never "0.00"; the premium row explains itself as its neighbours do.
describe("a first deposit's review", () => {
  const preview = {
    intent: { id: "deposit" },
    allowed: true,
    before: { suppliedAmount: 0, suppliedValueUsd: 0, currentApy: 0.0284, totalEarnedUsd: 0, rewardsEarnedUsd: 0 },
    after: { suppliedAmount: 0.05, suppliedValueUsd: 2_545, currentApy: 0.0284, totalEarnedUsd: 0, rewardsEarnedUsd: 0 },
    validationErrors: [],
    warnings: [],
  } as unknown as LendTransactionPreview
  const review = mapLendDepositPreviewToActionUi(preview, {
    symbol: "cbBTC",
    amount: 0.05,
    marketLabel: "cbBTC · BTC Based",
    balanceAmount: 0.11,
    rewardsApy: 0,
    riskPremiumApy: 0.0029,
    assetPriceUsd: 50_900,
  })

  it("starts the net balance at a dash", () => {
    const balance = review.metrics.find((row) => row.label === "Net balance")!
    expect(balance.before).toBe("—")
    expect(balance.after).toContain("0.05 cbBTC")
    expect(balance.value.startsWith("— → ")).toBe(true)
  })

  it("gives the risk premium row its info text", () => {
    expect(review.metrics.find((row) => row.id === "risk-premium")?.tooltip).toMatch(/risk premiums add to the Deposit APY/)
  })
})

// The fee is pulled on top of a deposit: Max on the whole balance reverted on chain.
describe("lendDepositMax", () => {
  it("leaves the fee in the wallet", () => {
    const max = lendDepositMax(1_000, 1)
    expect(max).toBeLessThan(1_000)
    expect(max + frontendFeeUsd("supply", max)).toBeLessThanOrEqual(1_000)
    expect(max).toBeGreaterThan(998.9)
  })

  it("is sent whole in the Sandbox though the field shows it at two decimals", () => {
    const max = lendDepositMax(5_000.123456, 1)
    const shown = Math.floor(max * 100) / 100
    expect(shown).toBeLessThan(max)
    const sent = sandboxDepositAmount(shown, 5_000.123456, 1)
    expect(5_000.123456 - sent - frontendFeeUsd("supply", sent)).toBeLessThan(2e-6)
    expect(sandboxDepositAmount(100, 5_000.123456, 1)).toBe(100)
    expect(sandboxDepositAmount(0.5, 0, 1)).toBe(0.5)
  })

  it("fills the balance with the deposit and its fee, leaving no dust", () => {
    // 25,000 USDC at 10 bps: 24,975.02 + its fee is the balance to the cent, not 24,975 + 24.98 leaving 0.03 behind.
    const max = lendDepositMax(25_000, 1)
    const total = max + frontendFeeUsd("supply", max)
    expect(total).toBeLessThanOrEqual(25_000 + 1e-6)
    expect(25_000 - total).toBeLessThan(0.005)
    expect(max).toBeCloseTo(25_000 / 1.001, 6)
  })
})

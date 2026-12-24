import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { PositionPreview, actionSummaryRows, claimSummaryRows } from "@/app/components/action-page/action-metrics"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import {
  mapLendDepositPreviewToActionUi,
  mapLendWithdrawPreviewToActionUi,
} from "@/app/lib/action-system/adapters/lend-preview-mapper"
import {
  mapBorrowRemovePreviewToActionUi,
  mapBorrowRepayPreviewToActionUi,
  mapBorrowSupplyPreviewToActionUi,
  mapBorrowTransactionPreviewToActionUi,
} from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { mapBorrowRewardsClaimPreviewToActionUi } from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"
import {
  mapLoopClosePreviewToActionUi,
  mapLoopDeleveragePreviewToActionUi,
  mapLoopPreviewToActionUi,
} from "@/app/lib/action-system/adapters/loop-preview-mapper"
import { mapRewardsRedeemPreviewToActionUi } from "@/app/lib/action-system/adapters/rewards-preview-mapper"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { ACTION_INFO_TOOLTIPS } from "@/app/lib/action-system/metric-tooltips"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"
import { increaseSummaryRows } from "@/app/borrow/_detail/sidebars/PledgedLiquidityIncrease"

afterEach(cleanup)

/** The estimate the stages add (`useNetworkCostLabel`); the summary only shows it. */
const NETWORK = "~ $0.42"
const withNetwork = (preview: ActionPreviewUi): ActionPreviewUi => ({ ...preview, networkCostLabel: NETWORK })

/** The labels of the summary rows in `container`, in order. */
const labelsIn = (container: HTMLElement) =>
  within(container)
    .queryAllByTestId(/^metric-/)
    .map((row) => row.querySelector("span")?.textContent ?? "")

/**
 * Every review lists the position's figures, the action's own rows, then the costs; past nine rows the last of them go
 * under a closed "Show more" (Josue, 24 Dec), never the health factor or the costs.
 */
function expectSummary(rows: ActionMetricRow[], given: { rows: string[]; more?: string[] }) {
  const { unmount } = render(<PositionPreview rows={rows} />)
  const card = screen.getByTestId("action-summary-rows")
  const toggle = screen.queryByTestId("action-summary-more-toggle")
  expect(labelsIn(card)).toEqual(given.rows.filter((label) => !given.more?.includes(label)))
  expect(Boolean(toggle)).toBe(Boolean(given.more))
  if (toggle) {
    expect(toggle).toHaveTextContent("Show more")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(toggle)
    expect(toggle).toHaveTextContent("Show less")
    expect(labelsIn(card)).toEqual(given.rows)
  }
  unmount()
}

const lendPreview = (before: number, after: number, earned = 0) =>
  ({
    intent: { id: "lend" },
    allowed: true,
    before: { suppliedValueUsd: before, suppliedAmount: before, interestEarned: earned, currentApy: 0.0386, totalEarnedUsd: earned, rewardsEarnedUsd: 0 },
    after: { suppliedValueUsd: after, currentApy: 0.0386, totalEarnedUsd: earned, rewardsEarnedUsd: 0 },
    maxWithdrawable: 1.5,
    validationErrors: [],
    warnings: [],
  }) as never

const snapshot = (borrowedUsd6: bigint, capacityUsd6: bigint, collateralUsd6 = 135_540_000_000n) => ({
  collateralValueUsd6: collateralUsd6,
  totalBorrowedUsd6: borrowedUsd6,
  availableBorrowCapacityUsd6: capacityUsd6,
  healthFactorWad: 3n * 10n ** 18n,
  currentLtvWad: 10n ** 17n,
})

const borrowPreview = (before: ReturnType<typeof snapshot>, after: ReturnType<typeof snapshot>) =>
  ({ intent: { id: "borrow" }, allowed: true, before, after, validationErrors: [], warnings: [] }) as never

function loopPreview(overrides: Partial<LoopTransactionPreview> = {}): LoopTransactionPreview {
  return {
    intent: { id: "loop-1", actionType: "loop", walletId: "0xabc", marketSlug: "v4-usdc-usdt", positionId: "loop:1", targetLeverage: 2.5, requestedAt: 0 },
    allowed: true,
    warnings: [],
    validationErrors: [],
    riskLabel: "safe",
    before: { collateralValueUsd: 10_000, debtValueUsd: 0, leverage: 1, ltv: 0, healthFactor: "infinity", netApy: 0.08 },
    after: { collateralValueUsd: 25_000, debtValueUsd: 15_000, leverage: 2.5, ltv: 0.6, healthFactor: 1.5, netApy: 0.12 },
    stepCount: 2,
    collateralFactor: 0.9,
    amounts: { borrowedUsd: 15_000, repaidUsd: 15_000, liquidityValueChangeUsd: 14_998, returnedUsd: 9_990 },
    rates: { swapFeeApr: 0.08, borrowApy: 0.05 },
    executionCostUsd: 0.75,
    otherSymbol: "USDT",
    trade: { sold: 7_500, soldSymbol: "USDC", bought: 7_499, boughtSymbol: "USDT", rate: 0.99987, priceDifferencePct: 0.01 },
    platformFee: { action: "loop", usd: 15 },
    ...overrides,
  } as LoopTransactionPreview
}
const identity = (key: string) => key

describe("Lend summaries", () => {
  it("Deposit: the earnings, the balance and what the wallet sends, then the rate, the market and the fees", () => {
    const preview = mapLendDepositPreviewToActionUi(lendPreview(0, 1_934), {
      symbol: "ETH",
      amount: 1,
      marketLabel: "ETH · Volatile · Native",
      balanceAmount: 7.6969,
      rewardsApy: 0,
    })
    // C22: no "APY" row under Show more, which only repeated the Deposit APY.
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      rows: ["Annual projected earnings", "Net balance", "Wallet balance", "You send", "Deposit APY", "Market", "Avana fee", "Network Fee"],
    })
  })

  // S7-20: no rate is marked "Preview" any more; the summary states the market's own rate.
  it("Deposit: the rate is the market's own, with no Preview label", () => {
    const options = { symbol: "USDT", amount: 1, marketLabel: "USDT", balanceAmount: 5, rewardsApy: 0 }
    const real = mapLendDepositPreviewToActionUi(lendPreview(0, 1), options)
    expect(real.rateValue).toBe("3.86%")
    const plain = render(<PositionPreview rows={actionSummaryRows(withNetwork(real))} />)
    expect(plain.getByTestId("metric-deposit-apy").textContent).toContain("3.86%")
    expect(plain.container.textContent).not.toContain("Preview")
  })

  it("Withdraw: the position left, what the wallet gets, then the fees", () => {
    const preview = mapLendWithdrawPreviewToActionUi(lendPreview(3_000, 2_000, 12), {
      symbol: "ETH",
      amount: 0.5,
      marketLabel: "ETH · Volatile · Native",
      balanceAmount: 1.5,
    })
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      rows: ["Position APY", "Annual projected earnings", "Net balance", "You receive", "Market", "Interest earned", "Avana fee", "Network Fee"],
    })
  })
})

describe("Borrow summaries", () => {
  const market = "WETH / USDC"

  it("Borrow: the position's figures and the fees; the rate, market and LTV under Show more", () => {
    const preview = mapBorrowTransactionPreviewToActionUi(
      borrowPreview(snapshot(0n, 74_243_330_000n), snapshot(10_000_000_000n, 64_243_330_000n)),
      { symbol: "USDC", priceUsd: 1, marketLabel: market, ratePct: 5, balanceLabel: "Available", balanceUsd: 74_243, maxBorrowUsd: 74_243, amountUsd: 10_000 },
    )
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      rows: ["Borrowing power", "Net balance", "Health factor", "Liquidation price", "Total debt", "You receive", "Borrow APY", "Market", "LTV", "Net collateral", "Avana fee", "Network Fee"],
      more: ["Borrow APY", "Market", "LTV", "Net collateral"],
    })
  })

  it("Repay: the loan left first, then the position, the interest saved and the fees", () => {
    const preview = mapBorrowRepayPreviewToActionUi(
      borrowPreview(snapshot(1_000_000_000n, 0n), snapshot(900_000_000n, 0n)),
      { symbol: "USDC", amountUsd: 100, marketLabel: market, priceUsd: 1, selectedDebtUsd: 1_000, yearlyInterestSavedUsd: 5 },
    )
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      rows: ["Remaining Loan", "Borrowing power", "Net balance", "Health factor", "You send", "Market", "Interest saved (est. yearly)", "Avana fee", "Network Fee"],
    })
  })

  it("Pledge: the borrowing power, the max LTV and the fees", () => {
    const preview = mapBorrowSupplyPreviewToActionUi(
      borrowPreview(snapshot(0n, 0n, 0n), snapshot(0n, 800_000_000n, 1_000_000_000n)),
      {
        symbol: "LP",
        amountUsd: 1_000,
        marketLabel: market,
        poolLabel: market,
        collateralSymbol: "WETH",
        borrowSymbol: "USDC",
        collateralFactorPct: 80,
        riskPremiumPct: 5,
        availableUsd: [0, 800],
        borrowableAssetsLabel: "USDC, GHO",
        borrowableAssetSymbols: ["USDC", "GHO"],
        walletBalanceUsd: 5_000,
      },
    )
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      rows: ["Borrowing power", "Net balance", "Health factor", "You send", "Max LTV", "Market", "Borrowable assets", "Collateral risk premium", "Avana fee", "Network Fee"],
      more: ["Borrowable assets", "Collateral risk premium"],
    })
  })

  it("Remove: the position left and the fees, no rate of a position on its way out (S7-40)", () => {
    const preview = mapBorrowRemovePreviewToActionUi(
      borrowPreview(snapshot(0n, 800_000_000n, 1_000_000_000n), snapshot(0n, 600_000_000n, 750_000_000n)),
      { percent: 25, safePercent: 80, removeUsd: 250, marketLabel: market },
    )
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      rows: ["Borrowing power", "Net balance", "Health factor", "Net collateral", "You receive", "Market", "Avana fee", "Network Fee"],
    })
  })

  // A6: a fee claim's total reads "Total fees"; Umbrella keeps "Claim total" (decision 10).
  it("Collect fees: the total, each token, the market and the costs", () => {
    const preview = mapBorrowRewardsClaimPreviewToActionUi({
      allowed: true,
      claimUsd: 111.1,
      marketLabel: market,
      tokenTotals: { USDC: 68.99, WETH: 42.11 },
    })
    expectSummary(claimSummaryRows(withNetwork(preview)), {
      rows: ["Total fees", "USDC", "WETH", "You receive", "Market", "Avana fee", "Network Fee"],
    })
    // Its tooltip speaks of the LP fees collected; a rewards claim's "Claim total" keeps the rewards one.
    expect(claimSummaryRows(preview)[0]?.tooltip).toBe(ACTION_INFO_TOOLTIPS.feesTotal)
    expect(claimSummaryRows({ ...preview, rateLabel: "Claim total" })[0]?.tooltip).toBe(ACTION_INFO_TOOLTIPS.claimTotal)
  })
})

// The A12 audit (3 Dec 2026): the two screens the first list missed.
describe("Borrow pool Increase and Rewards Redeem summaries", () => {
  it("Increase: the fees (each token added is its own card); the minimums and the slippage", () => {
    const rows = increaseSummaryRows(
      { expected: ["100", "0.03"], min: ["99", "0.0297"], feeLabel: "0.1 USDC" },
      ["USDC", "WETH"],
      NETWORK,
    )
    expectSummary(rows, {
      rows: ["Minimum received", "Max slippage", "Avana fee", "Network Fee"],
    })
  })

  it("Redeem: the discount, when it ends and the AVA left; no fee, since nothing goes on chain", () => {
    const preview = mapRewardsRedeemPreviewToActionUi({
      allowed: true,
      points: 1_000,
      labels: { points: "1,300 AVA", discount: "2 bps off", validUntil: "Dec 10", pointsLeft: "300 AVA" },
    })
    expectSummary(actionSummaryRows(preview), {
      rows: ["Valid until", "Fee discount", "AVA left"],
    })
    expect(actionSummaryRows(preview).map((row) => row.label)).not.toContain("Avana fee")
  })
})

describe("Loop summaries", () => {
  it("Open: the position's figures and the costs; the trade and the rates under Show more", () => {
    const preview = mapLoopPreviewToActionUi(loopPreview(), {
      collateralSymbol: "USDC / USDT",
      borrowSymbol: "USDC",
      marketLabel: "USDC / USDT · USDC",
      leverage: 2.5,
      t: identity,
    })
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      rows: ["Position APY", "Net Equity", "Annual projected earnings", "Borrowing power", "Health factor", "Leverage", "Position debt", "Position exposure", "Liquidity added", "LTV", "Swap fee APY", "Borrow APY", "Selling", "Buying", "Exchange rate", "Price difference", "Execution cost (one-time)", "Avana fee", "Network Fee"],
      more: ["Position debt", "Position exposure", "Liquidity added", "LTV", "Swap fee APY", "Borrow APY", "Selling", "Buying", "Exchange rate", "Price difference", "Execution cost (one-time)"],
    })
  })

  it("Deleverage: the position's figures and the costs; the trade under Show more", () => {
    const preview = mapLoopDeleveragePreviewToActionUi(loopPreview(), {
      marketLabel: "USDC / USDT · USDC",
      targetLeverage: 1.5,
      collateralSymbol: "USDC / USDT",
      t: identity,
    })
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      rows: ["Position APY", "Annual projected earnings", "Borrowing power", "Health factor", "Leverage", "Estimated debt", "Exposure", "LTV", "Selling", "Buying", "Exchange rate", "Price difference", "Execution cost (one-time)", "Avana fee", "Network Fee"],
      more: ["Exposure", "LTV", "Selling", "Buying", "Exchange rate", "Price difference", "Execution cost (one-time)"],
    })
  })

  it("Close: the debt repaid, the minimum received and the costs", () => {
    const preview = mapLoopClosePreviewToActionUi(
      loopPreview({ intent: { ...loopPreview().intent, actionType: "close" }, amounts: { borrowedUsd: 0, repaidUsd: 15_000, liquidityValueChangeUsd: -24_990, returnedUsd: 9_990 } }),
      { marketLabel: "USDC / USDT · USDC", collateralSymbol: "USDC / USDT", t: identity },
    )
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      rows: ["Debt repaid", "Minimum received", "You receive", "Collateral unwound", "Estimated swap loss", "Avana fee", "Network Fee"],
    })
  })
})

const swapPreview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "1 ETH",
  amountUsdLabel: "$3,000.00",
  rateLabel: "Rate",
  rateValue: "1 ETH = 2,990 USDC",
  marketLabel: "Buy",
  marketValue: "2,990 USDC",
  balanceLabel: "Balance",
  balanceValue: "7.5 ETH",
  maxAmount: 7.5,
  metrics: [
    { id: "minimum-received", label: "Minimum received", value: "2,975.05 USDC" },
    { id: "price-impact", label: "Price impact", value: "0.33%" },
    { id: "provider", label: "Provider", value: "CoW Protocol" },
    { id: "max-slippage", label: "Max slippage", value: "Auto · 0.5%", priority: "detail" },
  ],
  platformFeeLabel: "$3.00",
  networkCostLabel: "$0.42",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
}

describe("Swap review summary", () => {
  it("shows Rate, Minimum received, Price impact, Provider and the fees", () => {
    expectSummary(actionSummaryRows(swapPreview), {
      rows: ["Minimum received", "Price impact", "Provider", "Rate", "Buy", "Max slippage", "Avana fee", "Network Fee"],
    })
  })

  // 17 Dec: the row showed a bare "—" until its estimate arrived. It now waits for the estimate.
  it("leaves the Network cost row out until a cost is known, then shows it", () => {
    const open = () => {
      // Under "Show more" since B1y.
      const toggle = screen.queryByTestId("action-summary-more-toggle")
      if (toggle) fireEvent.click(toggle)
    }
    const waiting = render(
      <ActionReviewStage title="Review swap" preview={{ ...swapPreview, networkCostLabel: "—" }} primaryLabel="Swap" />,
    )
    open()
    expect(screen.queryByTestId("metric-network-fee")).toBeNull()
    expect(actionSummaryRows({ ...swapPreview, networkCostLabel: "—" }).map((row) => row.id)).not.toContain("summary-network-cost")
    waiting.unmount()
    render(<ActionReviewStage title="Review swap" preview={swapPreview} primaryLabel="Swap" />)
    open()
    expect(screen.getByTestId("metric-network-fee")).toHaveTextContent("$0.42")
  })
})

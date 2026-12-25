import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { PositionPreview, actionSummaryRows } from "@/app/components/action-page/action-metrics"
import { mapLendDepositPreviewToActionUi } from "@/app/lib/action-system/adapters/lend-preview-mapper"
import { mapBorrowTransactionPreviewToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { mapLoopClosePreviewToActionUi, mapLoopPreviewToActionUi } from "@/app/lib/action-system/adapters/loop-preview-mapper"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"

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
 * under a closed "Show more", never the health factor or the costs.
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

  // No rate is marked "Preview" any more; the summary states the market's own rate.
  it("Deposit: the rate is the market's own, with no Preview label", () => {
    const options = { symbol: "USDT", amount: 1, marketLabel: "USDT", balanceAmount: 5, rewardsApy: 0 }
    const real = mapLendDepositPreviewToActionUi(lendPreview(0, 1), options)
    expect(real.rateValue).toBe("3.86%")
    const plain = render(<PositionPreview rows={actionSummaryRows(withNetwork(real))} />)
    expect(plain.getByTestId("metric-deposit-apy").textContent).toContain("3.86%")
    expect(plain.container.textContent).not.toContain("Preview")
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
})

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { isHealthFactorMetric } from "@/app/lib/action-system/health-factor-ui"
import { summaryVisibility } from "@/app/lib/action-system/summary-visibility"
import { ActionSummary, actionSummaryRows, claimSummaryRows } from "@/app/components/action-page/action-metrics"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { ACTION_HEALTH_FACTOR_CARD_CLASS } from "@/app/components/action-page/action-health-factor-bar"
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
 * Josue, 3 Dec 2026 (A12): every action's summary shows its key rows, the platform fee and the network cost; a closed
 * "Show more" under them opens the listed rows, and "Show less" closes them.
 */
function expectSummary(rows: ActionMetricRow[], given: { always: string[]; more: string[] }) {
  // B1y (15 Dec 2026): the rate, the platform fee and the network cost became detail rows, so the review's button
  // stays above the fold. The listed rows must all be there; which show first follows the summary's own rule (key rows,
  // padded to its minimum with the first detail rows), and the rest go under "Show more".
  const listed = new Set([...given.always, ...given.more])
  const all = rows.filter((row) => !isHealthFactorMetric(row.label, row.id))
  expect(all.map((row) => row.label).filter((label) => listed.has(label)).sort()).toEqual([...listed].sort())
  const visibility = summaryVisibility(all, { hasAmount: true })
  const expected = {
    always: visibility.shown.map((row) => row.label).filter((label) => listed.has(label)),
    more: visibility.hidden.map((row) => row.label).filter((label) => listed.has(label)),
  }
  const { unmount } = render(<ActionSummary rows={rows} />)
  // A14: one or two extra rows show flat under the key rows, with no toggle; three or more earn "Show more".
  if (!visibility.toggle) {
    expect(labelsIn(screen.getByTestId("action-summary-rows"))).toEqual([...expected.always, ...expected.more])
    expect(screen.queryByTestId("action-summary-more-toggle")).toBeNull()
    unmount()
    return
  }
  expect(labelsIn(screen.getByTestId("action-summary-rows"))).toEqual(expected.always)
  const toggle = screen.getByTestId("action-summary-more-toggle")
  expect(toggle).toHaveTextContent("Show more")
  expect(toggle).toHaveAttribute("aria-expanded", "false")
  expect(labelsIn(screen.getByTestId("action-summary-more"))).toEqual([])
  fireEvent.click(toggle)
  expect(toggle).toHaveTextContent("Show less")
  expect(labelsIn(screen.getByTestId("action-summary-more"))).toEqual(expected.more)
  fireEvent.click(toggle)
  expect(labelsIn(screen.getByTestId("action-summary-more"))).toEqual([])
  unmount()
}

const lendPreview = (before: number, after: number, earned = 0) =>
  ({
    intent: { id: "lend" },
    allowed: true,
    before: { suppliedValueUsd: before, currentApy: 0.0386, totalEarnedUsd: earned, rewardsEarnedUsd: 0 },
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
    rates: { swapFeeApr: 0.08, borrowApr: 0.05 },
    executionCostUsd: 0.75,
    otherSymbol: "USDT",
    trade: { sold: 7_500, soldSymbol: "USDC", bought: 7_499, boughtSymbol: "USDT", rate: 0.99987, priceDifferencePct: 0.01 },
    platformFee: { action: "loop", usd: 15 },
    ...overrides,
  } as LoopTransactionPreview
}
const identity = (key: string) => key

describe("Lend summaries", () => {
  it("Deposit: Deposit APY, Supplied value and the fees; the market and the earnings under Show more", () => {
    const preview = mapLendDepositPreviewToActionUi(lendPreview(0, 1_934), {
      symbol: "ETH",
      amount: 1,
      marketLabel: "ETH · Volatile · Native",
      balanceAmount: 7.6969,
      rewardsApy: 0,
    })
    // C22: no "APY" row under Show more, which only repeated the Deposit APY.
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      always: ["Deposit APY", "Supplied", "Wallet balance", "Avana Platform Fee", "Network cost"],
      // Zero rewards and zero earnings have no row (S7-46); what the wallet sends includes the fee (S7-115).
      more: ["Market", "You send"],
    })
  })

  // Preview (M34): the Deposit card (Ask AI and the Lend action page) on a chain market nobody borrows from yet.
  it("Deposit: a preview APY is the rate, named Preview in the summary; without one the real rate, no label", () => {
    const options = { symbol: "USDT", amount: 1, marketLabel: "USDT", balanceAmount: 5, rewardsApy: 0 }
    const real = mapLendDepositPreviewToActionUi(lendPreview(0, 1), options)
    expect(real.rateValue).toBe("3.86%")
    expect(real.ratePreview).toBeUndefined()
    const preview = mapLendDepositPreviewToActionUi(lendPreview(0, 1), { ...options, previewApy: 0.0321 })
    expect(preview.rateValue).toBe("3.21%")
    expect(preview.ratePreview).toBe(true)
    const rows = actionSummaryRows(withNetwork(preview))
    expect(rows.find((row) => row.id === "summary-rate")).toMatchObject({ value: "3.21%", preview: true })
    expect(rows.filter((row) => row.preview)).toHaveLength(1)
    const shown = render(<ActionSummary rows={rows} />)
    const rate = shown.getByTestId("metric-deposit-apy")
    expect(rate.querySelector("[data-preview-label]")?.textContent).toBe("· Preview")
    expect(shown.container.querySelectorAll("[data-preview-label]")).toHaveLength(1)
    shown.unmount()
    const plain = render(<ActionSummary rows={actionSummaryRows(withNetwork(real))} />)
    expect(plain.container.querySelector("[data-preview-label]")).toBeNull()
  })

  it("Withdraw: the supply left, its APY and the fees; the market and the earnings under Show more", () => {
    const preview = mapLendWithdrawPreviewToActionUi(lendPreview(3_000, 2_000, 12), {
      symbol: "ETH",
      amount: 0.5,
      marketLabel: "ETH · Volatile · Native",
      balanceAmount: 1.5,
    })
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      always: ["Supplied", "APY", "Avana Platform Fee", "Network cost"],
      more: ["Market", "Accrued earnings", "You receive"],
    })
  })
})

describe("Borrow summaries", () => {
  const market = "WETH / USDC"

  it("Borrow: Borrow APR, Total debt and the fees with the health factor's bar", () => {
    const preview = mapBorrowTransactionPreviewToActionUi(
      borrowPreview(snapshot(0n, 74_243_330_000n), snapshot(10_000_000_000n, 64_243_330_000n)),
      { symbol: "USDC", priceUsd: 1, marketLabel: market, ratePct: 5, balanceLabel: "Available", balanceUsd: 74_243, maxBorrowUsd: 74_243, amountUsd: 10_000 },
    )
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      always: ["Borrow APR", "Total debt", "Avana Platform Fee", "Network cost"],
      more: ["Market", "Borrowing power", "LTV", "Net collateral", "You receive"],
    })
  })

  it("Repay: the debt left and the fees; the market and the interest saved under Show more", () => {
    const preview = mapBorrowRepayPreviewToActionUi(
      borrowPreview(snapshot(1_000_000_000n, 0n), snapshot(900_000_000n, 0n)),
      { symbol: "USDC", amountUsd: 100, marketLabel: market, priceUsd: 1, selectedDebtUsd: 1_000, yearlyInterestSavedUsd: 5 },
    )
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      always: ["Remaining debt", "Avana Platform Fee", "Network cost"],
      more: ["Market", "Interest saved (est. yearly)", "You send"],
    })
  })

  it("Pledge: Collateral factor, Available to borrow and the fees", () => {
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
      always: ["Collateral factor", "Available to borrow", "Avana Platform Fee", "Network cost"],
      more: ["Market", "Borrowable assets", "Collateral risk premium", "You send"],
    })
  })

  it("Remove: Net collateral and the fees, no rate of a position on its way out (S7-40)", () => {
    const preview = mapBorrowRemovePreviewToActionUi(
      borrowPreview(snapshot(0n, 800_000_000n, 1_000_000_000n), snapshot(0n, 600_000_000n, 750_000_000n)),
      { percent: 25, safePercent: 80, removeUsd: 250, marketLabel: market },
    )
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      always: ["Net collateral", "Avana Platform Fee", "Network cost"],
      more: ["Market", "Borrowing power", "You receive"],
    })
  })

  // A6: a fee claim's total reads "Total fees"; Umbrella keeps "Claim total" (decision 10).
  it("Collect fees: Total fees, each token and the fees; the market under Show more", () => {
    const preview = mapBorrowRewardsClaimPreviewToActionUi({
      allowed: true,
      claimUsd: 111.1,
      marketLabel: market,
      tokenTotals: { USDC: 68.99, WETH: 42.11 },
    })
    expectSummary(claimSummaryRows(withNetwork(preview)), {
      always: ["Total fees", "USDC", "WETH", "Avana Platform Fee", "Network cost"],
      more: ["Market", "You receive"],
    })
    // Its tooltip speaks of the LP fees collected; a rewards claim's "Claim total" keeps the rewards one.
    expect(claimSummaryRows(preview)[0]?.tooltip).toBe(ACTION_INFO_TOOLTIPS.feesTotal)
    expect(claimSummaryRows({ ...preview, rateLabel: "Claim total" })[0]?.tooltip).toBe(ACTION_INFO_TOOLTIPS.claimTotal)
  })
})

// The A12 audit (3 Dec 2026): the two screens the first list missed.
describe("Borrow pool Increase and Rewards Redeem summaries", () => {
  it("Increase: the fees (each token added is its own card); the minimums and the slippage under Show more", () => {
    const rows = increaseSummaryRows(
      { expected: ["100", "0.03"], min: ["99", "0.0297"], feeLabel: "0.1 USDC" },
      ["USDC", "WETH"],
      NETWORK,
    )
    expectSummary(rows, {
      always: ["Avana Platform Fee", "Network cost"],
      more: ["Minimum received", "Max slippage"],
    })
  })

  it("Redeem: the discount, when it ends and the AVA left; no fee, since nothing goes on chain", () => {
    const preview = mapRewardsRedeemPreviewToActionUi({
      allowed: true,
      points: 1_000,
      labels: { points: "1,300 AVA", discount: "2 bps off", validUntil: "Dec 10", pointsLeft: "300 AVA" },
    })
    expectSummary(actionSummaryRows(preview), {
      always: ["Fee discount", "Valid until"],
      more: ["AVA left"],
    })
    expect(actionSummaryRows(preview).map((row) => row.label)).not.toContain("Avana Platform Fee")
  })
})

describe("Loop summaries", () => {
  it("Open: the debt, Net APY, the costs and the network cost with the health factor's bar", () => {
    const preview = mapLoopPreviewToActionUi(loopPreview(), {
      collateralSymbol: "USDC / USDT",
      borrowSymbol: "USDC",
      marketLabel: "USDC / USDT · USDC",
      leverage: 2.5,
      t: identity,
    })
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      always: ["Position debt", "Net APY", "Avana Platform Fee", "Execution cost (one-time)", "Network cost"],
      more: [
        "Position leverage",
        "Net equity",
        "Position exposure",
        "Liquidity added",
        "LTV",
        "Borrowing power",
        "Annual projected earnings",
        "Swap fee APR",
        "Borrow APR",
        "Selling",
        "Buying",
        "Rate",
        "Price difference",
      ],
    })
  })

  it("Deleverage: the debt, Net APY and the costs; the leverage and the trade under Show more", () => {
    const preview = mapLoopDeleveragePreviewToActionUi(loopPreview(), {
      marketLabel: "USDC / USDT · USDC",
      targetLeverage: 1.5,
      collateralSymbol: "USDC / USDT",
      t: identity,
    })
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      always: ["Estimated debt", "Net APY", "Avana Platform Fee", "Execution cost (one-time)", "Network cost"],
      more: ["Leverage", "Exposure", "LTV", "Selling", "Buying", "Rate", "Price difference"],
    })
  })

  it("Close: the debt repaid, the minimum received and the costs", () => {
    const preview = mapLoopClosePreviewToActionUi(
      loopPreview({ intent: { ...loopPreview().intent, actionType: "close" }, amounts: { borrowedUsd: 0, repaidUsd: 15_000, liquidityValueChangeUsd: -24_990, returnedUsd: 9_990 } }),
      { marketLabel: "USDC / USDT · USDC", collateralSymbol: "USDC / USDT", t: identity },
    )
    expectSummary(actionSummaryRows(withNetwork(preview)), {
      always: ["Debt repaid", "Minimum received", "Avana Platform Fee", "Network cost"],
      more: ["Collateral unwound", "You receive", "Estimated swap loss"],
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
  it("shows Rate, Minimum received, Price impact, Provider and the fees; the market and the rest under Show more", () => {
    expectSummary(actionSummaryRows(swapPreview), {
      always: ["Rate", "Minimum received", "Price impact", "Provider", "Avana Platform Fee", "Network cost"],
      more: ["Buy", "Max slippage"],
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
    expect(screen.queryByTestId("metric-network-cost")).toBeNull()
    expect(actionSummaryRows({ ...swapPreview, networkCostLabel: "—" }).map((row) => row.id)).not.toContain("summary-network-cost")
    waiting.unmount()
    render(<ActionReviewStage title="Review swap" preview={swapPreview} primaryLabel="Swap" />)
    open()
    expect(screen.getByTestId("metric-network-cost")).toHaveTextContent("$0.42")
  })
})

describe("summary surface", () => {
  // Josue's screenshot (3 Dec 2026): everything below the input was one grey box with a grey band per row.
  it("draws plain rows: no fill, no band per row, a thin line on each side of Show more", () => {
    const preview = mapBorrowTransactionPreviewToActionUi(
      borrowPreview(snapshot(0n, 74_243_330_000n), snapshot(10_000_000_000n, 64_243_330_000n)),
      { symbol: "USDC", priceUsd: 1, marketLabel: "WETH / USDC", ratePct: 5, balanceLabel: "Available", balanceUsd: 74_243, maxBorrowUsd: 74_243, amountUsd: 10_000, liquidationThresholdPct: 85 },
    )
    // A toggle needs eight more rows to be worth it.
    const extra = Array.from({ length: 8 }, (_, i): ActionMetricRow => ({ id: `x${i}`, label: `X${i}`, value: "1", priority: "detail" }))
    render(<ActionSummary rows={[...actionSummaryRows(withNetwork(preview)), ...extra]} more={<span>Extra</span>} />)
    fireEvent.click(screen.getByTestId("action-summary-more-toggle"))
    const summary = screen.getByTestId("action-summary")
    const classes = [summary, ...summary.querySelectorAll<HTMLElement>("*")]
      // The health factor sits in its own bordered card (A16), its gauge with its colored track.
      .filter((element) => !element.closest('[data-testid="action-health-factor-card"]'))
      .map((element) => element.getAttribute("class") ?? "")
      .join(" ")
    for (const forbidden of ["bg-field-bottom", "bg-field-top", "bg-card", "bg-muted", "divide-y", "divide-background", "rounded-radius-xl"]) {
      expect(classes).not.toContain(forbidden)
    }
    // A16: the health factor's card is the amount card's surface, outside the rows' inset.
    const healthCard = screen.getByTestId("action-health-factor-card")
    expect(healthCard.className).toBe(ACTION_HEALTH_FACTOR_CARD_CLASS)
    expect(healthCard.className).toContain("border-border")
    expect(healthCard.className).toContain("bg-field-top")
    expect(healthCard.closest('[data-testid="action-summary-body"]')).toBeNull()
    const toggle = screen.getByTestId("action-summary-more-toggle")
    expect(toggle.querySelectorAll("span.h-px")).toHaveLength(2)
  })
})

describe("the summary before an amount (A14)", () => {
  it("shows its first key lines only, with no Show more", () => {
    const rows: ActionMetricRow[] = [
      { id: "summary-rate", label: "Reward APR", value: "4.2%" },
      { id: "summary-market", label: "Covered reserve", value: "GHO", priority: "detail" },
      { id: "a", label: "A", value: "1", priority: "detail" },
      { id: "b", label: "B", value: "2", priority: "detail" },
      { id: "c", label: "C", value: "3", priority: "detail" },
    ]
    render(<ActionSummary rows={rows} hasAmount={false} />)
    expect(labelsIn(screen.getByTestId("action-summary-rows"))).toEqual(["Reward APR", "Covered reserve"])
    expect(screen.queryByTestId("action-summary-more-toggle")).toBeNull()
  })
})

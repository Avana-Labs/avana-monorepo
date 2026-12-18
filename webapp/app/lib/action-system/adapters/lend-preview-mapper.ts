import type { LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { compactFigure } from "@/app/lib/action-system/compact-before-after"
import {
  formatActionApproxUsd,
  formatActionAmount,
  formatActionBeforeAfter,
  formatActionFeeSummary,
  formatActionRatioPercent,
  formatActionUsd,
  formatActionUsdBeforeAfter,
} from "@/app/lib/action-system/formatters"

/** Moves rows behind the summary's "Show more" toggle. */
/** A Supplied figure in its token and in dollars ("1,250.5 USDC ($1.25K)"), as Loop's Debt row reads. */
function suppliedLabel(amount: number | undefined, usd: number, symbol: string): string {
  return amount != null && Number.isFinite(amount) ? `${formatActionAmount(amount, symbol, 4)} (${formatActionUsd(usd)})` : formatActionUsd(usd)
}

/** Withdraw's "Remaining supply": the token amount in compact form, or dollars when the amount is unknown. */
function remainingSupplyLabel(amount: number | undefined, usd: number, symbol: string): string {
  return amount != null && Number.isFinite(amount) ? `${compactFigure(amount)} ${symbol}` : `$${compactFigure(usd)}`
}

/** The Supplied row: the position before → after, in its token and in dollars. */
function suppliedRow(id: string, preview: LendTransactionPreview, symbol: string): ActionMetricRow {
  const before = suppliedLabel(preview.before.suppliedAmount, preview.before.suppliedValueUsd, symbol)
  const after = suppliedLabel(preview.after.suppliedAmount, preview.after.suppliedValueUsd, symbol)
  return {
    id,
    label: "Supplied",
    value: formatActionUsdBeforeAfter(preview.before.suppliedValueUsd, preview.after.suppliedValueUsd),
    before,
    after,
  }
}

function details(rows: ActionMetricRow[]): ActionMetricRow[] {
  return rows.map((row) => ({ ...row, priority: "detail" as const }))
}

function basePreviewFields(
  preview: LendTransactionPreview,
  options: {
    symbol: string
    amount: number
    marketLabel: string
    balanceLabel: string
    balanceAmount: number
    rateLabel: string
    rateValue: string
    amountUsd: number
    maxAmount?: number
    /** Q-409 action of the fee row: supply for a deposit, withdraw for a withdrawal. */
    feeAction: "supply" | "withdraw"
  },
): Pick<
  ActionPreviewUi,
  | "quoteId"
  | "allowed"
  | "amountLabel"
  | "amountUsd"
  | "amountUsdLabel"
  | "rateLabel"
  | "rateValue"
  | "marketLabel"
  | "marketValue"
  | "balanceLabel"
  | "balanceValue"
  | "maxAmount"
  | "platformFeeLabel"
  | "blockedReason"
  | "validationErrors"
  | "warnings"
> {
  return {
    quoteId: preview.intent.id,
    allowed: preview.allowed,
    amountLabel: formatActionAmount(options.amount, options.symbol, 4),
    amountUsd: options.amountUsd,
    amountUsdLabel: formatActionApproxUsd(options.amountUsd),
    rateLabel: options.rateLabel,
    rateValue: options.rateValue,
    marketLabel: "Market",
    marketValue: options.marketLabel,
    balanceLabel: options.balanceLabel,
    balanceValue: formatActionAmount(options.balanceAmount, options.symbol, 4),
    maxAmount: options.maxAmount ?? options.balanceAmount,
    platformFeeLabel: formatActionFeeSummary(options.feeAction, options.amountUsd),
    blockedReason: preview.allowed ? null : (preview.validationErrors[0] ?? "Action unavailable"),
    validationErrors: preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    warnings: preview.warnings,
  }
}

export function mapLendDepositPreviewToActionUi(
  preview: LendTransactionPreview,
  options: {
    symbol: string
    amount: number
    marketLabel: string
    balanceAmount: number
    rewardsApy: number
    assetPriceUsd?: number
    /** Preview (M34): the market's preview total APY (a fraction) while nobody borrows its token; shown as the rate. */
    previewApy?: number
  },
): ActionPreviewUi {
  // The engine preview already carries USD-valued snapshots. Do not reprice those
  // snapshots with a separately refreshed UI oracle: that can make the amount card
  // use one price while the before/after position metrics use another.
  const beforeSupplied = preview.before.suppliedValueUsd
  const afterSupplied = preview.after.suppliedValueUsd
  const afterApy = preview.after.currentApy
  const afterEarned = preview.after.totalEarnedUsd
  const beforeRewards = preview.before.rewardsEarnedUsd
  const afterRewards = preview.after.rewardsEarnedUsd

  return {
    ...basePreviewFields(preview, {
      feeAction: "supply",
      symbol: options.symbol,
      amount: options.amount,
      marketLabel: options.marketLabel,
      balanceLabel: "Balance",
      balanceAmount: options.balanceAmount,
      rateLabel: "Deposit APY",
      rateValue: formatActionRatioPercent(options.previewApy ?? afterApy),
      // A blocked preview (an amount over the balance) leaves the position unchanged; the typed amount still has a value.
      amountUsd:
        afterSupplied > beforeSupplied || preview.allowed
          ? Math.max(0, afterSupplied - beforeSupplied)
          : options.amount * (options.assetPriceUsd ?? 0),
    }),
    ...(options.previewApy != null ? { ratePreview: true } : {}), // Preview (M34)
    // Every row the deposit summary had before e67384e and dda9055 left the zero ones out (2 Dec 2026). Always shown
    // with the Deposit APY and the fees: the supplied value before → after (A12, 3 Dec 2026). The rest opens under
    // "Show more", after the market. No separate APY row there: it repeated the Deposit APY (C22).
    metrics: [
      suppliedRow("supplied-value", preview, options.symbol),
      // The wallet the deposit draws on, before → after (pro.aave.com's review, 18 Dec).
      ...(preview.allowed && options.amount > 0
        ? [
            {
              id: "wallet-balance",
              label: "Wallet balance",
              value: formatActionAmount(Math.max(0, options.balanceAmount - options.amount), options.symbol, 4),
              before: formatActionAmount(options.balanceAmount, options.symbol, 4),
              after: formatActionAmount(Math.max(0, options.balanceAmount - options.amount), options.symbol, 4),
            },
          ]
        : []),
      ...details([
        { id: "rewards", label: "Rewards APY", value: formatActionRatioPercent(options.rewardsApy) },
        {
          id: "rewards-earned",
          label: "Rewards earned",
          value: formatActionUsdBeforeAfter(beforeRewards, afterRewards),
          before: formatActionUsd(beforeRewards),
          after: formatActionUsd(afterRewards),
        },
        { id: "total-earned", label: "Lifetime earnings", value: formatActionUsd(afterEarned, { exact: true }) },
      ]),
    ],
    risk: null,
  }
}

export function mapLendWithdrawPreviewToActionUi(
  preview: LendTransactionPreview,
  options: {
    symbol: string
    amount: number
    marketLabel: string
    balanceAmount: number
    assetPriceUsd?: number
    poolAvailableLiquidity?: number
    accrualSinceMs?: number | null
    liveAccrual?: boolean
  },
): ActionPreviewUi {
  const beforeSupplied = preview.before.suppliedValueUsd
  const afterSupplied = preview.after.suppliedValueUsd
  const beforeApy = preview.before.currentApy
  const afterApy = preview.after.currentApy
  const beforeEarned = preview.before.totalEarnedUsd
  const afterEarned = preview.after.totalEarnedUsd
  const maxWithdrawable = preview.maxWithdrawable ?? options.balanceAmount
  // A base that already holds the accrued interest (the Sandbox engine accrues to now) ticks on from now; counting
  // from the supply time again doubled it ("Accrued earnings $41.65 -> $20.79" on a full withdraw).
  const anchorMs = beforeEarned > 0 ? Date.now() : options.accrualSinceMs
  const liveUsd =
    options.liveAccrual && anchorMs != null
      ? {
          anchorMs,
          before: {
            baseUsd: beforeEarned,
            ratePerYearUsd: beforeSupplied * beforeApy,
          },
          after: {
            baseUsd: afterEarned,
            ratePerYearUsd: afterSupplied * afterApy,
          },
          fractionDigits: 4,
        }
      : undefined

  return {
    ...basePreviewFields(preview, {
      feeAction: "withdraw",
      symbol: options.symbol,
      amount: options.amount,
      marketLabel: options.marketLabel,
      balanceLabel: "Deposited",
      balanceAmount: options.balanceAmount,
      rateLabel: "Remaining supply",
      // One short piece on the receipt, as the review's rows read it ("25.94K GHO"): no "($…)" that wraps at 375 px.
      rateValue: remainingSupplyLabel(preview.after.suppliedAmount, afterSupplied, options.symbol),
      amountUsd: Math.max(0, beforeSupplied - afterSupplied),
      maxAmount: maxWithdrawable,
    }),
    // Primary: the position after and its APY (the amount has its own card). The rest sits behind "Details".
    metrics: [
      suppliedRow("supplied-remaining", preview, options.symbol),
      // An unchanged APY reads once ("APY 4.58%"), not "4.58% -> 4.58%".
      formatActionRatioPercent(beforeApy) === formatActionRatioPercent(afterApy)
        ? { id: "apy-impact", label: "APY", value: formatActionRatioPercent(afterApy) }
        : {
            id: "apy-impact",
            label: "APY impact",
            value: formatActionBeforeAfter(formatActionRatioPercent(beforeApy), formatActionRatioPercent(afterApy)),
            before: formatActionRatioPercent(beforeApy),
            after: formatActionRatioPercent(afterApy),
          },
      ...details([
        {
          id: "earnings",
          label: "Accrued earnings",
          value: formatActionUsdBeforeAfter(beforeEarned, afterEarned),
          before: formatActionUsd(beforeEarned),
          after: formatActionUsd(afterEarned),
          liveUsd,
        },
        {
          id: "withdrawable-balance",
          label: "Wallet withdrawable",
          value: formatActionAmount(maxWithdrawable, options.symbol, 4),
        },
        ...(options.poolAvailableLiquidity != null
          ? [
              {
                id: "pool-liquidity",
                label: "Pool liquidity",
                value: formatActionAmount(options.poolAvailableLiquidity, options.symbol, 4),
              },
            ]
          : []),
        {
          id: "interest-inclusion",
          label: "Accrued interest",
          value: "Included in supplied balance",
        },
      ]),
    ],
    risk: null,
  }
}

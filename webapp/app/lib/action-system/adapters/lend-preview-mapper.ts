import type { LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import {
  formatActionApproxUsd,
  formatActionAmount,
  formatActionBeforeAfter,
  formatActionFeeSummary,
  formatActionRatioPercent,
  formatActionUsd,
  formatActionUsdBeforeAfter,
} from "@/app/lib/action-system/formatters"

/** Moves rows behind the "Details" toggle. */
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
  },
): ActionPreviewUi {
  // The engine preview already carries USD-valued snapshots. Do not reprice those
  // snapshots with a separately refreshed UI oracle: that can make the amount card
  // use one price while the before/after position metrics use another.
  const beforeSupplied = preview.before.suppliedValueUsd
  const afterSupplied = preview.after.suppliedValueUsd
  const beforeApy = preview.before.currentApy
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
      rateValue: formatActionRatioPercent(afterApy),
      amountUsd: Math.max(0, afterSupplied - beforeSupplied),
    }),
    // Primary: the position after and its APY (the amount and the deposit APY have their own rows). Earnings that
    // are still zero (a first deposit) are left out.
    metrics: [
      {
        id: "supplied-value",
        label: "Supplied value",
        value: formatActionUsdBeforeAfter(beforeSupplied, afterSupplied),
        before: formatActionUsd(beforeSupplied),
        after: formatActionUsd(afterSupplied),
      },
      // The "Deposit APY" row already states the rate: only a deposit that moves it gets its own before -> after row.
      ...(formatActionRatioPercent(beforeApy) !== formatActionRatioPercent(afterApy)
        ? [
            {
              id: "apy",
              label: "APY",
              value: formatActionBeforeAfter(formatActionRatioPercent(beforeApy), formatActionRatioPercent(afterApy)),
              before: formatActionRatioPercent(beforeApy),
              after: formatActionRatioPercent(afterApy),
            },
          ]
        : []),
      ...details([
        ...(options.rewardsApy > 0
          ? [{ id: "rewards", label: "Rewards APY", value: formatActionRatioPercent(options.rewardsApy) }]
          : []),
        ...(beforeRewards > 0 || afterRewards > 0
          ? [
              {
                id: "rewards-earned",
                label: "Rewards earned",
                value: formatActionUsdBeforeAfter(beforeRewards, afterRewards),
                before: formatActionUsd(beforeRewards),
                after: formatActionUsd(afterRewards),
              },
            ]
          : []),
        ...(afterEarned > 0
          ? [{ id: "total-earned", label: "Lifetime earnings", value: formatActionUsd(afterEarned, { exact: true }) }]
          : []),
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
  const liveUsd =
    options.liveAccrual && options.accrualSinceMs != null
      ? {
          anchorMs: options.accrualSinceMs,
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
      rateValue: formatActionUsd(afterSupplied),
      amountUsd: Math.max(0, beforeSupplied - afterSupplied),
      maxAmount: maxWithdrawable,
    }),
    // Primary: the position after and its APY (the amount has its own card). The rest sits behind "Details".
    metrics: [
      {
        id: "supplied-remaining",
        label: "Supplied remaining",
        value: formatActionUsdBeforeAfter(beforeSupplied, afterSupplied),
        before: formatActionUsd(beforeSupplied),
        after: formatActionUsd(afterSupplied),
      },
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

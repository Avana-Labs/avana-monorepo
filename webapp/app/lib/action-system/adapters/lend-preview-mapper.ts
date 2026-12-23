import type { LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { tokenFigure, walletFlowUi } from "@/app/lib/action-system/wallet-flow"
import {
  formatActionApproxUsd,
  formatActionAmount,
  formatActionBeforeAfter,
  formatActionRatioPercent,
  formatActionUsd,
  formatActionUsdBeforeAfter,
} from "@/app/lib/action-system/formatters"

/** Moves rows behind the summary's "Show more" toggle. */
/** A Supplied figure in its token and in dollars ("1,250.5 USDC ($1.25K)"), as Loop's Debt row reads. */
function suppliedLabel(amount: number | undefined, usd: number, symbol: string): string {
  return amount != null && Number.isFinite(amount) ? `${formatActionAmount(amount, symbol, 4)} (${formatActionUsd(usd)})` : formatActionUsd(usd)
}

/** The Supplied row: the position before → after, in its token and in dollars. */
function suppliedRow(id: string, preview: LendTransactionPreview, symbol: string): ActionMetricRow {
  const before = suppliedLabel(preview.before.suppliedAmount, preview.before.suppliedValueUsd, symbol)
  const after = suppliedLabel(preview.after.suppliedAmount, preview.after.suppliedValueUsd, symbol)
  return {
    id,
    label: "Deposited",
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
  | "platformFeeUsd"
  | "platformFeeTokens"
  | "walletSends"
  | "walletReceives"
  | "blockedReason"
  | "validationErrors"
  | "warnings"
> {
  const moved = { symbol: options.symbol, amount: options.amount, usd: options.amountUsd }
  const feeUsd = frontendFeeUsd(options.feeAction, options.amountUsd)
  // Under a cent the review reads "<0.0001 USDC" and "$0.00", and the fee rounds to nothing: no such action (F13).
  const dust = preview.allowed && options.amount > 0 && options.amountUsd < A_CENT
  const blockedReason = dust ? DUST_AMOUNT : preview.allowed ? null : (preview.validationErrors[0] ?? "Action unavailable")
  const fee = {
    symbol: options.symbol,
    amount: options.amountUsd > 0 ? (feeUsd * options.amount) / options.amountUsd : 0,
    usd: feeUsd,
  }
  return {
    quoteId: preview.intent.id,
    allowed: preview.allowed && !dust,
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
    // A deposit's fee goes on top of it; a withdrawal's comes out of what arrives (S7-45).
    ...walletFlowUi(options.feeAction === "supply" ? { sends: [moved], fees: [fee] } : { receives: [moved], fees: [fee] }),
    blockedReason,
    validationErrors: dust ? [DUST_AMOUNT] : preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    warnings: preview.warnings,
  }
}

/** An earnings figure under this reads "$0.00": no row. An amount under it is dust (F13). */
const A_CENT = 0.01

/** The reason a dust amount cannot be sent: under a cent, every figure on the review reads zero. */
export const DUST_AMOUNT = "Amount too small"

const YEAR_MS = 365 * 24 * 3600 * 1000

const OVER_BALANCE = "The amount exceeds your wallet balance."

/** The most a wallet can deposit: its balance less the fee, which is pulled on top. */
export function lendDepositMax(balance: number, priceUsd: number): number {
  if (!(priceUsd > 0)) return balance
  return Math.max(0, balance - frontendFeeUsd("supply", balance * priceUsd) / priceUsd)
}

export function mapLendDepositPreviewToActionUi(
  preview: LendTransactionPreview,
  options: {
    symbol: string
    amount: number
    marketLabel: string
    balanceAmount: number
    rewardsApy: number
    /** What borrowers' collateral risk premiums add to the APY (a fraction), as the Earn row's green "+X%" states it. */
    riskPremiumApy?: number
    assetPriceUsd?: number
    /** Preview (M34): the market's preview total APY (a fraction) while nobody borrows its token; shown as the rate. */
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
  // A blocked preview (an amount over the balance) leaves the position unchanged; the typed amount still has a value.
  const amountUsd =
    afterSupplied > beforeSupplied || preview.allowed
      ? Math.max(0, afterSupplied - beforeSupplied)
      : options.amount * (options.assetPriceUsd ?? 0)
  // The fee is pulled on top of the deposit, so the wallet must hold both: the whole balance reverted on chain.
  const total = options.amount + (amountUsd > 0 ? (frontendFeeUsd("supply", amountUsd) * options.amount) / amountUsd : 0)
  const allowed = preview.allowed && total <= options.balanceAmount * (1 + 1e-9)
  const walletLeft = tokenFigure(Math.max(0, options.balanceAmount - total), options.symbol)
  const premiumLabel = riskPremiumLabel(options.riskPremiumApy != null ? options.riskPremiumApy * 100 : null)

  return {
    ...basePreviewFields(allowed || !preview.allowed ? preview : { ...preview, allowed, validationErrors: [OVER_BALANCE] }, {
      feeAction: "supply",
      symbol: options.symbol,
      amount: options.amount,
      marketLabel: options.marketLabel,
      balanceLabel: "Balance",
      balanceAmount: options.balanceAmount,
      rateLabel: "Deposit APY",
      rateValue: formatActionRatioPercent(afterApy),
      amountUsd,
      maxAmount: lendDepositMax(options.balanceAmount, options.assetPriceUsd ?? 0),
    }),
    // The supplied value and the wallet before → after. Rewards and earnings only once there are any: a first deposit
    // read "Rewards APY 0.00%" and "Lifetime earnings $0.00" (S7-11).
    metrics: [
      suppliedRow("supplied-value", preview, options.symbol),
      // The wallet the deposit draws on, before → after (pro.aave.com's review, 18 Dec).
      ...(allowed && options.amount > 0
        ? [
            {
              id: "wallet-balance",
              label: "Wallet balance",
              value: walletLeft,
              before: tokenFigure(options.balanceAmount, options.symbol),
              after: walletLeft,
            },
          ]
        : []),
      ...details([
        // The green "+X%" the Earn row and Key Statistics show under the APY, right under the Deposit APY row.
        ...(premiumLabel
          ? [{ id: "risk-premium", label: "Risk premium", value: premiumLabel, tone: "positive" as const }]
          : []),
        ...(options.rewardsApy > 0
          ? [{ id: "rewards", label: "Rewards APY", value: formatActionRatioPercent(options.rewardsApy) }]
          : []),
        ...(afterRewards >= A_CENT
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
        ...(afterEarned >= A_CENT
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
    /** The market's preview total APY while nobody borrows its token, the figure the Earn table shows (S7-45). */
    accrualSinceMs?: number | null
    liveAccrual?: boolean
  },
): ActionPreviewUi {
  const beforeSupplied = preview.before.suppliedValueUsd
  const afterSupplied = preview.after.suppliedValueUsd
  const beforeApy = preview.before.currentApy
  // Nothing left supplied earns nothing: the row keeps the APY the supply had.
  const afterApy = afterSupplied > 0 ? preview.after.currentApy : beforeApy
  const apyChanges = formatActionRatioPercent(beforeApy) !== formatActionRatioPercent(afterApy)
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

  const accruedUsd =
    beforeEarned +
    (liveUsd ? (Math.max(0, Date.now() - liveUsd.anchorMs) / YEAR_MS) * liveUsd.before.ratePerYearUsd : 0)

  return {
    ...basePreviewFields(preview, {
      feeAction: "withdraw",
      symbol: options.symbol,
      amount: options.amount,
      marketLabel: options.marketLabel,
      balanceLabel: "Deposited",
      balanceAmount: options.balanceAmount,
      rateLabel: "APY",
      // An unchanged APY reads once ("4.58%"), not "4.58% -> 4.58%".
      rateValue: apyChanges
        ? formatActionBeforeAfter(formatActionRatioPercent(beforeApy), formatActionRatioPercent(afterApy))
        : formatActionRatioPercent(afterApy),
      // A blocked withdrawal (more than is deposited) leaves the position as is: the typed amount keeps its value, so
      // "Withdraw 5,000" read "$999.78" beside "Insufficient USDC" (F13).
      amountUsd:
        preview.allowed || !(options.assetPriceUsd && options.assetPriceUsd > 0)
          ? Math.max(0, beforeSupplied - afterSupplied)
          : options.amount * options.assetPriceUsd,
      maxAmount: maxWithdrawable,
    }),
    // The position after, its APY, and the interest it earned when there is any to the cent (S7-45): the liquidity, the
    // withdrawable balance and "interest included" said nothing the Supplied row does not.
    metrics: [
      suppliedRow("supplied-remaining", preview, options.symbol),
      ...(accruedUsd >= A_CENT
        ? details([
            {
              id: "earnings",
              label: "Accrued earnings",
              value: formatActionUsdBeforeAfter(beforeEarned, afterEarned),
              before: formatActionUsd(beforeEarned),
              after: formatActionUsd(afterEarned),
              liveUsd,
            },
          ])
        : []),
    ],
    risk: null,
  }
}

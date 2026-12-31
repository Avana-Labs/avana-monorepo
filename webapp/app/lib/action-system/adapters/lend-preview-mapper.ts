import type { LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { frontendFeeBps, frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { earnApyFigures } from "@/app/lib/lend-system/earn-apy"
import { maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { tokenFigure, walletFlowUi } from "@/app/lib/action-system/wallet-flow"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { ACTION_INFO_TOOLTIPS } from "@/app/lib/action-system/metric-tooltips"
import {
  formatActionApproxUsd,
  formatActionAmount,
  formatActionBeforeAfter,
  formatActionRatioPercent,
  formatActionUsd,
  formatActionUsdBeforeAfter,
} from "@/app/lib/action-system/formatters"

function suppliedLabel(amount: number | undefined, usd: number, symbol: string): string {
  return amount != null && Number.isFinite(amount) ? `${formatActionAmount(amount, symbol, 4)} (${formatActionUsd(usd)})` : formatActionUsd(usd)
}

function suppliedRow(id: string, preview: LendTransactionPreview, symbol: string): ActionMetricRow {
  // Nothing deposited yet reads "—", never "0.00".
  const held = preview.before.suppliedValueUsd > 0 || (preview.before.suppliedAmount ?? 0) > 0
  const before = held ? suppliedLabel(preview.before.suppliedAmount, preview.before.suppliedValueUsd, symbol) : "—"
  const after = suppliedLabel(preview.after.suppliedAmount, preview.after.suppliedValueUsd, symbol)
  return {
    id,
    label: "Net balance",
    value: held
      ? formatActionUsdBeforeAfter(preview.before.suppliedValueUsd, preview.after.suppliedValueUsd)
      : formatActionBeforeAfter("—", formatActionUsd(preview.after.suppliedValueUsd)),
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
    feeAction: "supply" | "withdraw"
    overDeposit?: boolean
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
  | "blockedCta"
  | "validationErrors"
  | "warnings"
> {
  const moved = { symbol: options.symbol, amount: options.amount, usd: options.amountUsd }
  const feeUsd = frontendFeeUsd(options.feeAction, options.amountUsd)
  // Under a cent the review reads "<0.0001 USDC" and "$0.00", and the fee rounds to nothing: no such action.
  const dust = preview.allowed && options.amount > 0 && options.amountUsd < A_CENT
  const overDeposit = Boolean(options.overDeposit) && !preview.allowed
  const blockedReason = dust
    ? DUST_AMOUNT
    : preview.allowed
      ? null
      : overDeposit
        ? OVER_DEPOSIT
        : (preview.validationErrors[0] ?? "Action unavailable")
  const blockedCta = dust ? STATUS_LINES.amountBelowMinimum : overDeposit ? STATUS_LINES.exceedsDeposit : null
  const fee = {
    symbol: options.symbol,
    amount: options.amountUsd > 0 ? (feeUsd * options.amount) / options.amountUsd : 0,
    usd: feeUsd,
  }
  const allowed = preview.allowed && !dust
  const { walletSends, walletReceives, ...flowFee } = walletFlowUi(
    options.feeAction === "supply" ? { sends: [moved], fees: [fee] } : { receives: [moved], fees: [fee] },
  )
  const feeFields = allowed ? flowFee : { platformFeeLabel: "" }
  return {
    quoteId: preview.intent.id,
    allowed,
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
    ...feeFields,
    ...(allowed && walletSends ? { walletSends } : {}),
    ...(allowed && walletReceives ? { walletReceives } : {}),
    blockedReason,
    ...(blockedCta ? { blockedCta } : {}),
    validationErrors: dust ? [DUST_AMOUNT] : overDeposit ? [OVER_DEPOSIT] : preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    warnings: preview.warnings,
  }
}

/** An earnings figure under this reads "$0.00": no row. An amount under it is dust. */
export const A_CENT = 0.01

/** The reason a dust amount cannot be sent: under a cent, every figure on the review reads zero. */
export const DUST_AMOUNT = "Amount too small"

const YEAR_MS = 365 * 24 * 3600 * 1000

export const OVER_BALANCE = "The amount exceeds your wallet balance."

const OVER_DEPOSIT = "The amount exceeds your deposit."

export function lendDepositMax(balance: number, priceUsd: number, feeAction: "supply" | "repay" = "supply"): number {
  if (!(priceUsd > 0) || !(balance > 0)) return Math.max(0, balance)
  const feeTokens = (amount: number) => frontendFeeUsd(feeAction, amount * priceUsd) / priceUsd
  const proportional = balance / (1 + frontendFeeBps(feeAction) / 10_000)
  const capped = balance - feeTokens(balance)
  const fits = capped + feeTokens(capped) <= balance * (1 + 1e-12)
  return Math.max(0, fits ? Math.max(proportional, capped) : proportional)
}

/** What a Sandbox deposit of the typed amount sends: `lendDepositMax` itself when the field holds Max, which it shows cut down to the token's decimals (that cut left 0.004981 of the token behind), else the typed amount. */
export function sandboxDepositAmount(typed: number, balance: number, priceUsd: number): number {
  const max = lendDepositMax(balance, priceUsd)
  return max > 0 && typed === Number(maxFillAmount(max, tokenInputDecimals(priceUsd))) ? max : typed
}

/** A deposit's rate as the Earn row prints it (`earnApyFigures`): the base Deposit APY, and the green "+X%" borrowers' risk premiums add on top. `totalApy` is what the deposit earns, premium included (a fraction); `total` is Portfolio's Net APY. */
function depositRate(totalApy: number, riskPremiumApy: number | undefined) {
  const rate = earnApyFigures(totalApy * 100, riskPremiumApy != null ? riskPremiumApy * 100 : null)
  return {
    base: formatActionRatioPercent(rate.baseApyPct / 100),
    total: formatActionRatioPercent(rate.totalApyPct / 100),
    premiumLabel: riskPremiumLabel(rate.premiumApyPct),
  }
}

/** A withdraw that leaves less than a cent deposited closes the position. */
export function lendWithdrawCloses(preview: Pick<LendTransactionPreview, "allowed" | "before" | "after">): boolean {
  return preview.allowed && preview.before.suppliedValueUsd >= A_CENT && preview.after.suppliedValueUsd < A_CENT
}

export function mapLendDepositPreviewToActionUi(
  preview: LendTransactionPreview,
  options: {
    symbol: string
    amount: number
    marketLabel: string
    balanceAmount: number
    rewardsApy: number
    /** What borrowers' collateral risk premiums add on top of the APY (a fraction), as the Earn row's green "+X%" states it. */
    riskPremiumApy?: number
    assetPriceUsd?: number
    /** Preview: the market's preview total APY (a fraction) while nobody borrows its token; shown as the rate. */
  },
): ActionPreviewUi {
  // Do not reprice those snapshots with a separately refreshed UI oracle: that can make the amount card use one price while the before/after position metrics use another.
  const beforeSupplied = preview.before.suppliedValueUsd
  const afterSupplied = preview.after.suppliedValueUsd
  const afterApy = Math.max(0, preview.after.currentApy - Math.max(0, options.rewardsApy))
  const afterEarned = preview.after.totalEarnedUsd
  const beforeRewards = preview.before.rewardsEarnedUsd
  const afterRewards = preview.after.rewardsEarnedUsd
  const amountUsd =
    afterSupplied > beforeSupplied || preview.allowed
      ? Math.max(0, afterSupplied - beforeSupplied)
      : options.amount * (options.assetPriceUsd ?? 0)
  // The fee is pulled on top of the deposit, so the wallet must hold both: the whole balance reverted on chain.
  const total = options.amount + (amountUsd > 0 ? (frontendFeeUsd("supply", amountUsd) * options.amount) / amountUsd : 0)
  const allowed = preview.allowed && total <= options.balanceAmount * (1 + 1e-9)
  // A Max deposit leaves a rounding crumb at most: "0.00", never "<0.000001".
  const left = options.balanceAmount - total
  const walletLeft = tokenFigure(left > options.balanceAmount * 1e-8 ? left : 0, options.symbol)
  const { base: baseApyLabel, premiumLabel } = depositRate(afterApy, options.riskPremiumApy)

  return {
    ...basePreviewFields(allowed || !preview.allowed ? preview : { ...preview, allowed, validationErrors: [OVER_BALANCE] }, {
      feeAction: "supply",
      symbol: options.symbol,
      amount: options.amount,
      marketLabel: options.marketLabel,
      balanceLabel: "Balance",
      balanceAmount: options.balanceAmount,
      rateLabel: "Deposit APY",
      rateValue: baseApyLabel,
      amountUsd,
      maxAmount: lendDepositMax(options.balanceAmount, options.assetPriceUsd ?? 0),
    }),
    metrics: [
      suppliedRow("supplied-value", preview, options.symbol),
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
        ...(premiumLabel
          ? [
              {
                id: "risk-premium",
                label: "Risk premium",
                value: premiumLabel,
                tone: "positive" as const,
                tooltip: ACTION_INFO_TOOLTIPS.depositRiskPremium,
              },
            ]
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
    accrualSinceMs?: number | null
    liveAccrual?: boolean
    /** The market's Deposit APY (a fraction, rewards apart): what the interest earned grows at, as on Portfolio. */
    supplyApy?: number
    /** The rewards inside the engine's rate (a fraction); without it, what that rate holds over `supplyApy`. */
    rewardsApy?: number
    /** What borrowers' collateral risk premiums add on top of the APY (a fraction): the deposit page's "Risk premium" row. */
    riskPremiumApy?: number
  },
): ActionPreviewUi {
  const beforeSupplied = preview.before.suppliedValueUsd
  const afterSupplied = preview.after.suppliedValueUsd
  const rewardsApy = Math.max(
    0,
    options.rewardsApy ?? (options.supplyApy != null ? preview.before.currentApy - options.supplyApy : 0),
  )
  const beforeApy = Math.max(0, preview.before.currentApy - rewardsApy)
  const afterApy = afterSupplied > 0 ? Math.max(0, preview.after.currentApy - rewardsApy) : beforeApy
  const beforeRate = depositRate(beforeApy, options.riskPremiumApy)
  const afterRate = depositRate(afterApy, options.riskPremiumApy)
  // As Deposit states it: the base Deposit APY with the green "+X%" premium beside it.
  const apyChanges = beforeRate.base !== afterRate.base
  const closes = lendWithdrawCloses(preview)
  const maxWithdrawable = preview.maxWithdrawable ?? options.balanceAmount
  // Portfolio's Earned figure: the interest the deposit has earned, rewards apart, in dollars, growing at the Deposit APY. The review read "$10.8249 → $10.8249" (interest and rewards, 4 decimals) beside Portfolio's $6.42.
  const priceUsd =
    options.assetPriceUsd && options.assetPriceUsd > 0
      ? options.assetPriceUsd
      : preview.before.suppliedAmount > 0
        ? beforeSupplied / preview.before.suppliedAmount
        : 0
  const interest = preview.before.interestEarned
  const earnedUsd = Number.isFinite(interest) && interest > 0 ? interest * priceUsd : 0
  const earnApy = options.supplyApy ?? beforeApy
  // A base that already holds the accrued interest (the Sandbox engine accrues to now) ticks on from now; counting from the supply time again doubled it ("Accrued earnings $41.65 -> $20.79" on a full withdraw).
  const anchorMs = earnedUsd > 0 ? Date.now() : options.accrualSinceMs
  const earning = { baseUsd: earnedUsd, ratePerYearUsd: beforeSupplied * earnApy }
  const liveUsd =
    options.liveAccrual && anchorMs != null ? { anchorMs, before: earning, after: earning, fractionDigits: 2 } : undefined

  const accruedUsd =
    earnedUsd +
    (liveUsd ? (Math.max(0, Date.now() - liveUsd.anchorMs) / YEAR_MS) * liveUsd.before.ratePerYearUsd : 0)

  return {
    ...basePreviewFields(preview, {
      feeAction: "withdraw",
      overDeposit: options.amount > options.balanceAmount * (1 + 1e-9),
      symbol: options.symbol,
      amount: options.amount,
      marketLabel: options.marketLabel,
      balanceLabel: "Deposited",
      balanceAmount: options.balanceAmount,
      rateLabel: "Deposit APY",
      rateValue: apyChanges && !closes ? formatActionBeforeAfter(beforeRate.base, afterRate.base) : beforeRate.base,
      amountUsd:
        preview.allowed || !(options.assetPriceUsd && options.assetPriceUsd > 0)
          ? Math.max(0, beforeSupplied - afterSupplied)
          : options.amount * options.assetPriceUsd,
      maxAmount: maxWithdrawable,
    }),
    // The position after, the premium, and the interest it earned when there is any to the cent.
    metrics: [
      suppliedRow("supplied-remaining", preview, options.symbol),
      ...details(
        beforeRate.premiumLabel
          ? [
              {
                id: "risk-premium",
                label: "Risk premium",
                value: beforeRate.premiumLabel,
                tone: "positive" as const,
                tooltip: ACTION_INFO_TOOLTIPS.depositRiskPremium,
              },
            ]
          : [],
      ),
      ...(accruedUsd >= A_CENT
        ? [
            {
              id: "earnings",
              label: "Interest earned",
              value: formatActionUsd(accruedUsd),
              liveUsd,
              ...(closes ? {} : { priority: "detail" as const }),
            },
          ]
        : []),
    ],
    risk: null,
  }
}

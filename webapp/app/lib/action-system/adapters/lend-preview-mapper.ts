import type { LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { frontendFeeBps, frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { earnApyFigures } from "@/app/lib/lend-system/earn-apy"
import { maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { tokenFigure, walletFlowUi } from "@/app/lib/action-system/wallet-flow"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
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
    label: "Net balance",
    value: formatActionUsdBeforeAfter(preview.before.suppliedValueUsd, preview.after.suppliedValueUsd),
    before,
    after,
  }
}

/** What a deposit earns in a year at its APY, rewards and the risk premium in, before → after. */
function annualEarningsRow(before: { usd: number; apy: number }, after: { usd: number; apy: number }): ActionMetricRow {
  const [from, to] = [before.usd * before.apy, after.usd * after.apy]
  return {
    id: "annual-earnings",
    label: "Annual projected earnings",
    value: formatActionUsdBeforeAfter(from, to),
    before: formatActionUsd(from),
    after: formatActionUsd(to),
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
    /** A withdrawal of more than is deposited: the button reads "Exceeds deposit". */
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
  // Under a cent the review reads "<0.0001 USDC" and "$0.00", and the fee rounds to nothing: no such action (F13).
  const dust = preview.allowed && options.amount > 0 && options.amountUsd < A_CENT
  const overDeposit = Boolean(options.overDeposit) && !preview.allowed
  const blockedReason = dust
    ? DUST_AMOUNT
    : preview.allowed
      ? null
      : overDeposit
        ? OVER_DEPOSIT
        : (preview.validationErrors[0] ?? "Action unavailable")
  // The button's two words (R1#9, 23 Dec 2026): "Not available" and "Insufficient USDT" said neither what was wrong.
  const blockedCta = dust ? STATUS_LINES.amountBelowMinimum : overDeposit ? STATUS_LINES.exceedsDeposit : null
  const fee = {
    symbol: options.symbol,
    amount: options.amountUsd > 0 ? (feeUsd * options.amount) / options.amountUsd : 0,
    usd: feeUsd,
  }
  const allowed = preview.allowed && !dust
  // A blocked amount moves nothing: no "You send" or "You receive" beside the reason ("You receive 59,940.00" over a
  // 54,605.87 deposit), and no fee either: "Avana fee $59.92" stood under an amount over the deposit (P12).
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
    // A deposit's fee goes on top of it; a withdrawal's comes out of what arrives (S7-45).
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

/** An earnings figure under this reads "$0.00": no row. An amount under it is dust (F13). */
export const A_CENT = 0.01

/** The reason a dust amount cannot be sent: under a cent, every figure on the review reads zero. */
export const DUST_AMOUNT = "Amount too small"

const YEAR_MS = 365 * 24 * 3600 * 1000

export const OVER_BALANCE = "The amount exceeds your wallet balance."

/** A withdrawal of more than the deposit holds. */
const OVER_DEPOSIT = "The amount exceeds your deposit."

/**
 * The most a wallet can deposit, the fee pulled on top: the amount whose deposit and fee add up to the balance,
 * balance ÷ (1 + rate). Balance less the fee on the whole balance left 0.03 USDC behind on 25,000 (R1#10, 23 Dec 2026).
 * A fee held at its dollar cap leaves balance − cap, which is then more.
 */
export function lendDepositMax(balance: number, priceUsd: number, feeAction: "supply" | "repay" = "supply"): number {
  if (!(priceUsd > 0) || !(balance > 0)) return Math.max(0, balance)
  const feeTokens = (amount: number) => frontendFeeUsd(feeAction, amount * priceUsd) / priceUsd
  const proportional = balance / (1 + frontendFeeBps(feeAction) / 10_000)
  const capped = balance - feeTokens(balance)
  const fits = capped + feeTokens(capped) <= balance * (1 + 1e-12)
  return Math.max(0, fits ? Math.max(proportional, capped) : proportional)
}

/**
 * What a Sandbox deposit of the typed amount sends: `lendDepositMax` itself when the field holds Max, which it shows cut
 * down to the token's decimals (that cut left 0.004981 of the token behind), else the typed amount.
 */
export function sandboxDepositAmount(typed: number, balance: number, priceUsd: number): number {
  const max = lendDepositMax(balance, priceUsd)
  return max > 0 && typed === Number(maxFillAmount(max, tokenInputDecimals(priceUsd))) ? max : typed
}

/**
 * A deposit's rate as the Earn row prints it (`earnApyFigures`): the base Deposit APY, and the green "+X%" borrowers'
 * risk premiums add on top. `totalApy` is what the deposit earns, premium included (a fraction).
 */
function depositRate(totalApy: number, riskPremiumApy: number | undefined) {
  const rate = earnApyFigures(totalApy * 100, riskPremiumApy != null ? riskPremiumApy * 100 : null)
  return { base: formatActionRatioPercent(rate.baseApyPct / 100), premiumLabel: riskPremiumLabel(rate.premiumApyPct) }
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
    /** Preview (M34): the market's preview total APY (a fraction) while nobody borrows its token; shown as the rate. */
  },
): ActionPreviewUi {
  // The engine preview already carries USD-valued snapshots. Do not reprice those
  // snapshots with a separately refreshed UI oracle: that can make the amount card
  // use one price while the before/after position metrics use another.
  const beforeSupplied = preview.before.suppliedValueUsd
  const afterSupplied = preview.after.suppliedValueUsd
  // The engine's rate holds the rewards, which have their own row: counted in the Deposit APY too, frxUSD read 3.52%
  // beside the Earn list's 2.52%.
  const afterApy = Math.max(0, preview.after.currentApy - Math.max(0, options.rewardsApy))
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
  // A Max deposit leaves a rounding crumb at most: "0.00", never "<0.000001".
  const left = options.balanceAmount - total
  const walletLeft = tokenFigure(left > options.balanceAmount * 1e-8 ? left : 0, options.symbol)
  // The Earn row's two figures: "Deposit APY 3.63%" and, under it, "Risk premium +0.89%" (4.52% earned).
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
    // The supplied value and the wallet before → after. Rewards and earnings only once there are any: a first deposit
    // read "Rewards APY 0.00%" and "Lifetime earnings $0.00" (S7-11).
    metrics: [
      annualEarningsRow(
        { usd: beforeSupplied, apy: preview.before.currentApy },
        { usd: afterSupplied, apy: preview.after.currentApy },
      ),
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
        // The green "+X%" the Earn row and Key Statistics show on top of the APY, right under the Deposit APY row.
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
  // The engine's rate holds the rewards; the Deposit APY is without them, as the Earn list and the deposit page show it.
  const rewardsApy = Math.max(
    0,
    options.rewardsApy ?? (options.supplyApy != null ? preview.before.currentApy - options.supplyApy : 0),
  )
  const beforeApy = Math.max(0, preview.before.currentApy - rewardsApy)
  // Nothing left supplied earns nothing: the row keeps the APY the supply had.
  const afterApy = afterSupplied > 0 ? Math.max(0, preview.after.currentApy - rewardsApy) : beforeApy
  // As the deposit page: the base Deposit APY, with the premium on its own row (it read "APY 2.84%", premium in).
  const beforeRate = depositRate(beforeApy, options.riskPremiumApy)
  const afterRate = depositRate(afterApy, options.riskPremiumApy)
  const apyChanges = beforeRate.base !== afterRate.base
  const maxWithdrawable = preview.maxWithdrawable ?? options.balanceAmount
  // Portfolio's Earned figure (R1#8, 23 Dec 2026): the interest the deposit has earned, rewards apart, in dollars, growing
  // at the Deposit APY. The review read "$10.8249 → $10.8249" (interest and rewards, 4 decimals) beside Portfolio's $6.42.
  const priceUsd =
    options.assetPriceUsd && options.assetPriceUsd > 0
      ? options.assetPriceUsd
      : preview.before.suppliedAmount > 0
        ? beforeSupplied / preview.before.suppliedAmount
        : 0
  const interest = preview.before.interestEarned
  const earnedUsd = Number.isFinite(interest) && interest > 0 ? interest * priceUsd : 0
  const earnApy = options.supplyApy ?? beforeApy
  // A base that already holds the accrued interest (the Sandbox engine accrues to now) ticks on from now; counting
  // from the supply time again doubled it ("Accrued earnings $41.65 -> $20.79" on a full withdraw).
  const anchorMs = earnedUsd > 0 ? Date.now() : options.accrualSinceMs
  // What the deposit has earned so far: the withdrawal leaves it as it is, so it reads once.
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
      rateLabel: "Position APY",
      // An unchanged APY reads once ("4.58%"), not "4.58% -> 4.58%".
      rateValue: apyChanges ? formatActionBeforeAfter(beforeRate.base, afterRate.base) : afterRate.base,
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
      annualEarningsRow(
        { usd: beforeSupplied, apy: preview.before.currentApy },
        { usd: afterSupplied, apy: preview.after.currentApy },
      ),
      suppliedRow("supplied-remaining", preview, options.symbol),
      ...details([
        ...(afterRate.premiumLabel
          ? [{ id: "risk-premium", label: "Risk premium", value: afterRate.premiumLabel, tone: "positive" as const }]
          : []),
        ...(accruedUsd >= A_CENT
          ? [{ id: "earnings", label: "Interest earned", value: formatActionUsd(accruedUsd), liveUsd }]
          : []),
      ]),
    ],
    risk: null,
  }
}

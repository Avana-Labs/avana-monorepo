import { frontendFeeUsd, lpValueFeeToken } from "@/app/lib/fees/front-end-fee"
import { DUST_AMOUNT, OVER_BALANCE, lendDepositMax } from "@/app/lib/action-system/adapters/lend-preview-mapper"
import { formatFixed } from "@/app/lib/borrow-system/model"
import type { TransactionPreview } from "@/app/lib/borrow-system/contracts"
import type { ActionMetricRow, ActionPreviewUi, ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { humanizeBlockedReason } from "@/app/lib/action-system/blocked-reason"
import { marketBorrowApyFigures, riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import {
  BORROW_RISK_ACKNOWLEDGEMENT,
  SAFE_BORROW_HEALTH_FACTOR,
  borrowLimits,
  borrowRiskZone,
  liquidationValueUsd,
} from "@/app/lib/borrow-system/borrow-limits"
import { walletFlowUi, type TokenFigure } from "@/app/lib/action-system/wallet-flow"
import {
  formatActionApproxUsd,
  formatActionAmount,
  formatActionBeforeAfter,
  formatActionHealthFactor,
  formatActionInputAmount,
  formatActionPercent,
  formatActionPercentBeforeAfter,
  formatActionUsd,
  formatActionUsdBeforeAfter,
} from "@/app/lib/action-system/formatters"

function fixedToNumber(value: bigint, decimals: number) {
  return Number.parseFloat(formatFixed(value, decimals))
}

function hfToNumber(value: bigint | null) {
  // null = no debt → ∞. 0n = debt with zero liquidation value → underwater 0.
  if (value == null) return Number.POSITIVE_INFINITY
  return fixedToNumber(value, 18)
}

function hfTone(value: number | null): "default" | "positive" | "warning" | "danger" {
  if (value == null || !Number.isFinite(value)) return "positive"
  const tone = healthFactorBand(value).tone
  return tone === "default" ? "default" : tone
}

function riskFromPreview(preview: TransactionPreview, healthAfter: number) {
  // A repay, or any action that lifts the health factor, is no risk: it warned "Borrowing gets tighter" at 1.20 → 1.36.
  if (healthAfter > hfToNumber(preview.before.healthFactorWad)) return null
  const band = healthFactorBand(healthAfter)
  if (preview.riskLabel === "danger" || band.id === "danger") {
    return {
      level: "danger" as const,
      title: "This borrow puts your position at risk",
      message: `Health factor will drop to ${formatActionHealthFactor(healthAfter)} after this transaction. You are at risk of liquidation.`,
    }
  }
  // One scale with the health badge: "Moderate" (1.75 to 2.5) is no risk, so the button no longer read "Risky" beside
  // a MODERATE badge at 1.90 (F12). The warning starts where the badge turns "Watch".
  if (preview.riskLabel === "warning" || band.id === "watch") {
    return {
      level: "warning" as const,
      title: "Borrowing gets tighter",
      message: `Health factor will be ${formatActionHealthFactor(healthAfter)} after this transaction.`,
    }
  }
  return null
}

/** Collateral less debt: the "Net balance" row. */
function netBalanceUsd(preview: TransactionPreview, side: "before" | "after") {
  const snapshot = side === "before" ? preview.before : preview.after
  const collateral = fixedToNumber(snapshot.collateralValueUsd6, 6)
  const borrowed = fixedToNumber(snapshot.totalBorrowedUsd6, 6)
  return collateral - borrowed
}

/** What the position earns and pays in a year, and the rates its collateral and the action's debt add (`positionYield`). */
export type PositionYield = { earnsUsd: number; costsUsd: number; collateralApy: number; debtRate: number }

/** pro.aave.com's figures of the position an action leaves: its APY, yearly earnings and net balance, before → after. */
function positionRows(preview: TransactionPreview, position: PositionYield | undefined): ActionMetricRow[] {
  const equity = { before: netBalanceUsd(preview, "before"), after: netBalanceUsd(preview, "after") }
  const balance: ActionMetricRow = {
    id: "net-balance",
    label: "Net balance",
    value: formatActionUsdBeforeAfter(equity.before, equity.after),
    before: formatActionUsd(equity.before),
    after: formatActionUsd(equity.after),
  }
  if (!position) return [balance]
  const moved = (key: "collateralValueUsd6" | "totalBorrowedUsd6") =>
    fixedToNumber(preview.after[key] - preview.before[key], 6)
  const earns = {
    before: position.earnsUsd - position.costsUsd,
    after:
      position.earnsUsd +
      moved("collateralValueUsd6") * position.collateralApy -
      (position.costsUsd + moved("totalBorrowedUsd6") * position.debtRate),
  }
  const apy = (side: "before" | "after") => (equity[side] > 0.005 ? (earns[side] / equity[side]) * 100 : 0)
  return [
    {
      id: "position-apy",
      label: "Position APY",
      value: formatActionPercentBeforeAfter(apy("before"), apy("after")),
      before: formatActionPercent(apy("before")),
      after: formatActionPercent(apy("after")),
    },
    {
      id: "annual-earnings",
      label: "Annual projected earnings",
      value: formatActionUsdBeforeAfter(earns.before, earns.after),
      before: formatActionUsd(earns.before),
      after: formatActionUsd(earns.after),
    },
    balance,
  ]
}

/** The value of the pledged LP at which the position is liquidated: the collateral over its health factor. */
function liquidationPriceRow(preview: TransactionPreview, healthBefore: number, healthAfter: number): ActionMetricRow {
  const at = (side: "before" | "after", health: number) =>
    Number.isFinite(health) && health > 0
      ? formatActionUsd(fixedToNumber(preview[side].collateralValueUsd6, 6) / health)
      : "—"
  const before = at("before", healthBefore)
  const after = at("after", healthAfter)
  return { id: "liq-price", label: "Liquidation price", value: `${before} → ${after}`, before, after }
}

function borrowingPowerRow(preview: TransactionPreview): ActionMetricRow {
  const before = safeBorrowingPowerUsd(preview, "before")
  const after = safeBorrowingPowerUsd(preview, "after")
  return {
    id: "borrowing-power",
    label: "Borrowing power",
    value: formatActionUsdBeforeAfter(before, after),
    before: formatActionUsd(before),
    after: formatActionUsd(after),
  }
}

function borrowingPowerUsd(preview: TransactionPreview, side: "before" | "after") {
  const snapshot = side === "before" ? preview.before : preview.after
  return fixedToNumber(snapshot.availableBorrowCapacityUsd6, 6)
}

/**
 * "Borrowing power" as every form and list names it: the safe maximum (`borrowLimits`, a health factor of 1.10 within
 * the collateral factor's capacity), the Borrow form's Max and the Borrow list's "Available" (`availableToBorrowUsd`).
 * Remove read the full capacity under the same name: $2,745.45 beside the Borrow page's 2,454.72 (XM2).
 */
function safeBorrowingPowerUsd(preview: TransactionPreview, side: "before" | "after") {
  const snapshot = side === "before" ? preview.before : preview.after
  return borrowLimits({
    liquidationValueUsd: liquidationValueUsd(snapshot),
    debtUsd: fixedToNumber(snapshot.totalBorrowedUsd6, 6),
    borrowPowerUsd: borrowingPowerUsd(preview, side),
    liquidityUsd: null,
  }).safeUsd
}

/** A fee charged in the action's own token, on its dollar value: what the router takes of it. */
function feeInToken(action: string, amountUsd: number, symbol: string, priceUsd: number | null): TokenFigure {
  const usd = frontendFeeUsd(action, amountUsd)
  return { symbol, amount: usd / (priceUsd ?? 1), usd }
}

/**
 * What the wallet holds, by token, and the pool's two tokens: the Sandbox's LP-value fee leaves the wallet in the
 * first of the pool's tokens it holds enough of, its stable side first (`lpValueFeeSymbols`).
 */
export type LpFeeHoldings =
  | {
      rows: ReadonlyArray<{ assetId?: string; symbol?: string; amount: number; valueUsd?: number }>
      poolSymbols: readonly string[]
    }
  | null
  | undefined

/**
 * A pledge's or a Remove's fee, on the LP's value: named in the pool's token the wallet pays it in when the holdings
 * say (the Sandbox ledger takes the same one, F3), else in dollars only.
 */
function lpValueFeeFlow(action: string, lpUsd: number, holdings: LpFeeHoldings): { fees: TokenFigure[] } | { feesUsd: number } {
  const usd = frontendFeeUsd(action, lpUsd)
  const token = holdings ? lpValueFeeToken(holdings.rows, usd, holdings.poolSymbols) : null
  return token ? { fees: [token] } : { feesUsd: usd }
}

/** Moves rows behind the summary's "Show more" toggle. */
function details(rows: ActionMetricRow[]): ActionMetricRow[] {
  return rows.map((row) => ({ ...row, priority: "detail" as const }))
}

function creditScopeMetric(scopeLabel?: string): ActionMetricRow[] {
  if (!scopeLabel) return []
  return details([
    {
      id: "credit-scope",
      label: "Spoke",
      value: scopeLabel,
      tooltip: `Each pool on the ${scopeLabel} spoke is its own account: only this pool's collateral backs its borrowing. Borrowing power, collateral and health below are this pool's, the figures Portfolio shows for it.`,
    },
  ])
}

export function mapBorrowTransactionPreviewToActionUi(
  preview: TransactionPreview,
  options: {
    /** The position's yearly yield and cost, for its APY and earnings rows. */
    position?: PositionYield
    symbol: string
    amountUsd: number
    marketLabel: string
    ratePct: number
    /** The market's collateral risk (bps) inside `ratePct`: the review names what it adds, as the Borrow list's "+X%". */
    riskPremiumBps?: number | null
    balanceLabel: string
    balanceUsd: number
    rateLabel?: string
    creditScopeLabel?: string
    liquidationThresholdPct?: number
    maxBorrowUsd?: number
    /** The same batch pledges a wallet LP first: the safe maximum counts its collateral (the account after it). */
    pledging?: boolean
    /** That LP: its pair and its value, so the review states it leaves the wallet and the fee on it (S7-54). */
    pledge?: { pairLabel: string; valueUsd: number }
    /** The wallet's tokens, so the pledge's fee is named in the one it is paid in (Sandbox). */
    lpFeeHoldings?: LpFeeHoldings
    /** The borrow asset's available market liquidity (USD). Max, "Available to borrow" and the blocked message use
     * the smaller of this and the borrowing power. */
    availableLiquidityUsd?: number | null
    /** Live oracle price of the borrow asset. The amount the user types is a TOKEN
     * quantity, so the pill/review label and the Max amount are in tokens while the
     * engine (and amountUsd) stay in USD. Omitted -> falls back to USD-denominated. */
    priceUsd?: number
  },
): ActionPreviewUi {
  const price = options.priceUsd && options.priceUsd > 0 ? options.priceUsd : null
  const amountTokens = price ? options.amountUsd / price : options.amountUsd
  const beforeCollateral = fixedToNumber(preview.before.collateralValueUsd6, 6)
  const afterCollateral = fixedToNumber(preview.after.collateralValueUsd6, 6)
  const healthBefore = hfToNumber(preview.before.healthFactorWad)
  const healthAfter = hfToNumber(preview.after.healthFactorWad)
  const debtBefore = fixedToNumber(preview.before.totalBorrowedUsd6, 6)
  const debtAfter = fixedToNumber(preview.after.totalBorrowedUsd6, 6)
  const beforeLtvPct = fixedToNumber(preview.before.currentLtvWad, 18) * 100
  const afterLtvPct = fixedToNumber(preview.after.currentLtvWad, 18) * 100
  // Max and "Maximum safe borrow" stop at a health factor of 1.10 (F-055), within the borrowing power (the collateral
  // factor, which in Aave V4 also ends at a health factor of 1.00) and the asset's available market liquidity.
  const borrowPowerCapUsd = options.maxBorrowUsd ?? borrowingPowerUsd(preview, "before")
  const liquidityUsd =
    options.availableLiquidityUsd != null && Number.isFinite(options.availableLiquidityUsd)
      ? Math.max(0, options.availableLiquidityUsd)
      : null
  const limits = borrowLimits({
    // Collateral alone sets the liquidation value, so with a pledge in the batch it is read after it.
    liquidationValueUsd: liquidationValueUsd(options.pledging ? preview.after : preview.before, options.liquidationThresholdPct),
    debtUsd: debtBefore,
    borrowPowerUsd: borrowPowerCapUsd,
    liquidityUsd,
  })
  const maxBorrowUsd = limits.safeUsd
  const zone = borrowRiskZone(options.amountUsd, limits)
  // Half a cent of slack so a Max that rounds up by a fraction of a cent still passes.
  const exceedsLiquidity = liquidityUsd != null && options.amountUsd > liquidityUsd + 0.005
  const allowed = preview.allowed && !exceedsLiquidity && zone !== "blocked"
  // Past the safe maximum, down to a health factor of 1.00: allowed once the liquidation risk is accepted at Review.
  const needsRiskAcknowledgement = allowed && zone === "acknowledge"
  const rawBlockedReason = preview.validationErrors[0] ?? ""
  const limitingCondition =
    limits.limitedBy === "health"
      ? `a health factor of ${SAFE_BORROW_HEALTH_FACTOR.toFixed(2)}`
      : (liquidityUsd != null ? limits.limitedBy === "liquidity" : /liquidity/i.test(rawBlockedReason))
        ? "available market liquidity"
        : options.creditScopeLabel
          ? `borrowing power in ${options.creditScopeLabel}`
          : "available borrowing power"
  const blockedReason =
    !allowed && options.amountUsd > maxBorrowUsd
      ? `Maximum safe borrow is ${formatActionUsd(maxBorrowUsd, { exact: true })}, limited by ${limitingCondition}.`
      : (humanizeBlockedReason(rawBlockedReason) ?? "Action unavailable")
  const risk = needsRiskAcknowledgement
    ? {
        level: "danger" as const,
        title: "Above the maximum safe borrow",
        message: `Maximum safe borrow is ${formatActionUsd(maxBorrowUsd, { exact: true })}. This amount takes the health factor to ${formatActionHealthFactor(healthAfter)}, and Review asks you to accept the liquidation risk.`,
      }
    : riskFromPreview(preview, healthAfter)
  // The rate is the Hub's × (1 + the market's collateral risk): the green row under it is the part the risk adds.
  // Quoted as an APY, as Loop quotes the same debt, each rate rounded once: the premium is the rounded total less the
  // rounded base, so the two figures shown add up (4.69% + 0.47% read as 5.15%, 22 Dec review).
  const rate = marketBorrowApyFigures(options.ratePct, options.riskPremiumBps)
  const premiumLabel = riskPremiumLabel(rate.premiumApyPct)

  return {
    quoteId: preview.intent.id,
    allowed,
    amountLabel: formatActionAmount(amountTokens, options.symbol),
    amountUsd: options.amountUsd,
    amountUsdLabel: formatActionApproxUsd(options.amountUsd),
    // The chain's simple-interest APR (baseBorrowAprWad) compounded into the APY every borrow figure quotes, Loop's too:
    // the base rate, as the asset page and the lists show a Borrow APY; the "Risk premium" row adds this market's
    // collateral risk on top (22 Dec QA). Without a premium the two are the same figure.
    rateLabel: options.rateLabel ?? "Borrow APY",
    rateValue: formatActionPercent(rate.baseApyPct),
    marketLabel: "Market",
    marketValue: options.marketLabel,
    balanceLabel: options.balanceLabel,
    // "Available to borrow" is what Max fills: the safe maximum.
    balanceValue: formatActionUsd(Math.min(options.balanceUsd, maxBorrowUsd)),
    // Max is the safe maximum expressed in the same TOKEN unit the user types.
    maxAmount: price ? maxBorrowUsd / price : maxBorrowUsd,
    // The summary's key rows (A12, Josue 3 Dec 2026): the Borrow APY (the position's rate, so no "Position APY" row),
    // the debt before → after and the fees, with the health factor's bar; the borrowing power and the rest open under
    // "Show more".
    metrics: [
      ...(premiumLabel
        ? [{ id: "risk-premium", label: "Risk premium", value: premiumLabel, tone: "positive" as const, priority: "detail" as const }]
        : []),
      {
        id: "total-debt",
        label: "Total debt",
        value: formatActionUsdBeforeAfter(debtBefore, debtAfter),
        before: formatActionUsd(debtBefore),
        after: formatActionUsd(debtAfter),
      },
      {
        id: "health-factor",
        label: "Health factor",
        value: formatActionBeforeAfter(formatActionHealthFactor(healthBefore), formatActionHealthFactor(healthAfter)),
        before: formatActionHealthFactor(healthBefore),
        after: formatActionHealthFactor(healthAfter),
        // The number itself: the bar and the tone never read the label back (German "3,15" read 315; 23 Dec review).
        rawAfter: healthAfter,
        tone: hfTone(healthAfter),
      },
      ...positionRows(preview, options.position).filter((row) => row.id !== "annual-earnings"),
      liquidationPriceRow(preview, healthBefore, healthAfter),
      // On the basis of "Available to borrow" and Max: the safe maximum (a health factor of 1.10), not the collateral
      // factor's full capacity, so the form and its summary name one figure ($3,984 read as $4,175, 22 Dec review).
      ...details([
        {
          id: "borrowing-power",
          label: "Borrowing power",
          value: formatActionUsdBeforeAfter(maxBorrowUsd, Math.max(0, maxBorrowUsd - options.amountUsd)),
          before: formatActionUsd(maxBorrowUsd),
          after: formatActionUsd(Math.max(0, maxBorrowUsd - options.amountUsd)),
        },
      ]),
      ...creditScopeMetric(options.creditScopeLabel),
      ...details([
        {
          id: "ltv",
          label: "LTV",
          value: formatActionPercentBeforeAfter(beforeLtvPct, afterLtvPct),
          before: formatActionPercent(beforeLtvPct),
          after: formatActionPercent(afterLtvPct),
        },
        ...(options.liquidationThresholdPct != null
          ? [
              {
                id: "liquidation-threshold",
                label: "Liquidation threshold",
                value: formatActionPercent(options.liquidationThresholdPct),
              },
            ]
          : []),
        {
          id: "net-collateral",
          label: "Net collateral",
          value: formatActionUsdBeforeAfter(beforeCollateral, afterCollateral),
          before: formatActionUsd(beforeCollateral),
          after: formatActionUsd(afterCollateral),
        },
      ]),
    ],
    ...walletFlowUi(
      (() => {
        const borrowFee = feeInToken("borrow", options.amountUsd, options.symbol, price)
        const pledgeFee = options.pledge && !preview.fees ? lpValueFeeFlow("pledge", options.pledge.valueUsd, options.lpFeeHoldings) : null
        return {
          receives: [{ symbol: options.symbol, amount: amountTokens, usd: options.amountUsd }],
          ...(options.pledge ? { lpSent: options.pledge.pairLabel, lpSentUsd: options.pledge.valueUsd } : {}),
          fees: preview.fees ?? [borrowFee, ...(pledgeFee && "fees" in pledgeFee ? pledgeFee.fees : [])],
          ...(pledgeFee && "feesUsd" in pledgeFee ? { feesUsd: pledgeFee.feesUsd } : {}),
        }
      })(),
    ),
    risk,
    blockedReason: allowed ? null : blockedReason,
    validationErrors: preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    ...(needsRiskAcknowledgement ? { riskAcknowledgement: BORROW_RISK_ACKNOWLEDGEMENT } : {}),
    warnings: preview.warnings,
  }
}

/** Repay's Max in tokens: the debt, or what the wallet holds less the fee on top when that is lower. */
export function repayMaxTokens(debtTokens: number, priceUsd: number, walletBalance: number | null | undefined): number {
  return walletBalance == null ? debtTokens : Math.min(debtTokens, lendDepositMax(walletBalance, priceUsd, "repay"))
}

export function mapBorrowRepayPreviewToActionUi(
  preview: TransactionPreview,
  options: {
    /** The position's yearly yield and cost, for its APY and earnings rows. */
    position?: PositionYield
    symbol: string
    amountUsd: number
    marketLabel: string
    /** Token price used to express the repay input and Max in asset units. */
    priceUsd?: number
    selectedDebtUsd: number
    yearlyInterestSavedUsd: number
    creditScopeLabel?: string
    exceedsDebt?: boolean
    /** The debt token the wallet holds; null or omitted while it is not known. */
    walletBalance?: number | null
  },
): ActionPreviewUi {
  const beforeDebt = options.selectedDebtUsd
  const repaidUsd = fixedToNumber(preview.before.totalBorrowedUsd6 - preview.after.totalBorrowedUsd6, 6)
  const afterDebt = Math.max(0, beforeDebt - repaidUsd)
  const healthBefore = hfToNumber(preview.before.healthFactorWad)
  // Repaying it all leaves no debt: "∞", not the engine's rounding remainder (a Max repay showed "859.3M", 14 Dec 2026).
  // Only when no other debt is left on the position: clearing USDC while GHO is still owed is not ∞.
  const otherDebtAfter = Math.max(0, fixedToNumber(preview.after.totalBorrowedUsd6, 6) - afterDebt)
  const healthAfter =
    afterDebt < 0.01 && otherDebtAfter < 0.01 ? Number.POSITIVE_INFINITY : hfToNumber(preview.after.healthFactorWad)
  // Block over-debt repays here: the engine silently caps them instead of throwing, so an
  // inflated amount would otherwise reach the CTA and persist as the processed amount.
  const exceedsDebt = options.exceedsDebt ?? false
  const price = options.priceUsd && options.priceUsd > 0 ? options.priceUsd : null
  const amountTokens = price ? options.amountUsd / price : options.amountUsd
  const maxAmount = repayMaxTokens(price ? beforeDebt / price : beforeDebt, price ?? 1, options.walletBalance)
  // The wallet pays the repayment and the fee on top: an amount over what it holds failed after Review.
  const exceedsWallet = !exceedsDebt && options.walletBalance != null && amountTokens > maxAmount * (1 + 1e-9)
  const allowed = preview.allowed && !exceedsDebt && !exceedsWallet

  return {
    quoteId: preview.intent.id,
    allowed,
    // Four decimals: Max fills the debt with its accrued interest, which read "Repay 50.000001 GHO".
    amountLabel: formatActionAmount(amountTokens, options.symbol, 4),
    amountUsd: options.amountUsd,
    amountUsdLabel: formatActionApproxUsd(options.amountUsd),
    // In the debt token, like the amount typed; the USD equivalent sits under the input.
    rateLabel: "Repay amount",
    rateValue: formatActionAmount(amountTokens, options.symbol, 4),
    marketLabel: "Market",
    marketValue: options.marketLabel,
    balanceLabel: "Outstanding debt",
    balanceValue: price
      ? formatActionAmount(beforeDebt / price, options.symbol, 4)
      : formatActionUsd(beforeDebt, { exact: true }),
    maxAmount,
    // "Repay amount" repeats the amount, so the debt left is the key row with the fee and the health factor's bar.
    metrics: [
      {
        id: "remaining-debt",
        label: "Remaining Loan",
        value: formatActionUsdBeforeAfter(beforeDebt, afterDebt),
        before: formatActionUsd(beforeDebt),
        after: formatActionUsd(afterDebt),
      },
      ...positionRows(preview, options.position).filter((row) => row.id !== "annual-earnings"),
      borrowingPowerRow(preview),
      {
        id: "health-factor",
        label: "Health factor",
        value: formatActionBeforeAfter(formatActionHealthFactor(healthBefore), formatActionHealthFactor(healthAfter)),
        before: formatActionHealthFactor(healthBefore),
        after: formatActionHealthFactor(healthAfter),
        // The number itself: the bar and the tone never read the label back (German "3,15" read 315; 23 Dec review).
        rawAfter: healthAfter,
        tone: hfTone(healthAfter),
      },
      ...creditScopeMetric(options.creditScopeLabel),
      ...details([
        {
          id: "interest-saved",
          label: "Interest saved (est. yearly)",
          value: formatActionUsd(options.yearlyInterestSavedUsd),
          tone: options.yearlyInterestSavedUsd > 0 ? "positive" : "default",
        },
      ]),
    ],
    ...walletFlowUi({
      sends: [{ symbol: options.symbol, amount: amountTokens, usd: options.amountUsd }],
      fees: preview.fees ?? [feeInToken("repay", options.amountUsd, options.symbol, price)],
    }),
    risk: riskFromPreview(preview, healthAfter),
    blockedReason: allowed
      ? null
      : exceedsDebt
        ? `Amount exceeds outstanding debt. Maximum repay is ${price ? formatActionAmount(beforeDebt / price, options.symbol, 4) : formatActionUsd(beforeDebt, { exact: true })}.`
        : exceedsWallet
          ? OVER_BALANCE
          : (humanizeBlockedReason(preview.validationErrors[0]) ?? "Action unavailable"),
    validationErrors: exceedsWallet ? [OVER_BALANCE] : preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    warnings: preview.warnings,
  }
}

export function mapBorrowSupplyPreviewToActionUi(
  preview: TransactionPreview,
  options: {
    /** The position's yearly yield and cost, for its APY and earnings rows. */
    position?: PositionYield
    symbol: string
    amountUsd: number
    marketLabel: string
    poolLabel: string
    collateralSymbol: string
    borrowSymbol: string
    collateralFactorPct: number
    /** The LP's collateral risk premium, as the market page states it; null when it is not known. */
    riskPremiumPct?: number | null
    /** What the wallet can borrow in the market before and after the pledge, as the Borrow form offers it. */
    availableUsd: readonly [number, number]
    borrowableAssetsLabel: string
    borrowableAssetSymbols: string[]
    creditScopeLabel?: string
    walletBalanceUsd?: number
    /** The wallet's tokens, so the fee is named in the one it is paid in (Sandbox). */
    lpFeeHoldings?: LpFeeHoldings
  },
): ActionPreviewUi {
  const [availableBefore, availableAfter] = options.availableUsd
  const healthBefore = hfToNumber(preview.before.healthFactorWad)
  const healthAfter = hfToNumber(preview.after.healthFactorWad)
  const maxPledgeUsd = options.walletBalanceUsd ?? 0
  const creditedUsd = fixedToNumber(preview.after.collateralValueUsd6 - preview.before.collateralValueUsd6, 6)
  const pledgeUsdRaw = preview.allowed && creditedUsd > 0 ? creditedUsd : options.amountUsd
  // The amount typed when the engine credits it to the cent: typing 4,000 read "$3,999.99" after the USD → LP → USD
  // round trip lost a micro-dollar (F11). The Pledge field's Max fills the value rounded to the cent (`pledgeFillAmount`), so a
  // $9,999.996 LP filled 10,000 reads 10,000.00. Any other credited figure is rounded to the cent, never cut.
  const pledgeUsd =
    Math.abs(pledgeUsdRaw - options.amountUsd) < 0.01 && options.amountUsd > 0
      ? Math.round(options.amountUsd * 100) / 100
      : Math.round(pledgeUsdRaw * 100) / 100
  // The rounded Max can read up to half a cent over the raw balance.
  const exceedsBalance = maxPledgeUsd > 0 && Math.round(options.amountUsd * 100) > Math.round(maxPledgeUsd * 100)
  // Under a cent the review read "Pledge $0.00" (F13): no such pledge.
  const dust = preview.allowed && options.amountUsd > 0 && pledgeUsd < 0.01
  const blockedReason = preview.allowed
    ? exceedsBalance
      ? `Maximum pledge is ${formatActionUsd(maxPledgeUsd, { exact: true })}, limited by wallet LP balance.`
      : dust
        ? DUST_AMOUNT
        : null
    : exceedsBalance
      ? `Maximum pledge is ${formatActionUsd(maxPledgeUsd, { exact: true })}, limited by wallet LP balance.`
      : (humanizeBlockedReason(preview.validationErrors[0]) ?? "Action unavailable")

  return {
    quoteId: preview.intent.id,
    allowed: preview.allowed && !exceedsBalance && !dust,
    amountLabel: formatActionUsd(pledgeUsd, { exact: true }),
    // The whole NFT is pledged, so the review shows its value in USD, not the typed figure under an "LP" pill: a
    // typed 1,000 read "1,000 LP" while a $43,749 position was pledged (AN-12, F-059).
    amountValue: formatActionInputAmount(pledgeUsd, 2),
    // No "USD" pill: the chip keeps the LP pair's icon and name, the dollar figure sits under the amount (#32).
    assetLabel: options.poolLabel,
    assetSymbol: options.collateralSymbol,
    borrowSymbol: options.borrowSymbol,
    amountUsd: pledgeUsd,
    amountUsdLabel: formatActionUsd(pledgeUsd, { exact: true }),
    // "Max LTV", the collateral factor's one name on every page (22 Dec QA).
    rateLabel: "Max LTV",
    rateValue: formatActionPercent(options.collateralFactorPct),
    marketLabel: "Market",
    marketValue: options.marketLabel,
    balanceLabel: maxPledgeUsd > 0 ? "Wallet balance" : "Borrow power",
    balanceValue: maxPledgeUsd > 0 ? formatActionUsd(maxPledgeUsd) : formatActionUsd(availableAfter),
    maxAmount: maxPledgeUsd > 0 ? maxPledgeUsd : null,
    // The collateral factor is the rate row already: no metric row repeats it. The summary shows it, the borrowing
    // power before → after and the fees with the health factor's bar; the assets it unlocks and the rest open under
    // "Show more".
    metrics: [
      {
        id: "available-to-borrow",
        label: "Borrowing power",
        value: formatActionUsdBeforeAfter(availableBefore, availableAfter),
        before: formatActionUsd(availableBefore),
        after: formatActionUsd(availableAfter),
      },
      ...positionRows(preview, options.position),
      {
        id: "hf",
        label: "Health factor",
        value: formatActionBeforeAfter(formatActionHealthFactor(healthBefore), formatActionHealthFactor(healthAfter)),
        before: formatActionHealthFactor(healthBefore),
        after: formatActionHealthFactor(healthAfter),
        // The number itself: the bar and the tone never read the label back (German "3,15" read 315; 23 Dec review).
        rawAfter: healthAfter,
        tone: hfTone(healthAfter),
      },
      ...details([
        {
          id: "borrowable-assets",
          label: "Borrowable assets",
          value: options.borrowableAssetsLabel,
          tokenSymbols: options.borrowableAssetSymbols,
        },
      ]),
      ...creditScopeMetric(options.creditScopeLabel),
      // The premium the market page shows; "Collateral risk 4.50%" was the liquidation gap under another name (SM-12).
      ...details(
        !(options.riskPremiumPct != null && options.riskPremiumPct > 0)
          ? []
          : [
              {
                id: "collateral-risk",
                label: "Collateral risk premium",
                value: formatActionPercent(options.riskPremiumPct),
              },
            ],
      ),
    ],
    // The LP itself leaves the wallet, and the fee on its dollar value (what the router charges) with it.
    ...walletFlowUi({
      lpSent: options.poolLabel,
      lpSentUsd: pledgeUsd,
      ...(preview.fees ? { fees: preview.fees } : lpValueFeeFlow("pledge", pledgeUsdRaw, options.lpFeeHoldings)),
    }),
    risk: null,
    blockedReason,
    validationErrors: preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    warnings: preview.warnings,
  }
}

export function mapBorrowRemovePreviewToActionUi(
  preview: TransactionPreview,
  options: {
    /** The position's yearly yield and cost, for its APY and earnings rows. */
    position?: PositionYield
    percent: number
    safePercent: number
    removeUsd: number
    marketLabel: string
    creditScopeLabel?: string
    /** The LP's pair name and first token, so the button, pending view and receipt show the pair icon and the amount. */
    poolLabel?: string
    collateralSymbol?: string
    /** The wallet's tokens, so the fee is named in the one it is paid in (Sandbox). */
    lpFeeHoldings?: LpFeeHoldings
  },
): ActionPreviewUi {
  const beforeCollateral = fixedToNumber(preview.before.collateralValueUsd6, 6)
  const afterCollateral = fixedToNumber(preview.after.collateralValueUsd6, 6)
  // Blocked simulations keep `after` equal to `before`, so the state delta would render an
  // unsafe request as $0.00. Blocked previews use the requested amount instead.
  const simulatedRemoveUsd = Math.max(0, beforeCollateral - afterCollateral)
  const removeUsd = preview.allowed ? simulatedRemoveUsd : Math.max(0, options.removeUsd)
  const healthBefore = hfToNumber(preview.before.healthFactorWad)
  const healthAfter = hfToNumber(preview.after.healthFactorWad)

  return {
    quoteId: preview.intent.id,
    allowed: preview.allowed,
    // The amount in dollars on the button ("Remove $499.97"); the slider already says the percentage.
    amountLabel: formatActionUsd(removeUsd, { exact: true }),
    amountValue: String(options.percent),
    // The figure is a percentage of the position, so its pill reads "%" (it read "49 LP"); the Collateral card above
    // names the pair.
    amountUnitLabel: "%",
    // No "USD" pill: the chip keeps the LP pair's icon and name, the dollar figure sits under the amount (#32).
    assetLabel: options.poolLabel ?? "LP",
    assetSymbol: options.collateralSymbol ?? "LP",
    amountUsd: removeUsd,
    amountUsdLabel: formatActionUsd(removeUsd, { exact: true }),
    // No rate: the APY of a position on its way out says nothing about the Remove (S7-40).
    rateLabel: "",
    rateValue: "",
    marketLabel: "Market",
    marketValue: options.marketLabel,
    balanceLabel: "Removing",
    balanceValue: formatActionUsd(removeUsd, { exact: true }),
    maxAmount: options.safePercent,
    // The collateral the percentage leaves, the borrowing power and the health factor's bar.
    metrics: [
      {
        id: "net-collateral",
        label: "Net collateral",
        value: formatActionUsdBeforeAfter(beforeCollateral, afterCollateral),
        before: formatActionUsd(beforeCollateral),
        after: formatActionUsd(afterCollateral),
      },
      ...positionRows(preview, options.position),
      borrowingPowerRow(preview),
      {
        id: "hf",
        label: "Health factor",
        value: formatActionBeforeAfter(formatActionHealthFactor(healthBefore), formatActionHealthFactor(healthAfter)),
        before: formatActionHealthFactor(healthBefore),
        after: formatActionHealthFactor(healthAfter),
        // The number itself: the bar and the tone never read the label back (German "3,15" read 315; 23 Dec review).
        rawAfter: healthAfter,
        tone: hfTone(healthAfter),
      },
      ...creditScopeMetric(options.creditScopeLabel),
    ],
    ...walletFlowUi({
      // The whole position comes back as the LP it was. A part of it comes back as the pool's tokens on chain (the
      // quote's `receives`), and as that share of the LP, unpledged, in Sandbox, which quotes no tokens: it read
      // "You receive WBTC + WETH" with no amounts while the wallet got $1,360.54 of LP and no token moved (QA #15, #50).
      ...(options.percent >= 100 || !preview.receives
        ? { lpReceived: options.poolLabel ?? "LP", lpReceivedUsd: removeUsd }
        : { receives: preview.receives }),
      ...(preview.fees ? { fees: preview.fees } : lpValueFeeFlow("withdrawCollateral", removeUsd, options.lpFeeHoldings)),
    }),
    risk: riskFromPreview(preview, hfToNumber(preview.after.healthFactorWad)),
    blockedReason: preview.allowed
      ? null
      : (humanizeBlockedReason(preview.validationErrors[0]) ?? "Action unavailable"),
    validationErrors: preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    warnings: preview.warnings,
  }
}

/** Rows the receipt already states: the premium under its rate, the wallet's own rows and the fee. */
const RECEIPT_STATED_ROWS = new Set(["risk-premium", "loop-risk-premium"])

/**
 * The review's rows on the receipt, each as the action left it, in the review's order with the market between the key
 * rows and the detail ones (as Earn's receipt, `lendReceiptRows`). An endless or unknown health factor has no row.
 */
export function reviewReceiptRows(
  preview: Pick<ActionPreviewUi, "metrics" | "marketValue">,
  skip: readonly string[] = [],
): Array<{ id: string; label: string; value: string }> {
  const row = (metric: ActionMetricRow) => {
    const value = (metric.after ?? metric.value)?.trim()
    if (!value || RECEIPT_STATED_ROWS.has(metric.id) || skip.includes(metric.id)) return []
    if ((metric.id === "hf" || metric.id === "health-factor") && (value === "∞" || value === "—")) return []
    // A receipt states the result: "Health factor", not the review's "Projected health factor".
    const label = metric.id === "hf" || metric.id === "health-factor" ? "Health factor" : metric.label
    return [{ id: metric.id, label, value }]
  }
  const market = preview.marketValue?.trim()
  return [
    ...preview.metrics.filter((metric) => metric.priority !== "detail").flatMap(row),
    ...(market ? [{ id: "market", label: "Market", value: market }] : []),
    ...preview.metrics.filter((metric) => metric.priority === "detail").flatMap(row),
  ]
}

export function mapBorrowSuccessToActionUi(options: {
  title: string
  /** Only what the rows below it do not say; a receipt needs none (S7-50). */
  description?: string
  receiptHash: string | null
  receiptChainId?: number
  metrics: ActionPreviewUi["metrics"]
  href: string
  primaryCtaLabel?: string
  preview?: Pick<
    ActionPreviewUi,
    | "quoteId"
    | "amountLabel"
    | "amountUsd"
    | "rateLabel"
    | "rateValue"
    | "marketValue"
    | "platformFeeUsd"
    | "platformFeeTokens"
    | "walletSends"
    | "walletReceives"
  > | null
  verb?: string
  /** Q-409 action of the receipt's fee row; none (no fee) for claim. */
  feeAction?: string | null
  feeIncluded?: boolean
}): ActionSuccessUi {
  const healthFactor = options.metrics.find((row) => row.id === "hf" || row.id === "health-factor")
  const health = healthFactor?.after ?? healthFactor?.value
  // The review's risk premium under the rate (Deposit, Borrow, Loop), on the receipt too: the receipt never shows a
  // rate without the "+X%" the review added to it (Sandbox run 23 Dec, items 18 and 29). One builder for both networks.
  const premiumRow = options.metrics.find((row) => row.id === "risk-premium" || row.id === "loop-risk-premium")
  const ratePremium = options.preview?.rateValue?.trim() ? (premiumRow?.after ?? premiumRow?.value)?.trim() : undefined
  return {
    ...(health && health !== "∞" && health !== "—"
      ? { receiptRows: [{ id: "hf", label: "Health factor", value: health }] }
      : {}),
    quoteId: options.preview?.quoteId,
    title: options.title,
    ...(options.description ? { description: options.description } : {}),
    receiptHash: options.receiptHash,
    receiptChainId: options.receiptChainId,
    metrics: options.metrics,
    primaryCtaLabel: options.primaryCtaLabel ?? "View portfolio",
    primaryCtaHref: options.href,
    secondaryCtaLabel: "Done",
    receiptContext: options.preview
      ? {
          verb: options.verb ?? "Action",
          amountUsd: options.preview.amountUsd,
          amountLabel: options.preview.amountLabel,
          rateLabel: options.preview.rateLabel,
          rateValue: options.preview.rateValue,
          ...(ratePremium ? { ratePremium } : {}),
          marketValue: options.preview.marketValue,
          // The review's own fee and wallet rows, so the two cannot disagree.
          platformFeeUsd:
            options.feeIncluded === false
              ? 0
              : (options.preview.platformFeeUsd ?? frontendFeeUsd(options.feeAction ?? "", options.preview.amountUsd ?? 0)),
          ...(options.feeIncluded !== false && options.preview.platformFeeTokens
            ? { platformFeeTokens: options.preview.platformFeeTokens }
            : {}),
          ...(options.preview.walletSends ? { walletSends: options.preview.walletSends } : {}),
          ...(options.preview.walletReceives ? { walletReceives: options.preview.walletReceives } : {}),
        }
      : undefined,
  }
}

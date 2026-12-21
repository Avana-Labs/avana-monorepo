import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { formatFixed } from "@/app/lib/borrow-system/model"
import type { TransactionPreview } from "@/app/lib/borrow-system/contracts"
import type { ActionMetricRow, ActionPreviewUi, ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { humanizeBlockedReason } from "@/app/lib/action-system/blocked-reason"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import {
  BORROW_RISK_ACKNOWLEDGEMENT,
  SAFE_BORROW_HEALTH_FACTOR,
  borrowLimits,
  borrowRiskZone,
  liquidationValueUsd,
} from "@/app/lib/borrow-system/borrow-limits"
import {
  formatActionApproxUsd,
  formatActionAmount,
  formatActionBeforeAfter,
  formatActionFeeSummary,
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
  const band = healthFactorBand(healthAfter)
  if (preview.riskLabel === "danger" || band.id === "danger") {
    return {
      level: "danger" as const,
      title: "This borrow puts your position at risk",
      message: `Health factor will drop to ${formatActionHealthFactor(healthAfter)} after this transaction. You are at risk of liquidation.`,
    }
  }
  if (preview.riskLabel === "warning" || band.id === "watch" || band.id === "moderate") {
    return {
      level: "warning" as const,
      title: "Borrowing gets tighter",
      message: `Health factor will be ${formatActionHealthFactor(healthAfter)} after this transaction.`,
    }
  }
  return null
}

// Collateral minus borrowed = position equity (surfaced in the UI as "Position
// equity"). A borrow adds equal debt and cash, so equity is unchanged — the label
// avoids reading like a borrow costs money.
function netBalanceUsd(preview: TransactionPreview, side: "before" | "after") {
  const snapshot = side === "before" ? preview.before : preview.after
  const collateral = fixedToNumber(snapshot.collateralValueUsd6, 6)
  const borrowed = fixedToNumber(snapshot.totalBorrowedUsd6, 6)
  return collateral - borrowed
}

function borrowingPowerUsd(preview: TransactionPreview, side: "before" | "after") {
  const snapshot = side === "before" ? preview.before : preview.after
  return fixedToNumber(snapshot.availableBorrowCapacityUsd6, 6)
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
    symbol: string
    amountUsd: number
    marketLabel: string
    ratePct: number
    balanceLabel: string
    balanceUsd: number
    rateLabel?: string
    creditScopeLabel?: string
    liquidationThresholdPct?: number
    maxBorrowUsd?: number
    /** The same batch pledges a wallet LP first: the safe maximum counts its collateral (the account after it). */
    pledging?: boolean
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

  return {
    quoteId: preview.intent.id,
    allowed,
    amountLabel: formatActionAmount(amountTokens, options.symbol),
    amountUsd: options.amountUsd,
    amountUsdLabel: formatActionApproxUsd(options.amountUsd),
    // The borrow rate is a simple-interest APR (baseBorrowAprWad / resolveBorrowAprPct), so label it
    // APR — matching the dashboard debt row — not APY.
    rateLabel: options.rateLabel ?? "Borrow APR",
    rateValue: formatActionPercent(options.ratePct),
    marketLabel: "Market",
    marketValue: options.marketLabel,
    balanceLabel: options.balanceLabel,
    // "Available to borrow" is what Max fills: the safe maximum.
    balanceValue: formatActionUsd(Math.min(options.balanceUsd, maxBorrowUsd)),
    // Max is the safe maximum expressed in the same TOKEN unit the user types.
    maxAmount: price ? maxBorrowUsd / price : maxBorrowUsd,
    // The summary's key rows (A12, Josue 3 Dec 2026): the Borrow APR (the position's rate, so no "Position APY" row),
    // the debt before → after and the fees, with the health factor's bar; the borrowing power and the rest open under
    // "Show more".
    metrics: [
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
        tone: hfTone(healthAfter),
      },
      ...details([
        {
          id: "borrowing-power",
          label: "Borrowing power",
          value: formatActionUsdBeforeAfter(borrowingPowerUsd(preview, "before"), borrowingPowerUsd(preview, "after")),
          before: formatActionUsd(borrowingPowerUsd(preview, "before")),
          after: formatActionUsd(borrowingPowerUsd(preview, "after")),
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
        // No "Position equity" row: the borrowed tokens land in the wallet, so equity does not fall by the debt
        // (it read as borrowing losing money). Total debt above shows the new debt.
        {
          id: "net-collateral",
          label: "Net collateral",
          value: formatActionUsdBeforeAfter(beforeCollateral, afterCollateral),
          before: formatActionUsd(beforeCollateral),
          after: formatActionUsd(afterCollateral),
        },
      ]),
    ],
    platformFeeLabel: formatActionFeeSummary("borrow", options.amountUsd),
    risk,
    blockedReason: allowed ? null : blockedReason,
    validationErrors: preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    ...(needsRiskAcknowledgement ? { riskAcknowledgement: BORROW_RISK_ACKNOWLEDGEMENT } : {}),
    warnings: preview.warnings,
  }
}

export function mapBorrowRepayPreviewToActionUi(
  preview: TransactionPreview,
  options: {
    symbol: string
    amountUsd: number
    marketLabel: string
    /** Token price used to express the repay input and Max in asset units. */
    priceUsd?: number
    selectedDebtUsd: number
    yearlyInterestSavedUsd: number
    creditScopeLabel?: string
    exceedsDebt?: boolean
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
  const allowed = preview.allowed && !exceedsDebt
  const price = options.priceUsd && options.priceUsd > 0 ? options.priceUsd : null
  const amountTokens = price ? options.amountUsd / price : options.amountUsd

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
    maxAmount: price ? beforeDebt / price : beforeDebt,
    // "Repay amount" repeats the amount, so the debt left is the key row with the fee and the health factor's bar.
    metrics: [
      {
        id: "remaining-debt",
        label: "Remaining debt",
        value: formatActionUsdBeforeAfter(beforeDebt, afterDebt),
        before: formatActionUsd(beforeDebt),
        after: formatActionUsd(afterDebt),
      },
      {
        id: "health-factor",
        label: "Health factor after",
        value: formatActionBeforeAfter(formatActionHealthFactor(healthBefore), formatActionHealthFactor(healthAfter)),
        before: formatActionHealthFactor(healthBefore),
        after: formatActionHealthFactor(healthAfter),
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
    platformFeeLabel: formatActionFeeSummary("repay", options.amountUsd),
    risk: riskFromPreview(preview, healthAfter),
    blockedReason: allowed
      ? null
      : exceedsDebt
        ? `Amount exceeds outstanding debt. Maximum repay is ${price ? formatActionAmount(beforeDebt / price, options.symbol, 4) : formatActionUsd(beforeDebt, { exact: true })}.`
        : (humanizeBlockedReason(preview.validationErrors[0]) ?? "Action unavailable"),
    validationErrors: preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    warnings: preview.warnings,
  }
}

export function mapBorrowSupplyPreviewToActionUi(
  preview: TransactionPreview,
  options: {
    symbol: string
    amountUsd: number
    marketLabel: string
    poolLabel: string
    collateralSymbol: string
    borrowSymbol: string
    collateralFactorPct: number
    collateralRiskPct: number
    borrowableAssetsLabel: string
    borrowableAssetSymbols: string[]
    creditScopeLabel?: string
    walletBalanceUsd?: number
  },
): ActionPreviewUi {
  const borrowPowerBefore = borrowingPowerUsd(preview, "before")
  const borrowPowerAfter = borrowingPowerUsd(preview, "after")
  const healthBefore = hfToNumber(preview.before.healthFactorWad)
  const healthAfter = hfToNumber(preview.after.healthFactorWad)
  const maxPledgeUsd = options.walletBalanceUsd ?? 0
  const creditedUsd = fixedToNumber(preview.after.collateralValueUsd6 - preview.before.collateralValueUsd6, 6)
  const pledgeUsdRaw = preview.allowed && creditedUsd > 0 ? creditedUsd : options.amountUsd
  // Shown cut to whole cents, as the Pledge field fills it (`pledgeFillAmount`): a $9,999.996 LP filled 9,999.99 while
  // the button rounded it to $10,000.00. Cut from whole USD6 units so a float product cannot lose a cent.
  const pledgeUsd = Math.floor(Math.round(pledgeUsdRaw * 1_000_000) / 10_000) / 100
  const exceedsBalance = maxPledgeUsd > 0 && options.amountUsd > maxPledgeUsd
  const blockedReason = preview.allowed
    ? exceedsBalance
      ? `Maximum pledge is ${formatActionUsd(maxPledgeUsd, { exact: true })}, limited by wallet LP balance.`
      : null
    : exceedsBalance
      ? `Maximum pledge is ${formatActionUsd(maxPledgeUsd, { exact: true })}, limited by wallet LP balance.`
      : (humanizeBlockedReason(preview.validationErrors[0]) ?? "Action unavailable")

  return {
    quoteId: preview.intent.id,
    allowed: preview.allowed && !exceedsBalance,
    amountLabel: formatActionUsd(pledgeUsd, { exact: true }),
    // The whole NFT is pledged, so the review shows its value in USD, not the typed figure under an "LP" pill: a
    // typed 1,000 read "1,000 LP" while a $43,749 position was pledged (AN-12, F-059).
    amountValue: formatActionInputAmount(pledgeUsd, 2),
    // No "USD" pill: the chip keeps the LP pair's icon and name, the dollar figure sits under the amount (#32).
    assetLabel: options.poolLabel,
    assetSymbol: options.collateralSymbol,
    borrowSymbol: options.borrowSymbol,
    amountUsd: pledgeUsdRaw,
    amountUsdLabel: formatActionApproxUsd(pledgeUsd),
    rateLabel: "Collateral factor",
    rateValue: formatActionPercent(options.collateralFactorPct),
    marketLabel: "Market",
    marketValue: options.marketLabel,
    balanceLabel: maxPledgeUsd > 0 ? "Wallet balance" : "Borrow power",
    balanceValue: maxPledgeUsd > 0 ? formatActionUsd(maxPledgeUsd) : formatActionUsd(borrowPowerAfter),
    maxAmount: maxPledgeUsd > 0 ? maxPledgeUsd : null,
    // The collateral factor is the rate row already: no metric row repeats it. The summary shows it, the borrowing
    // power before → after and the fees with the health factor's bar; the assets it unlocks and the rest open under
    // "Show more".
    metrics: [
      {
        id: "borrow-power",
        label: "Borrowing power",
        value: formatActionUsdBeforeAfter(borrowPowerBefore, borrowPowerAfter),
        before: formatActionUsd(borrowPowerBefore),
        after: formatActionUsd(borrowPowerAfter),
      },
      {
        id: "hf",
        label: "Health factor",
        value: formatActionBeforeAfter(formatActionHealthFactor(healthBefore), formatActionHealthFactor(healthAfter)),
        before: formatActionHealthFactor(healthBefore),
        after: formatActionHealthFactor(healthAfter),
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
      ...details([
        {
          id: "collateral-risk",
          label: "Collateral risk",
          value: formatActionPercent(options.collateralRiskPct),
          tone: options.collateralRiskPct > 15 ? "warning" : "default",
        },
      ]),
    ],
    // The fee is taken on the LP's dollar value (what the router charges), not on the typed amount.
    platformFeeLabel: formatActionFeeSummary("pledge", pledgeUsdRaw),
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
    percent: number
    safePercent: number
    removeUsd: number
    marketLabel: string
    positionApyPct: number
    creditScopeLabel?: string
    /** The LP's pair name and first token, so the button, pending view and receipt show the pair icon and the amount. */
    poolLabel?: string
    collateralSymbol?: string
  },
): ActionPreviewUi {
  const beforeCollateral = fixedToNumber(preview.before.collateralValueUsd6, 6)
  const afterCollateral = fixedToNumber(preview.after.collateralValueUsd6, 6)
  // Blocked simulations keep `after` equal to `before`, so the state delta would render an
  // unsafe request as $0.00. Blocked previews use the requested amount instead.
  const simulatedRemoveUsd = Math.max(0, beforeCollateral - afterCollateral)
  const removeUsd = preview.allowed ? simulatedRemoveUsd : Math.max(0, options.removeUsd)
  const annualBefore = (beforeCollateral * options.positionApyPct) / 100
  const annualAfter = (afterCollateral * options.positionApyPct) / 100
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
    rateLabel: "Position APY",
    rateValue: formatActionPercent(options.positionApyPct),
    marketLabel: "Market",
    marketValue: options.marketLabel,
    balanceLabel: "Removing",
    balanceValue: formatActionUsd(removeUsd, { exact: true }),
    maxAmount: options.safePercent,
    // The summary's key rows: the Position APY, the collateral the percentage leaves (the amount in dollars) and the
    // fee, with the health factor's bar; the borrowing power and the rest open under "Show more".
    metrics: [
      {
        id: "net-collateral",
        label: "Net collateral",
        value: formatActionUsdBeforeAfter(beforeCollateral, afterCollateral),
        before: formatActionUsd(beforeCollateral),
        after: formatActionUsd(afterCollateral),
      },
      ...details([
        {
          id: "borrowing-power",
          label: "Borrowing power",
          value: formatActionUsdBeforeAfter(borrowingPowerUsd(preview, "before"), borrowingPowerUsd(preview, "after")),
          before: formatActionUsd(borrowingPowerUsd(preview, "before")),
          after: formatActionUsd(borrowingPowerUsd(preview, "after")),
        },
      ]),
      {
        id: "hf",
        label: "Health factor",
        value: formatActionBeforeAfter(formatActionHealthFactor(healthBefore), formatActionHealthFactor(healthAfter)),
        before: formatActionHealthFactor(healthBefore),
        after: formatActionHealthFactor(healthAfter),
        tone: hfTone(healthAfter),
      },
      ...creditScopeMetric(options.creditScopeLabel),
      ...details([
        {
          id: "annual-earnings",
          label: "Annual earnings",
          value: formatActionUsdBeforeAfter(annualBefore, annualAfter),
          before: formatActionUsd(annualBefore),
          after: formatActionUsd(annualAfter),
        },
        {
          id: "net-balance",
          label: "Position equity",
          value: formatActionUsdBeforeAfter(netBalanceUsd(preview, "before"), netBalanceUsd(preview, "after")),
          before: formatActionUsd(netBalanceUsd(preview, "before")),
          after: formatActionUsd(netBalanceUsd(preview, "after")),
        },
      ]),
    ],
    platformFeeLabel: formatActionFeeSummary("withdrawCollateral", removeUsd),
    risk: riskFromPreview(preview, hfToNumber(preview.after.healthFactorWad)),
    blockedReason: preview.allowed
      ? null
      : (humanizeBlockedReason(preview.validationErrors[0]) ?? "Action unavailable"),
    validationErrors: preview.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    warnings: preview.warnings,
  }
}

/**
 * One receipt wording for every action: "<token amount> processed.", with the USD value on its own receipt row.
 * Amounts that are not in a token (a pledge in dollars, a removal in percent) keep the caller's line.
 */
function processedDescription(description: string, amountLabel: string | undefined) {
  if (!amountLabel || !description.endsWith(" processed.")) return description
  const unit = amountLabel.trim().split(" ").at(-1) ?? ""
  return /^[A-Za-z][A-Za-z0-9.-]*$/.test(unit) ? `${amountLabel.trim()} processed.` : description
}

export function mapBorrowSuccessToActionUi(options: {
  title: string
  description: string
  receiptHash: string | null
  receiptChainId?: number
  metrics: ActionPreviewUi["metrics"]
  href: string
  primaryCtaLabel?: string
  preview?: Pick<
    ActionPreviewUi,
    "quoteId" | "amountLabel" | "amountUsd" | "rateLabel" | "rateValue" | "ratePreview" | "marketValue"
  > | null
  verb?: string
  /** Q-409 action of the receipt's fee row; none (no fee) for claim. */
  feeAction?: string | null
  feeIncluded?: boolean
}): ActionSuccessUi {
  return {
    quoteId: options.preview?.quoteId,
    title: options.title,
    description: processedDescription(options.description, options.preview?.amountLabel),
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
          ...(options.preview.ratePreview ? { ratePreview: true } : {}), // Preview (M34)
          marketValue: options.preview.marketValue,
          platformFeeUsd:
            options.feeIncluded === false ? 0 : frontendFeeUsd(options.feeAction ?? "", options.preview.amountUsd ?? 0),
        }
      : undefined,
  }
}

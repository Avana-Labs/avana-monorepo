import type { LoopPositionCashflow } from "@/app/lib/loop-system/types"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"
import { loopBlockedCta, translateLoopMessage } from "@/app/lib/loop-system/messages"
import type { ActionMetricRow, ActionMetricTone, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import {
  formatActionAmount,
  formatActionApproxUsd,
  formatActionBeforeAfter,
  formatActionHealthFactor,
  formatActionNetworkFee,
  formatActionRatioPercent,
  formatActionUsd,
} from "@/app/lib/action-system/formatters"
import { HEALTH_BANDS } from "@/app/lib/health/health-factor-bands"

type Translate = (key: string) => string

// Near the 1.0 liquidation floor there is almost no safety buffer, so this reads as danger (a firm "Risk of
// liquidation"), not a soft caution. Single-sourced from the shared danger band (hf < 1.2) so the red HF bar and
// this banner fire together rather than at different thresholds.
const NEAR_LIQUIDATION_HF = HEALTH_BANDS.find((band) => band.id === "danger")?.max ?? 1.2

function hfTone(value: number) {
  if (!Number.isFinite(value)) return "positive" as const
  if (value < NEAR_LIQUIDATION_HF) return "danger" as const
  if (value < 1.5) return "warning" as const
  return "positive" as const
}

function hfNumber(value: number | "infinity") {
  return value === "infinity" ? Number.POSITIVE_INFINITY : value
}

function metricBeforeAfter(id: string, label: string, before: string, after: string, tone?: ActionMetricTone) {
  return { id, label, value: formatActionBeforeAfter(before, after), before, after, tone }
}

function metricValue(id: string, label: string, value: string, tone?: ActionMetricTone): ActionMetricRow {
  return { id, label, value, tone }
}

const leverageLabel = (value: number) => (Number.isFinite(value) ? `${value.toFixed(2)}x` : "—")
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text)

/** Above this price difference the review asks the LP to acknowledge it (%). */
export const LOOP_LARGE_PRICE_DIFFERENCE_PCT = 1

/** The swap rows: what is sold and bought, the rate and how far it is from the pool's mid price. */
function tradeMetrics(preview: LoopTransactionPreview, t: Translate): ActionMetricRow[] {
  // A routed debt (GHO) buys both pool tokens: one row per leg with its minimum, then the routes' cost.
  if (preview.routeLegs?.length) {
    return [
      metricValue(
        "selling",
        t("Selling"),
        formatActionAmount(
          preview.routeLegs.reduce((sum, leg) => sum + leg.sold, 0),
          preview.routeLegs[0]!.soldSymbol,
          6,
        ),
      ),
      ...preview.routeLegs.map((leg, index) =>
        metricValue(
          `buying-${index}`,
          t("Buying"),
          `${formatActionAmount(leg.bought, leg.boughtSymbol, 6)} (${fill(t("min {amount}"), {
            amount: formatActionAmount(leg.minBought, leg.boughtSymbol, 6),
          })})`,
        ),
      ),
      metricValue("route-cost", t("Route swap cost"), formatActionUsd(preview.routeCostUsd ?? 0, { exact: true })),
    ]
  }
  const trade = preview.trade
  if (!trade) return []
  const large = trade.priceDifferencePct > LOOP_LARGE_PRICE_DIFFERENCE_PCT
  return [
    metricValue("selling", t("Selling"), formatActionAmount(trade.sold, trade.soldSymbol, 6)),
    metricValue("buying", t("Buying"), formatActionAmount(trade.bought, trade.boughtSymbol, 6)),
    metricValue(
      "rate",
      t("Rate"),
      `1 ${trade.soldSymbol} = ${trade.rate.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${trade.boughtSymbol}`,
    ),
    metricValue(
      "price-difference",
      t("Price difference"),
      `${trade.priceDifferencePct.toFixed(2)}%`,
      large ? "warning" : "default",
    ),
  ]
}

/** Current → after: position APY, net equity, annual projected earnings and borrowing power. */
function positionMetrics(preview: LoopTransactionPreview, t: Translate): ActionMetricRow[] {
  const equity = (side: LoopTransactionPreview["before"]) => Math.max(0, side.collateralValueUsd - side.debtValueUsd)
  const power = (side: LoopTransactionPreview["before"]) =>
    Math.max(0, side.collateralValueUsd * preview.collateralFactor - side.debtValueUsd)
  return [
    metricBeforeAfter(
      "position-apy",
      t("Position APY"),
      formatActionRatioPercent(preview.before.netApy),
      formatActionRatioPercent(preview.after.netApy),
    ),
    metricBeforeAfter(
      "net-equity",
      t("Net equity"),
      formatActionUsd(equity(preview.before)),
      formatActionUsd(equity(preview.after)),
    ),
    metricBeforeAfter(
      "annual-earnings",
      t("Annual projected earnings"),
      formatActionUsd(equity(preview.before) * preview.before.netApy),
      formatActionUsd(equity(preview.after) * preview.after.netApy),
    ),
    metricBeforeAfter(
      "borrowing-power",
      t("Borrowing power"),
      formatActionUsd(power(preview.before)),
      formatActionUsd(power(preview.after)),
    ),
  ]
}

/** The "Avana Platform Fee" row: the Q-409 front-end fee the batch sends with the action. */
function platformFeeLabel(preview: LoopTransactionPreview) {
  return formatActionNetworkFee(preview.platformFee.usd)
}

/** The quote's messages through `t()`; the review and the banners show these. */
function translatedMessages(preview: LoopTransactionPreview, t: Translate) {
  return {
    validationErrors: preview.validationErrors.map((message) => translateLoopMessage(t, message)),
    warnings: preview.warnings.map((message) => translateLoopMessage(t, message)),
  }
}

/**
 * The position's cash flow so far, each line apart: swap fees earned, donations received (only verified ones, and
 * never inside the APY), borrow interest (separate from the debt principal). Empty without indexed history.
 */
export function loopCashflowMetrics(
  cashflow: LoopPositionCashflow | null | undefined,
  t: Translate,
): ActionMetricRow[] {
  if (!cashflow) return []
  const rows: ActionMetricRow[] = [
    metricValue(
      "swap-fees-earned",
      t("Swap fees earned"),
      formatActionUsd(cashflow.swapFeesUsd, { exact: true }),
      "positive",
    ),
  ]
  if (cashflow.donationsUsd > 0) {
    rows.push(
      metricValue(
        "donations-received",
        t("Donations received"),
        formatActionUsd(cashflow.donationsUsd, { exact: true }),
        "positive",
      ),
    )
  }
  rows.push(
    metricValue("borrow-interest", t("Borrow interest"), formatActionUsd(cashflow.borrowInterestUsd, { exact: true })),
    metricValue("debt-principal", t("Debt principal"), formatActionUsd(cashflow.debtPrincipalUsd, { exact: true })),
  )
  return rows
}

function riskOf(
  preview: LoopTransactionPreview,
  healthAfter: number,
  messages: { validationErrors: string[]; warnings: string[] },
  t: Translate,
): ActionPreviewUi["risk"] {
  const liquidationIndex = preview.validationErrors.findIndex((entry) => entry.toLowerCase().includes("health factor"))
  if (preview.riskLabel === "danger" || (Number.isFinite(healthAfter) && healthAfter < NEAR_LIQUIDATION_HF)) {
    return {
      level: "danger",
      title: t("Risk of liquidation"),
      message:
        (liquidationIndex >= 0 ? messages.validationErrors[liquidationIndex] : undefined) ??
        t(
          "This leverage leaves almost no safety buffer — the health factor is close to 1.0, where the position is liquidated.",
        ),
    }
  }
  if (messages.warnings.length > 0) {
    return { level: "warning", title: t("Review leverage carefully"), message: messages.warnings[0]! }
  }
  return null
}

/**
 * Loop previews. Every label goes through `t()`. The fee row is the front-end fee (Q-409) the batch sends: `loop` on
 * the total borrowed, `deleverage` and `close` on the debt repaid.
 */
export function mapLoopPreviewToActionUi(
  preview: LoopTransactionPreview,
  options: {
    /** Pool pair of the pledged NFT ("USDC / USDT"). */
    collateralSymbol: string
    borrowSymbol: string
    marketLabel: string
    leverage: number
    cashflow?: LoopPositionCashflow | null
    t: Translate
  },
): ActionPreviewUi {
  const { t } = options
  const messages = translatedMessages(preview, t)
  const healthAfter = hfNumber(preview.after.healthFactor)
  const maxBorrowUsd = preview.after.collateralValueUsd * preview.collateralFactor
  const borrowCapacityUsd = Math.max(0, maxBorrowUsd - preview.after.debtValueUsd)
  const borrowCapacityRatio = maxBorrowUsd > 0 ? borrowCapacityUsd / maxBorrowUsd : 1
  const borrowCapacityTone = borrowCapacityRatio < 0.1 ? "danger" : borrowCapacityRatio < 0.25 ? "warning" : "positive"
  const stepCount = Math.max(0, preview.stepCount)
  const metrics: ActionMetricRow[] = [
    metricValue("collateral-value", t("Collateral value"), formatActionUsd(preview.before.collateralValueUsd)),
    metricValue("target-leverage", t("Target leverage"), leverageLabel(options.leverage)),
    metricValue("liquidity-added", t("Liquidity added"), formatActionUsd(preview.amounts.liquidityValueChangeUsd)),
    metricValue(
      "borrowed-amount",
      fill(t("{symbol} borrowed"), { symbol: options.borrowSymbol }),
      formatActionUsd(preview.amounts.borrowedUsd),
    ),
    metricBeforeAfter(
      "position-exposure",
      t("Position exposure"),
      formatActionUsd(preview.before.collateralValueUsd),
      formatActionUsd(preview.after.collateralValueUsd),
    ),
    metricBeforeAfter(
      "position-debt",
      t("Position debt"),
      formatActionUsd(preview.before.debtValueUsd),
      formatActionUsd(preview.after.debtValueUsd),
    ),
    metricBeforeAfter(
      "position-leverage",
      t("Position leverage"),
      leverageLabel(preview.before.leverage),
      leverageLabel(preview.after.leverage),
    ),
    metricValue(
      "borrow-capacity",
      t("Borrow capacity remaining"),
      formatActionUsd(borrowCapacityUsd),
      borrowCapacityTone,
    ),
    metricValue("ltv", t("Projected LTV"), formatActionRatioPercent(preview.after.ltv)),
    metricValue("hf", t("Projected health factor"), formatActionHealthFactor(healthAfter), hfTone(healthAfter)),
    ...tradeMetrics(preview, t),
    ...positionMetrics(preview, t),
    metricValue("swap-fee-apr", t("Swap fee APR"), formatActionRatioPercent(preview.rates.swapFeeApr)),
    metricValue("borrow-apr", t("Borrow APR"), formatActionRatioPercent(preview.rates.borrowApr)),
    metricValue("net-apy", t("Projected net APY"), formatActionRatioPercent(preview.after.netApy)),
    metricValue(
      "execution-cost",
      t("Execution cost (one-time)"),
      formatActionUsd(preview.executionCostUsd, { exact: true }),
      preview.executionCostUsd > 0 ? "warning" : "default",
    ),
    ...loopCashflowMetrics(options.cashflow, t),
  ]

  return {
    quoteId: preview.intent.id,
    executionSteps: Array.from({ length: stepCount }, (_, index) => [
      {
        id: `borrow-${index + 1}`,
        label: fill(t("Loop {step}: Borrow {symbol}"), { step: index + 1, symbol: options.borrowSymbol }),
      },
      {
        id: `swap-${index + 1}`,
        label: fill(t("Loop {step}: Swap to {symbol}"), { step: index + 1, symbol: preview.otherSymbol }),
      },
      { id: `add-${index + 1}`, label: fill(t("Loop {step}: Add liquidity to the NFT"), { step: index + 1 }) },
    ]).flat(),
    allowed: preview.allowed,
    amountTitle: t("Collateral"),
    amountLabel: formatActionUsd(preview.before.collateralValueUsd, { exact: true }),
    amountValue: String(preview.before.collateralValueUsd),
    assetLabel: options.collateralSymbol,
    assetSymbol: options.collateralSymbol,
    borrowSymbol: options.borrowSymbol,
    amountUsd: preview.before.collateralValueUsd,
    amountUsdLabel: formatActionApproxUsd(preview.before.collateralValueUsd),
    rateLabel: "",
    rateValue: "",
    marketLabel: t("Market"),
    // Omit the Market row: the pair is already in the page chrome.
    marketValue: "",
    balanceLabel: t("Selected leverage"),
    balanceValue: leverageLabel(options.leverage),
    maxAmount: options.leverage,
    metrics,
    platformFeeLabel: platformFeeLabel(preview),
    risk: riskOf(preview, healthAfter, messages, t),
    blockedReason: preview.allowed ? null : (messages.validationErrors[0] ?? t("Action unavailable")),
    blockedCta: preview.allowed ? null : loopBlockedCta(t, preview.validationErrors[0]),
    validationErrors: messages.validationErrors,
    warnings: messages.warnings,
  }
}

export function mapLoopDeleveragePreviewToActionUi(
  preview: LoopTransactionPreview,
  options: {
    marketLabel: string
    targetLeverage: number
    collateralSymbol: string
    borrowSymbol?: string
    cashflow?: LoopPositionCashflow | null
    t: Translate
  },
): ActionPreviewUi {
  const { t } = options
  const messages = translatedMessages(preview, t)
  const healthAfter = hfNumber(preview.after.healthFactor)

  return {
    quoteId: preview.intent.id,
    executionSteps: [
      { id: "unwind", label: t("Remove liquidity from the NFT") },
      { id: "swap", label: fill(t("Swap {symbol} for the debt asset"), { symbol: preview.otherSymbol }) },
      { id: "repay", label: t("Repay debt") },
    ],
    allowed: preview.allowed,
    amountLabel: `${options.targetLeverage.toFixed(2)}x ${options.collateralSymbol}`,
    amountValue: `${options.targetLeverage.toFixed(2)}x`,
    assetLabel: options.collateralSymbol,
    assetSymbol: options.collateralSymbol,
    amountUsd: preview.after.collateralValueUsd,
    amountUsdLabel: formatActionApproxUsd(preview.after.collateralValueUsd),
    rateLabel: "",
    rateValue: "",
    marketLabel: t("Market"),
    marketValue: "",
    balanceLabel: t("Target leverage"),
    balanceValue: `${options.targetLeverage.toFixed(2)}x`,
    maxAmount: preview.before.leverage,
    metrics: [
      metricBeforeAfter(
        "exposure",
        t("Exposure"),
        formatActionUsd(preview.before.collateralValueUsd),
        formatActionUsd(preview.after.collateralValueUsd),
      ),
      metricBeforeAfter(
        "debt",
        t("Estimated debt"),
        formatActionUsd(preview.before.debtValueUsd),
        formatActionUsd(preview.after.debtValueUsd),
      ),
      metricBeforeAfter(
        "ltv",
        t("LTV"),
        formatActionRatioPercent(preview.before.ltv),
        formatActionRatioPercent(preview.after.ltv),
      ),
      metricBeforeAfter(
        "hf",
        t("Health factor"),
        formatActionHealthFactor(hfNumber(preview.before.healthFactor)),
        formatActionHealthFactor(healthAfter),
        hfTone(healthAfter),
      ),
      ...tradeMetrics(preview, t),
      metricBeforeAfter(
        "net-apy",
        t("Net APY"),
        formatActionRatioPercent(preview.before.netApy),
        formatActionRatioPercent(preview.after.netApy),
      ),
      metricBeforeAfter(
        "leverage",
        t("Leverage"),
        leverageLabel(preview.before.leverage),
        leverageLabel(preview.after.leverage),
      ),
      metricValue(
        "execution-cost",
        t("Execution cost (one-time)"),
        formatActionUsd(preview.executionCostUsd, { exact: true }),
        preview.executionCostUsd > 0 ? "warning" : "default",
      ),
      ...loopCashflowMetrics(options.cashflow, t),
    ],
    platformFeeLabel: platformFeeLabel(preview),
    risk:
      preview.riskLabel === "danger"
        ? {
            level: "danger",
            title: t("This deleverage still leaves risk"),
            message: messages.validationErrors[0] ?? t("Health factor remains too low."),
          }
        : null,
    blockedReason: preview.allowed ? null : (messages.validationErrors[0] ?? t("Action unavailable")),
    blockedCta: preview.allowed ? null : loopBlockedCta(t, preview.validationErrors[0]),
    validationErrors: messages.validationErrors,
    warnings: messages.warnings,
  }
}

export function mapLoopClosePreviewToActionUi(
  preview: LoopTransactionPreview,
  options: {
    marketLabel: string
    collateralSymbol: string
    cashflow?: LoopPositionCashflow | null
    t: Translate
  },
): ActionPreviewUi {
  const { t } = options
  const minimumReceivedUsd = Math.max(0, preview.amounts.returnedUsd)
  const base = mapLoopDeleveragePreviewToActionUi(preview, {
    marketLabel: options.marketLabel,
    targetLeverage: 1,
    collateralSymbol: options.collateralSymbol,
    t,
  })
  return {
    ...base,
    executionSteps: [
      { id: "unwind", label: t("Remove the liquidity that repays the debt") },
      { id: "swap", label: fill(t("Swap {symbol} for the debt asset"), { symbol: preview.otherSymbol }) },
      { id: "repay", label: t("Repay all debt") },
      { id: "return", label: t("Return the NFT and the rest to your wallet") },
    ],
    amountLabel: fill(t("Full close {symbol}"), { symbol: options.collateralSymbol }),
    amountValue: t("Full close"),
    amountUsd: minimumReceivedUsd,
    amountUsdLabel: formatActionUsd(minimumReceivedUsd, { exact: true }),
    rateLabel: t("Final withdrawal"),
    rateValue: formatActionUsd(minimumReceivedUsd, { exact: true }),
    balanceLabel: t("Remaining dust"),
    balanceValue: formatActionUsd(0, { exact: true }),
    metrics: [
      metricValue("debt-repaid", t("Debt repaid"), formatActionUsd(preview.amounts.repaidUsd, { exact: true })),
      metricValue(
        "collateral-sold",
        t("Collateral unwound"),
        formatActionUsd(Math.abs(preview.amounts.liquidityValueChangeUsd), { exact: true }),
      ),
      metricValue(
        "swap-loss",
        t("Estimated swap loss"),
        formatActionUsd(preview.executionCostUsd, { exact: true }),
        preview.executionCostUsd > 0 ? "warning" : "default",
      ),
      metricValue(
        "minimum-received",
        t("Minimum received"),
        formatActionUsd(minimumReceivedUsd, { exact: true }),
        "positive",
      ),
      metricValue("remaining-dust", t("Remaining dust"), formatActionUsd(0, { exact: true })),
      ...loopCashflowMetrics(options.cashflow, t),
    ],
    platformFeeLabel: platformFeeLabel(preview),
    risk: null,
  }
}

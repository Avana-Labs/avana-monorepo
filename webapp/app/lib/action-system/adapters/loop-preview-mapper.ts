import { borrowLimits } from "@/app/lib/borrow-system/borrow-limits"
import type { LoopPositionCashflow } from "@/app/lib/loop-system/types"
import type { LoopTransactionPreview } from "@/app/lib/loop-system/contracts"
import { loopBlockedCta, translateLoopMessage } from "@/app/lib/loop-system/messages"
import type { ActionMetricRow, ActionMetricTone, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import {
  formatActionAmount,
  formatActionApproxUsd,
  formatActionBeforeAfter,
  formatActionHealthFactor,
  formatActionHeldUsd,
  formatActionRatioPercent,
  formatActionUsd,
} from "@/app/lib/action-system/formatters"
import { feeUsdLabel, walletFlowUi } from "@/app/lib/action-system/wallet-flow"
import { A_CENT, DUST_AMOUNT } from "@/app/lib/action-system/adapters/lend-preview-mapper"
import { feeTokenInOrder, LP_VALUE_FEE_ASSETS } from "@/app/lib/fees/front-end-fee"
import type { LpFeeHoldings } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { healthFactorBand, healthFactorRisk } from "@/app/lib/health/health-factor-bands"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { formatTokenAmount, fixedDigits, formatMultiple } from "@/app/lib/format"

type Translate = (key: string) => string

// The health bands' own tone, as on Borrow.
function hfTone(value: number): ActionMetricTone {
  if (!Number.isFinite(value)) return "positive"
  return healthFactorBand(value).tone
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

function detail(row: ActionMetricRow): ActionMetricRow {
  return { ...row, priority: "detail" }
}

export function loopRiskPremiumLabel(borrowApy: number, riskPremiumBps: number | undefined): string | null {
  if (!(riskPremiumBps != null && riskPremiumBps > 0) || !(borrowApy > 0)) return null
  // Each rate rounded to the cent shown, so the base rate and the "+X%" add up to the rate the loop pays.
  return riskPremiumLabel(toCentsPct(borrowApy) - toCentsPct(loopBaseBorrowApy(borrowApy, riskPremiumBps)))
}

export function loopBaseBorrowApy(borrowApy: number, riskPremiumBps: number | undefined): number {
  if (!(riskPremiumBps != null && riskPremiumBps > 0) || !(borrowApy > 0)) return borrowApy
  return Math.expm1(Math.log1p(borrowApy) / (1 + riskPremiumBps / 10_000))
}

const toCentsPct = (fraction: number) => Math.round(fraction * 10_000) / 100


const exactUsd = (value: number) => formatActionUsd(value, { exact: true })

function executionCostUsd(preview: LoopTransactionPreview) {
  return preview.executionCostUsd + (preview.routeCostUsd ?? 0)
}

export function loopSwapCostRows(
  preview: LoopTransactionPreview,
  t: Translate,
  label = t("Execution cost (one-time)"),
): ActionMetricRow[] {
  const usd = executionCostUsd(preview)
  return usd > 0 ? [metricValue("execution-cost", label, feeUsdLabel(usd))] : []
}

function loopFlow(preview: LoopTransactionPreview, pairLabel: string) {
  // Sandbox loops take and return the collateral token itself: "You send USDC / GHO LP ($1,000.00)" named an LP that never moved while USDC left the wallet.
  if (preview.tokenCollateral) {
    return {
      ...walletFlowUi({
        sends: preview.sends,
        receives: preview.receives,
        ...(preview.fees ? { fees: preview.fees } : { feesUsd: preview.platformFee.usd }),
      }),
      ...(preview.gasUnits ? { gasUnits: preview.gasUnits } : {}),
    }
  }
  return {
    ...walletFlowUi({
      receives: preview.receives,
      ...(preview.pledges ? { lpSent: pairLabel, lpSentUsd: preview.pledgedUsd ?? null } : {}),
      ...(preview.intent.actionType === "close"
        ? {
            lpReceived: pairLabel,
            lpReceivedUsd: Math.max(
              0,
              preview.amounts.returnedUsd - (preview.receives ?? []).reduce((sum, figure) => sum + figure.usd, 0),
            ),
          }
        : {}),
      ...(preview.fees ? { fees: preview.fees } : { feesUsd: preview.platformFee.usd }),
    }),
    ...(preview.gasUnits ? { gasUnits: preview.gasUnits } : {}),
  }
}

export function withChargedFeeToken(
  preview: LoopTransactionPreview,
  holdings: NonNullable<LpFeeHoldings>["rows"] | null | undefined,
): LoopTransactionPreview {
  const fee = preview.fees?.[0]
  if (!preview.tokenCollateral || !holdings || !fee) return preview
  const symbol = fee.symbol.toUpperCase()
  const sum = (figures: LoopTransactionPreview["sends"]) =>
    (figures ?? []).reduce((total, figure) => total + (figure.symbol.toUpperCase() === symbol ? figure.amount : 0), 0)
  const held =
    holdings.reduce(
      (total, row) =>
        total + ((row.assetId ?? "").toUpperCase() === symbol || (row.symbol ?? "").toUpperCase() === symbol ? row.amount : 0),
      0,
    ) -
    sum(preview.sends) +
    sum(preview.receives)
  if (held + 1e-12 >= fee.amount) return preview
  // The collateral token is spent: weighed again before the action's own transfers, a Max loop read "You sent 26,560.62 USDC" from a wallet that held 26,410.93, while the fee left in USDT.
  const others = holdings.filter(
    (row) => (row.assetId ?? "").toUpperCase() !== symbol && (row.symbol ?? "").toUpperCase() !== symbol,
  )
  const token = feeTokenInOrder(others, fee.usd, LP_VALUE_FEE_ASSETS.map((asset) => asset.toUpperCase()))
  return { ...preview, fees: token ? [token] : undefined }
}

const leverageLabel = (value: number) => formatMultiple(value)
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text)

export const LOOP_LARGE_PRICE_DIFFERENCE_PCT = 1

function tradeMetrics(preview: LoopTransactionPreview, t: Translate): ActionMetricRow[] {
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
    ].map(detail)
  }
  const trade = preview.trade
  if (!trade) return []
  const large = trade.priceDifferencePct > LOOP_LARGE_PRICE_DIFFERENCE_PCT
  return [
    metricValue("selling", t("Selling"), formatActionAmount(trade.sold, trade.soldSymbol, 6)),
    metricValue("buying", t("Buying"), formatActionAmount(trade.bought, trade.boughtSymbol, 6)),
    metricValue(
      "rate",
      t("Exchange rate"),
      `1 ${trade.soldSymbol} = ${formatTokenAmount(trade.rate, trade.boughtSymbol)}`,
    ),
    metricValue(
      "price-difference",
      t("Price difference"),
      `${fixedDigits(trade.priceDifferencePct, 2)}%`,
      large ? "warning" : "default",
    ),
  ].map(detail)
}

function translatedMessages(preview: LoopTransactionPreview, t: Translate) {
  return {
    validationErrors: preview.validationErrors.map((message) => translateLoopMessage(t, message)),
    warnings: preview.warnings.map((message) => translateLoopMessage(t, message)),
  }
}

/** The position's cash flow so far, each line apart: swap fees earned, donations received (only verified ones, and never inside the APY), borrow interest (separate from the debt principal). */
export function loopCashflowMetrics(
  cashflow: LoopPositionCashflow | null | undefined,
  t: Translate,
): ActionMetricRow[] {
  if (!cashflow) return []
  const rows: ActionMetricRow[] = []
  if (cashflow.swapFeesUsd > 0) {
    rows.push(metricValue("swap-fees-earned", t("Swap fees earned"), exactUsd(cashflow.swapFeesUsd), "positive"))
  }
  if (cashflow.donationsUsd > 0) {
    rows.push(metricValue("donations-received", t("Donations received"), exactUsd(cashflow.donationsUsd), "positive"))
  }
  if (cashflow.borrowInterestUsd > 0) {
    rows.push(metricValue("borrow-interest", t("Borrow interest"), exactUsd(cashflow.borrowInterestUsd)))
  }
  if (cashflow.debtPrincipalUsd > 0) {
    rows.push(metricValue("debt-principal", t("Debt principal"), exactUsd(cashflow.debtPrincipalUsd)))
  }
  return rows.map(detail)
}

function riskOf(
  preview: LoopTransactionPreview,
  healthAfter: number,
  messages: { validationErrors: string[]; warnings: string[] },
  t: Translate,
): ActionPreviewUi["risk"] {
  const liquidationIndex = preview.validationErrors.findIndex((entry) => entry.toLowerCase().includes("health factor"))
  const level = healthFactorRisk(healthAfter)
  // Near the 1.0 liquidation floor there is almost no safety buffer, so this reads as danger (a firm "Risk of liquidation"), not a soft caution.
  if (preview.riskLabel === "danger" || level === "danger") {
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
  // Under 1.50 a loop that lowers the health factor reads "Risky", as every action; unwinding toward safety does not.
  if (level === "warning" && healthAfter < hfNumber(preview.before.healthFactor)) {
    return { level: "warning", title: t("Health factor is low"), message: t("Review leverage carefully") }
  }
  if (loopLowersNetApy(preview)) {
    return {
      level: "warning",
      about: "rate",
      title: t("Leverage lowers your Net APY"),
      message: t("Borrow cost exceeds yield — leverage is reducing your return, not increasing it."),
    }
  }
  return null
}

export function loopLowersNetApy(preview: LoopTransactionPreview) {
  if (!(preview.after.debtValueUsd > 0)) return false
  const unlevered = preview.rates.swapFeeApr
  return Number.isFinite(preview.after.netApy) && Number.isFinite(unlevered) && preview.after.netApy < unlevered - 1e-9
}

const equityUsd = (side: LoopTransactionPreview["before"]) => Math.max(0, side.collateralValueUsd - side.debtValueUsd)

/** The safe maximum left to borrow, the same "Borrowing power" as the Borrow form and Remove (`borrowLimits`). */
function powerUsd(preview: LoopTransactionPreview, at: "before" | "after"): number {
  const side = preview[at]
  const health = hfNumber(side.healthFactor)
  // No debt has no finite health factor: its liquidation value is the collateral × the collateral factor, as the Borrow form reads it, so both sides keep the 1.10 margin.
  const liquidationUsd =
    health != null && Number.isFinite(health) && side.debtValueUsd > 0
      ? health * side.debtValueUsd
      : side.collateralValueUsd * preview.collateralFactor
  return borrowLimits({
    liquidationValueUsd: liquidationUsd,
    debtUsd: side.debtValueUsd,
    borrowPowerUsd: side.collateralValueUsd * preview.collateralFactor - side.debtValueUsd,
    liquidityUsd: null,
    collateralUsd: side.collateralValueUsd,
  }).safeUsd
}

export function mapLoopPreviewToActionUi(
  preview: LoopTransactionPreview,
  options: {
    collateralSymbol: string
    borrowSymbol: string
    marketLabel: string
    leverage: number
    cashflow?: LoopPositionCashflow | null
    /** The market's collateral risk (bps) inside the borrow APY (`LoopMarket.debt.riskPremiumBps`). */
    riskPremiumBps?: number
    t: Translate
  },
): ActionPreviewUi {
  const { t } = options
  const messages = translatedMessages(preview, t)
  const healthAfter = hfNumber(preview.after.healthFactor)
  const premiumLabel = loopRiskPremiumLabel(preview.rates.borrowApy, options.riskPremiumBps)
  const maxBorrowUsd = preview.after.collateralValueUsd * preview.collateralFactor
  const borrowCapacityUsd = Math.max(0, maxBorrowUsd - preview.after.debtValueUsd)
  const borrowCapacityRatio = maxBorrowUsd > 0 ? borrowCapacityUsd / maxBorrowUsd : 1
  const borrowCapacityTone = borrowCapacityRatio < 0.1 ? "danger" : borrowCapacityRatio < 0.25 ? "warning" : "default"
  const stepCount = Math.max(0, preview.stepCount)
  // The summary's key rows: Loop has no rate row, so the debt (the amount it borrows) and the Net APY stand in for the amount and the rate, with the health factor's bar and the costs.
  const metrics: ActionMetricRow[] = [
    metricBeforeAfter(
      "position-debt",
      t("Position debt"),
      formatActionHeldUsd(preview.before.debtValueUsd),
      formatActionUsd(preview.after.debtValueUsd),
    ),
    metricBeforeAfter(
      "net-apy",
      t("Net APY"),
      formatActionRatioPercent(preview.before.netApy),
      formatActionRatioPercent(preview.after.netApy),
    ),
    // Before → after, as every action's health factor; the number itself rides with the label: the bar never reads "3,15" (German) back as 315.
    {
      ...metricBeforeAfter(
        "hf",
        t("Health factor"),
        formatActionHealthFactor(hfNumber(preview.before.healthFactor)),
        formatActionHealthFactor(healthAfter),
        hfTone(healthAfter),
      ),
      rawAfter: healthAfter,
    },
    ...loopSwapCostRows(preview, t),
    ...[
      metricBeforeAfter(
        "position-leverage",
        t("Position leverage"),
        leverageLabel(preview.before.leverage),
        leverageLabel(preview.after.leverage),
      ),
      metricBeforeAfter(
        "net-equity",
        t("Net equity"),
        formatActionHeldUsd(equityUsd(preview.before)),
        formatActionUsd(equityUsd(preview.after)),
      ),
      metricBeforeAfter(
        "position-exposure",
        t("Position exposure"),
        formatActionHeldUsd(preview.before.collateralValueUsd),
        formatActionUsd(preview.after.collateralValueUsd),
      ),
      metricValue("liquidity-added", t("Liquidity added"), formatActionUsd(preview.amounts.liquidityValueChangeUsd)),
      metricBeforeAfter(
        "ltv",
        t("LTV"),
        formatActionRatioPercent(preview.before.ltv),
        formatActionRatioPercent(preview.after.ltv),
      ),
      metricBeforeAfter(
        "borrowing-power",
        t("Borrowing power"),
        formatActionUsd(powerUsd(preview, "before")),
        formatActionUsd(powerUsd(preview, "after")),
        borrowCapacityTone,
      ),
      metricValue("swap-fee-apr", t("Swap fee APY"), formatActionRatioPercent(preview.rates.swapFeeApr)),
      metricValue(
        "borrow-apy",
        t("Borrow APY"),
        formatActionRatioPercent(loopBaseBorrowApy(preview.rates.borrowApy, options.riskPremiumBps)),
      ),
      ...(premiumLabel ? [metricValue("loop-risk-premium", t("Risk premium"), premiumLabel, "positive")] : []),
    ].map(detail),
    ...tradeMetrics(preview, t),
    ...loopCashflowMetrics(options.cashflow, t),
  ]

  return {
    quoteId: preview.intent.id,
    executionSteps: Array.from({ length: stepCount }, (_, index) => [
      {
        id: `borrow-${index + 1}`,
        label: fill(t("Step {step}: Borrow {symbol}"), { step: index + 1, symbol: options.borrowSymbol }),
      },
      {
        id: `swap-${index + 1}`,
        label: fill(t("Step {step}: Swap to {symbol}"), { step: index + 1, symbol: preview.otherSymbol }),
      },
      { id: `add-${index + 1}`, label: fill(t("Step {step}: Add liquidity to the NFT"), { step: index + 1 }) },
    ]).flat(),
    allowed: preview.allowed,
    amountTitle: t("Collateral"),
    amountLabel: formatActionUsd(preview.before.collateralValueUsd, { exact: true }),
    amountValue: exactUsd(preview.before.collateralValueUsd),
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
    ...loopFlow(preview, options.collateralSymbol),
    risk: riskOf(preview, healthAfter, messages, t),
    blockedReason: preview.allowed ? null : (messages.validationErrors[0] ?? t("Action unavailable")),
    blockedCta: preview.allowed ? null : loopBlockedCta(t, preview.validationErrors[0]),
    validationErrors: messages.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
    warnings: messages.warnings,
  }
}

export function withLoopExistingPositionAmount(
  ui: ActionPreviewUi,
  preview: LoopTransactionPreview,
  addUsd: number | null,
  t: Translate,
  debt?: { symbol: string; priceUsd: number | null },
): ActionPreviewUi & { leadsWithDebt?: boolean } {
  const adding = addUsd != null && addUsd > 0
  const debtAddedUsd = preview.allowed ? preview.after.debtValueUsd - preview.before.debtValueUsd : 0
  const leadsWithDebt = !adding && debtAddedUsd > 0
  const amountUsd = adding
    ? addUsd
    : leadsWithDebt
      ? debtAddedUsd
      : preview.allowed
        ? preview.after.collateralValueUsd
        : preview.before.collateralValueUsd
  const debtTokens = leadsWithDebt && debt?.priceUsd ? debtAddedUsd / debt.priceUsd : null
  return {
    ...ui,
    ...(debtTokens !== null && debt
      ? { leadsWithDebt: true, assetLabel: debt.symbol, assetSymbol: debt.symbol, borrowSymbol: undefined }
      : {}),
    amountTitle: t(adding ? "Add collateral" : leadsWithDebt ? "Debt added" : "Total collateral"),
    amountLabel: exactUsd(amountUsd),
    // Rounded to the cent as the form's Debt box reads it (`formatTokenAmount`): a cut read 851.53 under a form's 851.54.
    amountValue: debtTokens !== null ? fixedDigits(debtTokens, 2) : exactUsd(amountUsd),
    amountUsd,
    amountUsdLabel: formatActionApproxUsd(amountUsd),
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
  // A repay under a cent is dust, as Earn and Borrow refuse it (DUST_AMOUNT): 0.001 GHO opened a review that paid ~$1.85 of network cost to move nothing.
  const dust =
    preview.allowed &&
    preview.intent.actionType === "deleverage" &&
    preview.amounts.repaidUsd > 0 &&
    preview.amounts.repaidUsd < A_CENT
  const allowed = preview.allowed && !dust
  // The leverage the simulated unwind ends at, which the chain then matches; the typed target only until it is read. No pair name: the card above names it.
  const resultLeverage =
    preview.allowed && Number.isFinite(preview.after.leverage) && preview.after.leverage >= 1
      ? preview.after.leverage
      : options.targetLeverage

  return {
    quoteId: preview.intent.id,
    executionSteps: [
      { id: "unwind", label: t("Remove liquidity from the NFT") },
      { id: "swap", label: fill(t("Swap {symbol} for the debt asset"), { symbol: preview.otherSymbol }) },
      { id: "repay", label: t("Repay debt") },
    ],
    allowed,
    amountLabel: formatMultiple(resultLeverage),
    amountValue: exactUsd(preview.after.collateralValueUsd),
    assetLabel: options.collateralSymbol,
    assetSymbol: options.collateralSymbol,
    amountUsd: preview.after.collateralValueUsd,
    amountUsdLabel: formatActionApproxUsd(preview.after.collateralValueUsd),
    rateLabel: "",
    rateValue: "",
    marketLabel: t("Market"),
    marketValue: "",
    balanceLabel: t("Target leverage"),
    balanceValue: formatMultiple(resultLeverage),
    maxAmount: preview.before.leverage,
    metrics: [
      metricBeforeAfter(
        "debt",
        t("Estimated debt"),
        formatActionUsd(preview.before.debtValueUsd),
        formatActionUsd(preview.after.debtValueUsd),
      ),
      metricBeforeAfter(
        "net-apy",
        t("Net APY"),
        formatActionRatioPercent(preview.before.netApy),
        formatActionRatioPercent(preview.after.netApy),
      ),
      {
        ...metricBeforeAfter(
          "hf",
          t("Health factor"),
          formatActionHealthFactor(hfNumber(preview.before.healthFactor)),
          formatActionHealthFactor(healthAfter),
          hfTone(healthAfter),
        ),
        rawAfter: healthAfter,
      },
      ...loopSwapCostRows(preview, t),
      ...[
        metricBeforeAfter(
          "leverage",
          t("Leverage"),
          leverageLabel(preview.before.leverage),
          leverageLabel(preview.after.leverage),
        ),
        metricBeforeAfter(
          "borrowing-power",
          t("Borrowing power"),
          formatActionUsd(powerUsd(preview, "before")),
          formatActionUsd(powerUsd(preview, "after")),
        ),
        metricBeforeAfter(
          "exposure",
          t("Exposure"),
          formatActionUsd(preview.before.collateralValueUsd),
          formatActionUsd(preview.after.collateralValueUsd),
        ),
        metricBeforeAfter(
          "ltv",
          t("LTV"),
          formatActionRatioPercent(preview.before.ltv),
          formatActionRatioPercent(preview.after.ltv),
        ),
      ].map(detail),
      ...tradeMetrics(preview, t),
      ...loopCashflowMetrics(options.cashflow, t),
    ],
    ...loopFlow(preview, options.collateralSymbol),
    risk:
      preview.riskLabel === "danger"
        ? {
            level: "danger",
            title: t("This deleverage still leaves risk"),
            message: messages.validationErrors[0] ?? t("Health factor remains too low."),
          }
        : null,
    blockedReason: dust ? t(DUST_AMOUNT) : allowed ? null : (messages.validationErrors[0] ?? t("Action unavailable")),
    blockedCta: dust
      ? t("Amount too small")
      : allowed
        ? null
        : /leverage (above|below) the position/i.test(preview.validationErrors[0] ?? "")
          ? t("Amount too small")
          : loopBlockedCta(t, preview.validationErrors[0]),
    validationErrors: dust ? [t(DUST_AMOUNT)] : messages.validationErrors,
    ...(preview.walletSteps ? { walletSteps: preview.walletSteps } : {}),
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
  // What comes back after the fee: the same figure as the "You receive" row, the LP and the debt token left over.
  const back = preview.receives ?? []
  const backUsd = back.reduce((sum, figure) => sum + figure.usd, 0)
  const feeFromBackUsd = (preview.fees ?? [])
    .filter((fee) => back.some((figure) => figure.symbol === fee.symbol))
    .reduce((sum, fee) => sum + fee.usd, 0)
  const receivedUsd = Math.max(0, preview.amounts.returnedUsd - Math.min(backUsd, feeFromBackUsd))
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
    amountLabel: options.collateralSymbol,
    amountValue: t("Full close"),
    amountUsd: receivedUsd,
    amountUsdLabel: formatActionUsd(receivedUsd, { exact: true }),
    // "You receive" says what comes back; no second figure for it, and the swap's cost by its usual name.
    rateLabel: "",
    rateValue: "",
    balanceLabel: t("Remaining dust"),
    balanceValue: formatActionUsd(0, { exact: true }),
    // The remaining dust is always zero and the balance row already states it: no metric row for it.
    metrics: [
      metricValue("debt-repaid", t("Debt repaid"), exactUsd(preview.amounts.repaidUsd)),
      ...loopSwapCostRows(preview, t),
      ...loopCashflowMetrics(options.cashflow, t),
    ],
    ...loopFlow(preview, options.collateralSymbol),
    risk: null,
  }
}

import { compactUnit } from "@/app/lib/compact-unit"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { getActiveCurrency, withCurrencySymbol } from "@/app/lib/currency/active-rate"
import { formatHealthFactor } from "@/app/lib/home-view-model"
import { formatNumber } from "@/app/lib/currency/format"

/** A fixed number of decimals in the viewer's digits ("12.50" in English, "12,50" in German). */
const fixed = (value: number, digits: number) =>
  formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: true })

export function formatActionInputAmount(value: number, maxDecimals = 6) {
  if (!Number.isFinite(value)) return "0"
  return String(Number(value.toFixed(maxDecimals)))
}

export function formatActionUsd(usdValue: number, options?: { compact?: boolean; exact?: boolean }) {
  if (!Number.isFinite(usdValue)) return "—"
  // Action amounts are computed in USD; convert into the active display currency.
  const { rate, zeroDecimal } = getActiveCurrency()
  const value = usdValue * rate
  // Compact thresholds/negatives are handled on the magnitude; the sign is
  // reattached (outside the symbol) by withCurrencySymbol.
  const abs = Math.abs(value)
  const unit = options?.compact ? compactUnit(abs, 1) : null
  if (unit) return withCurrencySymbol(value, `${fixed(abs / unit.divisor, 1)}${unit.suffix}`)
  // Every dollar amount to the cent, in the viewer's digits ("$12,998.00", "12.998,00 $" grouping in German), as the
  // token amounts beside it (22 Dec review: "$12,998" beside "$0.00"). `exact` is kept for callers; it is the default.
  return withCurrencySymbol(value, fixed(abs, zeroDecimal ? 0 : 2))
}

export function formatActionApproxUsd(value: number) {
  return formatActionUsd(value)
}

export function formatActionPercent(value: number, digits = 2) {
  if (!Number.isFinite(value)) return "—"
  // Fixed decimals, matching formatActionRatioPercent, so a given LTV/APY reads identically on
  // every surface (80 -> "80.00%", not "80%").
  return `${fixed(value, digits)}%`
}

export function formatActionRatioPercent(value: number, digits = 2) {
  if (!Number.isFinite(value)) return "—"
  // A rate above zero but under the last digit reads "<0.01%", as the Earn list shows it (#16), never "0.00%".
  const floor = 10 ** -digits
  if (value > 0 && value * 100 < floor) return `<${fixed(floor, digits)}%`
  return `${fixed(value * 100, digits)}%`
}

export function formatActionHealthFactor(value: number | null) {
  return formatHealthFactor(value)
}

export function formatActionBeforeAfter(before: string, after: string) {
  return `${before} → ${after}`
}

export function formatActionUsdBeforeAfter(beforeUsd: number, afterUsd: number) {
  return formatActionBeforeAfter(formatActionUsd(beforeUsd), formatActionUsd(afterUsd))
}

export function formatActionPercentBeforeAfter(beforePct: number, afterPct: number, digits = 2) {
  return formatActionBeforeAfter(formatActionPercent(beforePct, digits), formatActionPercent(afterPct, digits))
}

export function formatActionNetworkFee(value: number) {
  if (!Number.isFinite(value) || value <= 0) return `~ ${formatActionUsd(0, { exact: true })}`
  // A real fee under half a cent reads "< $0.01", not "~ $0.00", so it is not mistaken for no fee (B1z8).
  if (value < 0.005) return `< ${formatActionUsd(0.01, { exact: true })}`
  return `~ ${formatActionUsd(value)}`
}

/**
 * The "Avana fee" row: the Q-409 front-end fee of `action` on the action's USD amount, from
 * the fee rules in Convex (app/lib/fees/front-end-fee.ts). "~ 0.00" in the display currency for an action without a fee.
 */
export function formatActionFeeSummary(action: string, amountUsd: number) {
  return formatActionNetworkFee(frontendFeeUsd(action, amountUsd))
}

/**
 * A token amount as every surface writes it: two decimals, rounded, in the viewer's digits ("12,500.00 USDC",
 * "0.12 WBTC", "12.500,00 USDC" in German; 22 Dec review: "12,500", "0.1182 WBTC" and "11,714.1 USDC" on one page).
 * An amount under a hundredth keeps up to `digits` decimals so dust still shows ("0.000712 ETH"); dust below that
 * reads "<0.000001 GHO", not "0 GHO" on a button that can still be pressed. Zero reads "0.00".
 */
export function formatActionAmount(assetAmount: number, symbol: string, digits = 6) {
  if (!Number.isFinite(assetAmount)) return `${fixed(0, 2)} ${symbol}`
  const abs = Math.abs(assetAmount)
  if (abs === 0 || abs >= 0.005) return `${fixed(assetAmount, 2)} ${symbol}`
  const places = Math.max(2, Math.min(digits, 6))
  if (abs < 10 ** -places) return `${assetAmount < 0 ? ">-" : "<"}${fixed(10 ** -places, places)} ${symbol}`
  const rounded = formatNumber(assetAmount, { maximumFractionDigits: places, maximumSignificantDigits: 4, roundingPriority: "lessPrecision" } as Intl.NumberFormatOptions)
  return `${rounded} ${symbol}`
}

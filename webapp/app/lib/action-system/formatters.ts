import { compactUnit } from "@/app/lib/compact-unit"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { getActiveCurrency, withCurrencySymbol } from "@/app/lib/currency/active-rate"
import { formatHealthFactor } from "@/app/lib/home-view-model"
import { DUST_AMOUNT_BELOW, formatDustAmount, formatNumber } from "@/app/lib/currency/format"

/** A fixed number of decimals in the viewer's digits ("12.50" in English, "12,50" in German). */
const fixed = (value: number, digits: number) =>
  formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: true })

export function formatActionInputAmount(value: number, maxDecimals = 6) {
  if (!Number.isFinite(value)) return "0"
  return String(Number(value.toFixed(maxDecimals)))
}

export function formatActionUsd(usdValue: number, options?: { compact?: boolean; exact?: boolean }) {
  if (!Number.isFinite(usdValue)) return "—"
  const { rate, zeroDecimal } = getActiveCurrency()
  const value = usdValue * rate
  // Compact thresholds/negatives are handled on the magnitude; the sign is reattached (outside the symbol) by withCurrencySymbol.
  const abs = Math.abs(value)
  const unit = options?.compact ? compactUnit(abs, 2) : null
  if (unit) return withCurrencySymbol(value, `${fixed(abs / unit.divisor, 2)}${unit.suffix}`)
  // Every dollar amount to the cent, in the viewer's digits ("$12,998.00", "12.998,00 $" grouping in German), as the token amounts beside it ("$12,998" beside "$0.00").
  return withCurrencySymbol(value, fixed(abs, zeroDecimal ? 0 : 2))
}

/** A holding's dollars, or "—" where nothing is held: a preview's "before" never reads "$0.00" for a first deposit, pledge or loan. */
export function formatActionHeldUsd(usdValue: number) {
  return Number.isFinite(usdValue) && Math.abs(usdValue) >= 0.005 ? formatActionUsd(usdValue) : "—"
}

export function formatActionApproxUsd(value: number) {
  return formatActionUsd(value)
}

export function formatActionPercent(value: number, digits = 2) {
  if (!Number.isFinite(value)) return "—"
  // Fixed decimals, matching formatActionRatioPercent, so a given LTV/APY reads identically on every surface (80 -> "80.00%", not "80%").
  return `${fixed(value, digits)}%`
}

export function formatActionRatioPercent(value: number, digits = 2) {
  if (!Number.isFinite(value)) return "—"
  // A rate above zero but under the last digit reads "<0.01%", as the Earn list shows it, never "0.00%".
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

export function formatActionFeeSummary(action: string, amountUsd: number) {
  return formatActionNetworkFee(frontendFeeUsd(action, amountUsd))
}

/** A token amount as every surface writes it: two decimals, rounded, in the viewer's digits ("12,500.00 USDC", "0.12 WBTC", "12.500,00 USDC" in German; it showed "12,500", "0.1182 WBTC" and "11,714.1 USDC" on one page). */
export function formatActionAmount(assetAmount: number, symbol: string, digits = 6) {
  if (!Number.isFinite(assetAmount)) return `${fixed(0, 2)} ${symbol}`
  const abs = Math.abs(assetAmount)
  if (abs === 0 || abs >= DUST_AMOUNT_BELOW) return `${fixed(assetAmount, 2)} ${symbol}`
  const places = Math.max(2, Math.min(digits, 6))
  if (abs < 10 ** -places) return `${assetAmount < 0 ? ">-" : "<"}${fixed(10 ** -places, places)} ${symbol}`
  // Cut, never rounded up: 0.005005 GHO received read "0.01 GHO".
  return `${formatDustAmount(assetAmount, places)} ${symbol}`
}

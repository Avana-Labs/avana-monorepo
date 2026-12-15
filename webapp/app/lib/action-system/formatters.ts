import { compactUnit } from "@/app/lib/compact-unit"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { getActiveCurrency, withCurrencySymbol } from "@/app/lib/currency/active-rate"
import { formatHealthFactor } from "@/app/lib/home-view-model"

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
  if (unit) return withCurrencySymbol(value, `${(abs / unit.divisor).toFixed(1)}${unit.suffix}`)
  const fractionDigits = zeroDecimal ? 0 : options?.exact || abs < 1_000 ? 2 : 0
  return withCurrencySymbol(
    value,
    abs.toLocaleString("en-US", { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits }),
  )
}

export function formatActionApproxUsd(value: number) {
  return formatActionUsd(value)
}

export function formatActionPercent(value: number, digits = 2) {
  if (!Number.isFinite(value)) return "—"
  // Fixed decimals, matching formatActionRatioPercent, so a given LTV/APY reads identically on
  // every surface (80 -> "80.00%", not "80%").
  return `${value.toFixed(digits)}%`
}

export function formatActionRatioPercent(value: number, digits = 2) {
  if (!Number.isFinite(value)) return "—"
  // A rate above zero but under the last digit reads "<0.01%", as the Earn list shows it (#16), never "0.00%".
  const floor = 10 ** -digits
  if (value > 0 && value * 100 < floor) return `<${floor.toFixed(digits)}%`
  return `${(value * 100).toFixed(digits)}%`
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
 * The "Avana Platform Fee" row: the Q-409 front-end fee of `action` on the action's USD amount, from
 * the fee rules in Convex (app/lib/fees/front-end-fee.ts). "~ 0.00" in the display currency for an action without a fee.
 */
export function formatActionFeeSummary(action: string, amountUsd: number) {
  return formatActionNetworkFee(frontendFeeUsd(action, amountUsd))
}

export function formatActionAmount(assetAmount: number, symbol: string, digits = 6) {
  if (!Number.isFinite(assetAmount)) return `0 ${symbol}`
  // Trailing zeros drop in both branches ("12,500", not "12,500.00") while fractional amounts
  // keep their significant digits. Thousands are grouped: "13099.82" and "78102749.86" were
  // hard to read next to the grouped USD figures.
  const fraction = assetAmount >= 100 ? 2 : Math.min(digits, 6)
  // Dust that rounds to zero reads "<0.0001 GHO", not "0 GHO" on a button that can still be pressed.
  if (assetAmount > 0 && assetAmount < 10 ** -fraction) return `<${(10 ** -fraction).toFixed(fraction)} ${symbol}`
  const rounded = assetAmount.toLocaleString("en-US", {
    maximumFractionDigits: fraction,
    minimumFractionDigits: 0,
  })
  return `${rounded} ${symbol}`
}

import { formatUnits } from "viem"
import { formatCompactUsd as compact } from "@/app/lib/borrow-market-rows"
import { getActiveCurrency } from "@/app/lib/currency/active-rate"
import { convertFromUsd, currencyContext, formatExactCurrency, formatFixedCurrency } from "@/app/lib/currency/format"
import { formatPercent, formatTokenAmount } from "@/app/lib/format"

/**
 * The app-wide USD rule: cents below 1,000 so neighbouring small values align ("$8.40", "$7.88"), whole units from
 * 1,000 up ("$299,448").
 */
export function formatUsd(value: number | null) {
  if (value === null) return "—"
  const { currency, rate } = getActiveCurrency()
  const ctx = currencyContext(currency, rate)
  return Math.abs(convertFromUsd(value, ctx)) >= 1_000 ? formatFixedCurrency(value, ctx, 0) : formatExactCurrency(value, ctx)
}
export const formatCompactUsd = (value: number | null) => (value === null ? "—" : compact(value))
export const formatPct = (value: number | null) => (value === null ? "—" : formatPercent(value))
export function tokenAmount(value: bigint, decimals: number, symbol: string) {
  return formatTokenAmount(Number(formatUnits(value, decimals)), symbol)
}
export function duration(seconds: bigint) {
  const hours = Math.max(0, Math.ceil(Number(seconds) / 3600))
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

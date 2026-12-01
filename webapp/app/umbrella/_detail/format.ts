import { formatUnits } from "viem"
import { formatCompactUsd as compact } from "@/app/lib/borrow-market-rows"
import { getActiveCurrency } from "@/app/lib/currency/active-rate"
import { currencyContext, formatExactCurrency } from "@/app/lib/currency/format"

/** Exact amounts with the active currency's fixed decimals, so neighbouring values align ("$8.40", "$7.88"). */
export function formatUsd(value: number | null) {
  if (value === null) return "–"
  const { currency, rate } = getActiveCurrency()
  return formatExactCurrency(value, currencyContext(currency, rate))
}
export const formatCompactUsd = (value: number | null) => (value === null ? "–" : compact(value))
export const formatPct = (value: number | null) =>
  value === null ? "–" : `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`
export function tokenAmount(value: bigint, decimals: number, symbol: string) {
  return `${Number(formatUnits(value, decimals)).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${symbol}`
}
export function duration(seconds: bigint) {
  const hours = Math.max(0, Math.ceil(Number(seconds) / 3600))
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

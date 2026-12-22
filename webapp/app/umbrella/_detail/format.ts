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
/** A token amount on the sidebar's amount card and its messages: en-US, as the card reads its balance line back. */
export function tokenAmount(value: bigint, decimals: number, symbol: string) {
  return formatTokenAmount(Number(formatUnits(value, decimals)), symbol)
}
/** A token amount that is only read (the positions table): the viewer's digits, as the dollars beside it. */
export function tokenFigure(value: bigint, decimals: number, symbol: string) {
  return formatTokenAmount(Number(formatUnits(value, decimals)), symbol, { display: true })
}
export function duration(seconds: bigint) {
  const hours = Math.max(0, Math.ceil(Number(seconds) / 3600))
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

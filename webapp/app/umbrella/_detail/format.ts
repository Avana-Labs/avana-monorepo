import { formatUnits } from "viem"
import { formatCompactUsd as compact } from "@/app/lib/borrow-market-rows"
import { getActiveCurrency } from "@/app/lib/currency/active-rate"
import { currencyContext, formatExactCurrency, formatShortUnit } from "@/app/lib/currency/format"
import { formatPercent, formatTokenAmount } from "@/app/lib/format"

/**
 * The app-wide USD rule: cents below 1,000 so neighbouring small values align ("$8.40", "$7.88"), whole units from
 * 1,000 up ("$299,448").
 */
export function formatUsd(value: number | null) {
  if (value === null) return "—"
  const { currency, rate } = getActiveCurrency()
  const ctx = currencyContext(currency, rate)
  // Cents at every size, as the stake beside it ("5,000.00 GHO  $4,996.00", 23 Dec): "$4,996" sat by "5,000.00 GHO".
  return formatExactCurrency(value, ctx)
}
export const formatCompactUsd = (value: number | null) => (value === null ? "—" : compact(value))
export const formatPct = (value: number | null) => (value === null ? "—" : formatPercent(value))
/** A token amount on the sidebar's amount card and its messages: the viewer's digits, which the card reads back. */
export function tokenAmount(value: bigint, decimals: number, symbol: string) {
  return formatTokenAmount(Number(formatUnits(value, decimals)), symbol)
}
/** A token amount that is only read (the positions table): the viewer's digits, as the dollars beside it. */
export function tokenFigure(value: bigint, decimals: number, symbol: string) {
  return formatTokenAmount(Number(formatUnits(value, decimals)), symbol, { display: true })
}
export function duration(seconds: bigint) {
  const hours = Math.max(0, Math.ceil(Number(seconds) / 3600))
  return `${formatShortUnit(Math.floor(hours / 24), "day")} ${formatShortUnit(hours % 24, "hour")}`
}

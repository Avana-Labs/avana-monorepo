import { formatCompactUsd as compact, formatUsdExact } from "@/app/lib/borrow-market-rows"
import { formatUnits } from "viem"

export const formatUsd = (value: number | null) => (value === null ? "–" : formatUsdExact(value))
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

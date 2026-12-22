import { formatCompactUsd, formatUsdExact } from "@/app/lib/borrow-market-rows"
import { compactUnit } from "@/app/lib/compact-unit"
import { formatNumber } from "@/app/lib/currency/format"

/** A fixed-decimals figure in the viewer's locale ("4.74" in English, "4,74" in French), the money figures' rule. */
const localeFixed = (value: number, dp: number) =>
  formatNumber(value, { minimumFractionDigits: dp, maximumFractionDigits: dp, useGrouping: true })

/**
 * Shared percent/APY formatting so every surface uses one decimal convention.
 *
 * Values are already expressed as percentages (e.g. `5.3` → `"5.30%"`), not
 * ratios. Asset APY/APR values render at 2 decimals everywhere; callers that
 * need a different precision (utilization, coarse hero deltas) pass `dp`.
 *
 * Pure — no React, no server-only imports — so it is safe on both client and
 * server. Prefer this over inline `.toFixed()` for any user-facing percent.
 */
export function formatPercent(value: number, opts: { dp?: number; sign?: boolean } = {}): string {
  const { dp = 2, sign = false } = opts
  if (!Number.isFinite(value)) return "—"
  const rounded = Number(value.toFixed(dp))
  // A small but real rate (a new testnet Hub with little borrowing) reads "<0.01%", never a flat "0.00%" (B1z7).
  if (!sign && rounded === 0 && value > 0) return `<${localeFixed(10 ** -dp, dp)}%`
  // A value that rounds to zero (including -0 and tiny negatives) renders unsigned: "0.00%", never "-0.00%".
  const body = localeFixed(rounded === 0 ? 0 : value, dp)
  return sign && rounded > 0 ? `+${body}%` : `${body}%`
}

/** A number at `dp` fixed decimals in the viewer's locale, for a figure written next to "%" or "x" ("2,92" in French). */
export function fixedDigits(value: number, dp: number): string {
  return Number.isFinite(value) ? localeFixed(value, dp) : "—"
}

/** Canonical asset APY/APR convention: 2 decimals (e.g. `"5.30%"`). */
export function formatApy(value: number): string {
  return formatPercent(value, { dp: 2 })
}

/** Canonical exact USD display (currency-aware). */
export const formatUsd = formatUsdExact

export { formatCompactUsd, formatUsdExact }

const TOKEN_AMOUNT_MIN = 0.000001

/**
 * Canonical token-amount display (balances, "Available", "Outstanding debt", position amounts):
 * - at or above 100 units: up to 2 decimals ("18,464.53")
 * - 1 to 100 units: up to 4 decimals ("12.3457")
 * - below 1 unit: 4 significant digits, capped at 6 decimals ("0.004932")
 * - a positive amount below 0.000001: "<0.000001"
 * - `compact`: 1,000 and above shortens to K/M/B with 2 decimals ("18.46K"), for tight layouts.
 * Trailing zeros drop and thousands group in en-US, matching formatActionAmount, so the balance
 * line can be parsed back by the amount card. The symbol is appended when given.
 */
export function formatTokenAmount(value: number, symbol?: string, opts: { compact?: boolean } = {}): string {
  const withSymbol = (body: string) => (symbol ? `${body} ${symbol}` : body)
  if (!Number.isFinite(value) || value === 0) return withSymbol("0")
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  if (abs < TOKEN_AMOUNT_MIN) return withSymbol(`${sign === "-" ? ">-" : "<"}${TOKEN_AMOUNT_MIN.toFixed(6)}`)
  const group = (n: number, options: Intl.NumberFormatOptions) =>
    n.toLocaleString("en-US", { minimumFractionDigits: 0, ...options })
  const unit = opts.compact ? compactUnit(abs, 2) : null
  // A compact figure is read, never parsed back by a form: its digits follow the locale like the money beside it (run 7).
  if (unit) return withSymbol(`${sign}${formatNumber(abs / unit.divisor, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}${unit.suffix}`)
  if (abs >= 100) return withSymbol(`${sign}${group(abs, { maximumFractionDigits: 2 })}`)
  if (abs >= 1) return withSymbol(`${sign}${group(abs, { maximumFractionDigits: 4 })}`)
  const significant = Number(abs.toPrecision(4))
  return withSymbol(`${sign}${group(significant, { maximumFractionDigits: 6 })}`)
}

/**
 * A calendar date as the app shows it: the medium date style in the viewer's locale ("Dec 16, 2026"), the date part of
 * a receipt's "Transaction date" and the Rewards page's dates.
 */
export function formatDisplayDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" })
}

/** Reward points: whole points with thousands separators, the same in every locale ("1,000"). */
export function formatPointsValue(value: number): string {
  return (Number.isFinite(value) ? Math.round(value) : 0).toLocaleString("en-US", { maximumFractionDigits: 0 })
}

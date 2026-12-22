import { formatCompactUsd, formatUsdExact } from "@/app/lib/borrow-market-rows"
import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { formatNumber, localizeFigureLabel } from "@/app/lib/currency/format"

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

/** Canonical multiple (leverage, max multiple): 2 decimals and the multiplication sign ("1.93×"), one style everywhere. */
export function formatMultiple(value: number): string {
  return Number.isFinite(value) ? `${localeFixed(value, 2)}×` : "—"
}

/** Canonical asset APY/APR convention: 2 decimals (e.g. `"5.30%"`). */
export function formatApy(value: number): string {
  return formatPercent(value, { dp: 2 })
}

/** Canonical exact USD display (currency-aware). */
export const formatUsd = formatUsdExact

export { formatCompactUsd, formatUsdExact }

/** A server-built label in the viewer's digits (currency/format.ts). */
export { localizeFigureLabel }

const TOKEN_AMOUNT_MIN = 0.000001

/**
 * Canonical token-amount display (balances, "Available", "Outstanding debt", position amounts):
 * - at or above 100 units: up to 2 decimals ("18,464.53")
 * - 1 to 100 units: up to 4 decimals ("12.3457")
 * - below 1 unit: 4 significant digits, capped at 6 decimals ("0.004932")
 * - a positive amount below 0.000001: "<0.000001"
 * - `compact`: 1,000 and above shortens to K/M/B with 2 decimals ("18.46K"), for tight layouts.
 * - `display`: a figure that is only read (a table cell, a receipt line): its digits follow the viewer's locale
 *   ("5 000 GHO" in French), as the money beside it.
 * Without `display`, trailing zeros drop and thousands group in en-US, matching formatActionAmount, so the balance
 * line can be parsed back by the amount card. The symbol is appended when given.
 */
export function formatTokenAmount(
  value: number,
  symbol?: string,
  opts: { compact?: boolean; display?: boolean } = {},
): string {
  const withSymbol = (body: string) => (symbol ? `${body} ${symbol}` : body)
  if (!Number.isFinite(value) || value === 0) return withSymbol("0")
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  const group = (n: number, options: Intl.NumberFormatOptions) =>
    opts.display
      ? formatNumber(n, { minimumFractionDigits: 0, ...options })
      : n.toLocaleString("en-US", { minimumFractionDigits: 0, ...options })
  if (abs < TOKEN_AMOUNT_MIN) {
    const floor = opts.display ? group(TOKEN_AMOUNT_MIN, { minimumFractionDigits: 6, maximumFractionDigits: 6 }) : TOKEN_AMOUNT_MIN.toFixed(6)
    return withSymbol(`${sign === "-" ? ">-" : "<"}${floor}`)
  }
  const unit = opts.compact ? compactUnit(abs, 2) : null
  // A compact figure is read, never parsed back by a form: its digits follow the locale like the money beside it (run 7).
  if (unit) return withSymbol(`${sign}${formatNumber(abs / unit.divisor, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}${unit.suffix}`)
  if (abs >= 100) return withSymbol(`${sign}${group(abs, { maximumFractionDigits: 2 })}`)
  if (abs >= 1) return withSymbol(`${sign}${group(abs, { maximumFractionDigits: 4 })}`)
  const significant = Number(abs.toPrecision(4))
  return withSymbol(`${sign}${group(significant, { maximumFractionDigits: 6 })}`)
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>()
const MAX_DATE_FORMATTERS = 64

/**
 * A date or a time in the app's language ("Dec 2026" in English, "déc. 2026" in French): one cached
 * Intl.DateTimeFormat per locale and options, the dates' counterpart of formatNumber. The app's language, not the
 * browser's: a French page on an English browser still reads "déc.".
 *
 * A time that is no date (a missing field read as NaN) reads "—": Intl throws on one, and a page must not go down
 * for one unreadable date.
 */
export function formatDate(value: number | Date, options: Intl.DateTimeFormatOptions): string {
  if (!Number.isFinite(value instanceof Date ? value.getTime() : value)) return "—"
  const locale = getActiveLocale()
  const key = `${locale}:${JSON.stringify(options)}`
  let formatter = dateFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options)
    if (dateFormatters.size >= MAX_DATE_FORMATTERS) {
      const oldest = dateFormatters.keys().next().value
      if (oldest !== undefined) dateFormatters.delete(oldest)
    }
    dateFormatters.set(key, formatter)
  }
  return formatter.format(value)
}

/**
 * A calendar date as the app shows it: the medium date style in the viewer's locale ("Dec 16, 2026"), the date part of
 * a receipt's "Transaction date" and the Rewards page's dates.
 */
export function formatDisplayDate(ms: number): string {
  return formatDate(ms, { dateStyle: "medium" })
}

/** Reward points: whole points with thousands separators, the same in every locale ("1,000"). */
export function formatPointsValue(value: number): string {
  return (Number.isFinite(value) ? Math.round(value) : 0).toLocaleString("en-US", { maximumFractionDigits: 0 })
}

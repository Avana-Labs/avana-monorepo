import { formatCompactUsd, formatUsdExact } from "@/app/lib/borrow-market-rows"
import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { formatNumber, localizeFigureLabel } from "@/app/lib/currency/format"
import { bidiFigure } from "@/app/lib/currency/locale-digits"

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
  if (!sign && rounded === 0 && value > 0) return bidiFigure(`<${localeFixed(10 ** -dp, dp)}%`)
  // A value that rounds to zero (including -0 and tiny negatives) renders unsigned: "0.00%", never "-0.00%".
  const body = localeFixed(rounded === 0 ? 0 : value, dp)
  return bidiFigure(sign && rounded > 0 ? `+${body}%` : `${body}%`)
}

/** A number at `dp` fixed decimals in the viewer's locale, for a figure written next to "%" or "x" ("2,92" in French). */
export function fixedDigits(value: number, dp: number): string {
  return Number.isFinite(value) ? localeFixed(value, dp) : "—"
}

/** Canonical multiple (leverage, max multiple): 2 decimals and the multiplication sign ("1.93×"), one style everywhere. */
export function formatMultiple(value: number): string {
  return Number.isFinite(value) ? bidiFigure(`${localeFixed(value, 2)}×`) : "—"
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
 * Canonical token-amount display (balances, "Available", "Outstanding debt", position amounts), in the viewer's digits:
 * - two decimals, rounded ("18,464.53", "12.35", "0.12"; 22 Dec review: "0.1182 WBTC" and "11,714.1 USDC")
 * - under half a hundredth: 4 significant digits, capped at 6 decimals ("0.004932"), so dust still shows
 * - a positive amount below 0.000001: "<0.000001"
 * - `compact`: 1,000 and above shortens to K/M/B with 2 decimals ("18.46K"), for tight layouts.
 * The amount card reads a balance line back in the same digits (parseBalanceNumber). `display` is kept for callers:
 * every figure follows the locale now. The symbol is appended when given.
 */
export function formatTokenAmount(
  value: number,
  symbol?: string,
  opts: { compact?: boolean; display?: boolean } = {},
): string {
  const withSymbol = (body: string) => (symbol ? `${body} ${symbol}` : body)
  const twoDp = (n: number) => localeFixed(n, 2)
  if (!Number.isFinite(value) || value === 0) return withSymbol(twoDp(0))
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  if (abs < TOKEN_AMOUNT_MIN) return withSymbol(`${sign === "-" ? ">-" : "<"}${localeFixed(TOKEN_AMOUNT_MIN, 6)}`)
  const unit = opts.compact ? compactUnit(abs, 2) : null
  if (unit) return withSymbol(`${sign}${twoDp(abs / unit.divisor)}${unit.suffix}`)
  if (abs >= 0.005) return withSymbol(`${sign}${twoDp(abs)}`)
  const significant = Number(abs.toPrecision(4))
  return withSymbol(`${sign}${formatNumber(significant, { minimumFractionDigits: 0, maximumFractionDigits: 6 })}`)
}

/**
 * A quoted amount: what a trade buys, its minimum and its rate. Under one token it keeps 4 significant digits, as the
 * two fee figures do: "0.01 WETH" for $15 was off by a third, and "0.0067 WETH" is what the wallet receives. One token
 * and above reads as every balance.
 */
export function formatQuoteAmount(value: number): string {
  const abs = Math.abs(value)
  if (!(abs >= 0.005 && abs < 1)) return formatTokenAmount(value)
  const significant = Number(abs.toPrecision(4))
  if (significant >= 1) return formatTokenAmount(value)
  return `${value < 0 ? "-" : ""}${formatNumber(significant, { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`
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

/** A fee discount in basis points, in the viewer's digits: "10", "0.2" ("0,2" in German), up to a tenth of a tenth. */
export function formatBpsValue(value: number): string {
  return formatNumber(Number.isFinite(value) ? value : 0, { maximumFractionDigits: 2 })
}

/** Reward points: whole points with the viewer's thousands separators ("1,000"; German "1.000"). */
export function formatPointsValue(value: number): string {
  return formatNumber(Number.isFinite(value) ? Math.round(value) : 0, { maximumFractionDigits: 0 })
}

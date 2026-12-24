import type { CurrencyCode } from "@/app/components/display-preferences"
import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveLocale, getCompactNumbers } from "@/app/lib/currency/active-rate"
import { currencySymbolFor, exchangeRateFor, ZERO_DECIMAL_CURRENCIES } from "@/app/lib/currency/rates"

const numberFormatters = new Map<string, Intl.NumberFormat>()
const MAX_NUMBER_FORMATTERS = 64

/** A span of time in one short unit, in the viewer's language: "57m", "1h", "9d"; "57min", "9j" in French. */
export function formatShortUnit(value: number, unit: "second" | "minute" | "hour" | "day" | "week"): string {
  return formatNumber(value, { style: "unit", unit, unitDisplay: "narrow" })
}

/**
 * Format the NUMBER part with the viewer's active locale (grouping + decimal separators) via
 * Intl.NumberFormat, instead of a hardcoded "en-US". The custom currency symbol is applied
 * separately by the callers, so this fixes locale-correct grouping (incl. Indian lakh grouping)
 * without changing the app's deliberate symbols. Defaults to en-US, so SSR/tests are unchanged.
 */
export function formatNumber(value: number, options: Intl.NumberFormatOptions): string {
  const locale = getActiveLocale()
  const key = `${locale}:${JSON.stringify(options)}`
  let formatter = numberFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, options)
    if (numberFormatters.size >= MAX_NUMBER_FORMATTERS) {
      const oldest = numberFormatters.keys().next().value
      if (oldest !== undefined) numberFormatters.delete(oldest)
    }
    numberFormatters.set(key, formatter)
  }
  return formatter.format(value)
}

export type CurrencyContext = {
  currency: CurrencyCode
  /** Units of `currency` per 1 USD. */
  rate: number
  symbol: string
}

export function currencyContext(currency: CurrencyCode, rateOverride?: number): CurrencyContext {
  return {
    currency,
    rate: rateOverride && rateOverride > 0 ? rateOverride : exchangeRateFor(currency),
    symbol: currencySymbolFor(currency),
  }
}

/** Convert a USD value into the active currency. */
export function convertFromUsd(usd: number, ctx: CurrencyContext): number {
  return usd * ctx.rate
}

/** Compact currency formatting (e.g. $1.60M / ¥11.50M / €1.50M) from a USD value. */
export function formatCompactCurrency(usd: number, ctx: CurrencyContext): string {
  if (!Number.isFinite(usd)) return "—"
  const value = convertFromUsd(usd, ctx)
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  // Two decimals, as compact token amounts ("68.06M GHO / $68.06M", never "$68.1M" beside it; 23 Dec review).
  const mantissa = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const unit = getCompactNumbers() ? compactUnit(abs, 2) : null
  if (unit) return `${sign}${ctx.symbol}${mantissa(abs / unit.divisor)}${unit.suffix}`
  // An amount that is not shortened always shows cents for decimal currencies ("$910.34", "$1,234,567.00"; JPY/KRW/etc.
  // drop them), the same rule as formatCompactUsd/formatUsdExact.
  const decimals = ZERO_DECIMAL_CURRENCIES.has(ctx.currency) ? 0 : 2
  // Zero reads "$0.00" like every other dollar amount, never a bare "$0" (22 Dec review).
  if (Number(abs.toFixed(decimals)) === 0) return `${ctx.symbol}${formatNumber(0, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`
  return `${sign}${ctx.symbol}${formatNumber(abs, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`
}

/**
 * Token-denominated quantity with its symbol, e.g. "29.46M frxUSD". Used for the
 * primary line of a two-number table cell (the matching USD value sits below it),
 * mirroring the Lend table's TOTAL DEPOSITS / AVAILABLE columns.
 */
export function formatTokenQuantity(value: number, symbol: string): string {
  if (!Number.isFinite(value)) return `— ${symbol}`
  const twoDp = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (value > 0 && value < 0.005) return `<${twoDp(0.01)} ${symbol}`
  // Two decimals, as every token amount ("11,714.10 USDC", never "11,714.1 USDC").
  if (!getCompactNumbers()) return `${twoDp(value)} ${symbol}`
  const unit = compactUnit(value, 2)
  if (unit) return `${twoDp(value / unit.divisor)}${unit.suffix} ${symbol}`
  return `${twoDp(value)} ${symbol}`
}

/**
 * A short token quantity for a narrow column: two decimals as every token amount, compact from 1,000 ("25.00K USDC",
 * "5.20K EURC", "1.24 WETH"; 22 Dec review: "5.199K EURC" and "0.1182 WBTC").
 */
export function formatTokenQuantityShort(value: number, symbol: string): string {
  if (!Number.isFinite(value)) return `— ${symbol}`
  const twoDp = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (value > 0 && value < 0.005) return `<${twoDp(0.01)} ${symbol}`
  // The app's own K/M/B, never Intl's "5,198 k" beside "71,45K" (run 7, French): only the digits follow the locale.
  const unit = compactUnit(Math.abs(value), 2)
  if (unit) return `${twoDp(value / unit.divisor)}${unit.suffix} ${symbol}`
  return `${twoDp(value)} ${symbol}`
}

/**
 * Token quantity for the Activity feed. The executed token amount is not persisted — the durable
 * transaction records only USD — so the amount shown here is reconstructed as `amountUsd / price`.
 * Its low-order digits are oracle-drift noise, not real precision (a 100 USDC supply reconstructs
 * to 100.0035). Round to a magnitude-appropriate scale so a round-number action reads cleanly
 * ("100 USDC", "1 GHO") while a genuinely fractional balance stays legible ("0.4932 cbBTC").
 */
export function formatActivityTokenAmount(amount: number, symbol: string): string {
  if (!Number.isFinite(amount)) return `0.00 ${symbol}`
  // Two decimals, as every token amount ("12,513.00 GHO", "7.04 ETH"); a dust amount keeps 4 significant digits.
  const abs = Math.abs(amount)
  // The amount is rebuilt from the transaction's USD value, so its low digits are price-drift noise: below 1,000
  // units it keeps 3 significant figures, above it the whole units ("100.0135 USDC" reads "100.00 USDC").
  const clean = abs >= 1_000 ? Math.round(abs) : Number(abs.toPrecision(3))
  const body = abs > 0 && abs < 0.005 ? formatNumber(Number(abs.toPrecision(4)), { maximumFractionDigits: 6 }) : formatNumber(clean, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${amount < 0 ? "-" : ""}${body} ${symbol}`
}

/** Exact currency formatting from a USD value, with currency-appropriate decimals. */
export function formatExactCurrency(usd: number, ctx: CurrencyContext): string {
  if (!Number.isFinite(usd)) return "—"
  const value = convertFromUsd(usd, ctx)
  const decimals = ZERO_DECIMAL_CURRENCIES.has(ctx.currency) ? 0 : 2
  return `${value < 0 ? "-" : ""}${ctx.symbol}${formatNumber(Math.abs(value), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`
}

/**
 * A USD value in the active currency with a fixed number of decimals (none for zero-decimal currencies), e.g. a live
 * counter that ticks in its fourth decimal.
 */
export function formatFixedCurrency(usd: number, ctx: CurrencyContext, fractionDigits: number): string {
  if (!Number.isFinite(usd)) return "—"
  const value = convertFromUsd(usd, ctx)
  const digits = ZERO_DECIMAL_CURRENCIES.has(ctx.currency) ? 0 : fractionDigits
  return `${value < 0 ? "-" : ""}${ctx.symbol}${formatNumber(Math.abs(value), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`
}

/**
 * Per-unit price with adaptive precision, so `amount × displayed price` reconciles with the
 * displayed value instead of rounding a near-$1 token to a flat "$1.00" (13,349.72 USDC @ "$1.00"
 * would read "$13,343.63"). Large prices keep two decimals (unchanged for blue-chips), mid prices
 * show up to four, and sub-$1 prices up to six — capped so nothing runs long, and never fewer than
 * the currency's usual decimals.
 */
export function formatPriceCurrency(usd: number, ctx: CurrencyContext): string {
  if (!Number.isFinite(usd)) return "—"
  const value = convertFromUsd(usd, ctx)
  const abs = Math.abs(value)
  const minDecimals = ZERO_DECIMAL_CURRENCIES.has(ctx.currency) ? 0 : 2
  const maxDecimals = ZERO_DECIMAL_CURRENCIES.has(ctx.currency) ? 0 : abs >= 100 ? 2 : abs >= 1 ? 4 : 6
  return `${value < 0 ? "-" : ""}${ctx.symbol}${formatNumber(abs, {
    minimumFractionDigits: Math.min(minDecimals, maxDecimals),
    maximumFractionDigits: maxDecimals,
  })}`
}

// One en-US number inside a label: grouped ("1,234,567") or plain digits with no leading zero, and an optional
// fraction. Not part of a longer run of digits, letters or separators, and not beside a space-grouped digit, so
// "78,1" and "5\u202f000" (already French), "0x1a2b" and "USDC2" are left alone.
const EN_US_NUMBER =
  /(?<![\d.,\p{L}]|\d[\u00a0\u202f])(\d{1,3}(?:,\d{3})+|0|[1-9]\d*)(?:\.(\d+))?(?![\d.,]*\d|[\u00a0\u202f]\d)/gu

/**
 * A label a Server Component built ("$78.1K", "0.49%", "29.46M USDC", "1.5–3.2%") in the viewer's digits ("$78,1K",
 * "0,49%"). The server formats before it knows who is reading, always in en-US; the page's client entry passes each
 * such label through here once. Only the digits change: the symbol, the K/M/B and the words stay as written, and so
 * does the number of decimals.
 *
 * Only for labels straight from the server: a label built in the browser is already in the viewer's digits, and
 * reading "1.234" (German for 1,234) as English would change its value.
 */
export function localizeFigureLabel(label: string): string {
  const locale = getActiveLocale()
  if (locale.startsWith("en")) return label
  // "1.689" in a language that groups with a dot is already its digits (1,689 points), never 1.689: left as written.
  const dotGroups = formatNumber(1_000_000, { useGrouping: true }).includes(".")
  return label.replace(EN_US_NUMBER, (token: string, whole: string, fraction: string | undefined, at: number) => {
    // A dollar price is always the server's own ("$7.911"): left as written, German read it as 7,911 dollars.
    const price = label[at - 1] === "$"
    if (dotGroups && !price && fraction?.length === 3 && !whole.includes(",") && whole !== "0" && whole.length <= 3) return token
    const digits = whole.replace(/,/g, "")
    const decimals = fraction?.length ?? 0
    // Past what a double holds exactly, or what Intl accepts, the token is left as written.
    if (digits.length > 15 || decimals > 20) return token
    return formatNumber(Number(`${digits}.${fraction ?? "0"}`), {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: whole.includes(","),
    })
  })
}

// A compact USD amount as produced by formatCompactUsd/formatCompactCurrency:
// optional sign, "$", digits (with optional thousands separators / decimals),
// and an optional B/M/K suffix. Anything else (percentages, plain text, prices
// with cents) is left untouched.
const COMPACT_USD_RE = /^(<?)(-?)\$([\d,]+(?:\.\d+)?)([BMK]?)$/

/**
 * Re-denominate an already-formatted compact USD string (e.g. "$312.4M") into the
 * active currency. Detail surfaces bake their quick-stat values as USD strings at
 * build time; this lets the shared switcher convert them on the client without
 * threading raw numbers through every producer. Non-USD or non-money strings pass
 * through unchanged.
 */
export function redenominateCompactUsd(value: string, ctx: CurrencyContext): string {
  if (ctx.currency === "USD") return value
  const match = COMPACT_USD_RE.exec(value.trim())
  if (!match) return value
  const [, lessThan, sign, digits, suffix] = match
  if (lessThan) {
    return `<${ctx.symbol}${ZERO_DECIMAL_CURRENCIES.has(ctx.currency) ? "1" : formatNumber(0.01, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
  const multiplier = suffix === "B" ? 1_000_000_000 : suffix === "M" ? 1_000_000 : suffix === "K" ? 1_000 : 1
  const usd = Number(digits.replace(/,/g, "")) * multiplier
  if (!Number.isFinite(usd)) return value
  const signed = sign === "-" ? -usd : usd
  // Suffixed magnitudes stay compact; a plain sub-thousand amount (e.g. a token
  // price "$883.74") keeps its decimals so it matches the live tooltip/axis.
  if (suffix) return formatCompactCurrency(signed, ctx)
  // A price quoted past the cents keeps that precision in every currency, as the oracle card and the lists.
  return (digits.split(".")[1]?.length ?? 0) > 2 ? formatPriceCurrency(signed, ctx) : formatExactCurrency(signed, ctx)
}

/**
 * A compact USD label a Server Component built ("$78.1K"), for display: in the viewer's currency when it is not USD
 * (redenominateCompactUsd, which already writes the viewer's digits), else the same dollars in the viewer's digits
 * ("$78,1K"). Only for labels straight from the server, as localizeFigureLabel.
 */
export function serverCompactUsd(value: string, ctx: CurrencyContext): string {
  if (ctx.currency === "USD") return localizeFigureLabel(value)
  // A figure that is no dollar amount ("44.10%", "1.50×") still takes the viewer's digits.
  const money = redenominateCompactUsd(value, ctx)
  return money !== value ? money : localizeFigureLabel(value)
}

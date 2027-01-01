import type { CurrencyCode } from "@/app/components/display-preferences"
import { compactSuffixValue, compactUnit, usesIndianUnits } from "@/app/lib/compact-unit"
import { getActiveLocale, getCompactNumbers } from "@/app/lib/currency/active-rate"
import { isRtlLocale } from "@/app/lib/i18n/language-html-lang"
import { currencySymbolFor, exchangeRateFor, ZERO_DECIMAL_CURRENCIES } from "@/app/lib/currency/rates"
import { bidiFigure } from "@/app/lib/currency/locale-digits"

const numberFormatters = new Map<string, Intl.NumberFormat>()
const MAX_NUMBER_FORMATTERS = 64

/** A span of time in one short unit, in the viewer's language: "57m", "1h", "9d"; "57min", "9j" in French. */
export function formatShortUnit(value: number, unit: "second" | "minute" | "hour" | "day" | "week"): string {
  return formatNumber(value, { style: "unit", unit, unitDisplay: "narrow" })
}

/** Format the NUMBER part with the viewer's active locale (grouping + decimal separators) via Intl.NumberFormat, instead of a hardcoded "en-US". */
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

const intlDigits = new Map<string, number>()

/** A currency written with no minor unit (yen, won): the app's list, or Intl's own digits for the code. */
export function zeroDecimalCurrency(currency: CurrencyCode): boolean {
  if (ZERO_DECIMAL_CURRENCIES.has(currency)) return true
  let digits = intlDigits.get(currency)
  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2
    } catch {
      digits = 2
    }
    intlDigits.set(currency, digits)
  }
  return digits === 0
}

/** Below a hundredth, two decimals misstate an amount ("0.01" for 0.0058): it shows its own digits instead. */
export const DUST_AMOUNT_BELOW = 0.01

/** An amount under a hundredth: 4 significant digits, cut rather than rounded, so it never reads more than it is ("0.005799 ETH"). */
export function formatDustAmount(value: number, maxDecimals = 6): string {
  return formatNumber(value, {
    maximumFractionDigits: maxDecimals,
    maximumSignificantDigits: 4,
    roundingPriority: "lessPrecision",
    roundingMode: "trunc",
  } as Intl.NumberFormatOptions)
}

/** `value` cut to `digits` significant digits, as a number (0.0057999 → 0.005799). */
export function cutToSignificant(value: number, digits = 4): number {
  return Number(new Intl.NumberFormat("en-US", { maximumSignificantDigits: digits, roundingMode: "trunc", useGrouping: false } as Intl.NumberFormatOptions).format(value))
}

export type CurrencyContext = {
  currency: CurrencyCode
  /** Units of `currency` per 1 USD. */
  rate: number
  symbol: string
  /** The viewer's Compact numbers setting as the component read it; without it, the module's active value. */
  compactNumbers?: boolean
}

export function currencyContext(currency: CurrencyCode, rateOverride?: number): CurrencyContext {
  return {
    currency,
    rate: rateOverride && rateOverride > 0 ? rateOverride : exchangeRateFor(currency),
    symbol: currencySymbolFor(currency),
  }
}

export function convertFromUsd(usd: number, ctx: CurrencyContext): number {
  return usd * ctx.rate
}

export function formatCompactCurrency(usd: number, ctx: CurrencyContext): string {
  if (!Number.isFinite(usd)) return "—"
  const value = convertFromUsd(usd, ctx)
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  // Two decimals, as compact token amounts ("68.06M GHO / $68.06M", never "$68.1M" beside it).
  const mantissa = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const unit = (ctx.compactNumbers ?? getCompactNumbers()) ? compactUnit(abs, 2) : null
  if (unit) return `${sign}${ctx.symbol}${mantissa(abs / unit.divisor)}${unit.suffix}`
  // An amount that is not shortened always shows cents for decimal currencies ("$910.34", "$1,234,567.00"; JPY/KRW/etc. drop them), the same rule as formatCompactUsd/formatUsdExact.
  const decimals = zeroDecimalCurrency(ctx.currency) ? 0 : 2
  // Zero reads "$0.00" like every other dollar amount, never a bare "$0".
  if (Number(abs.toFixed(decimals)) === 0) return `${ctx.symbol}${formatNumber(0, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`
  return `${sign}${ctx.symbol}${formatNumber(abs, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`
}

/** A quantity under a hundredth in its own digits ("0.0058 ETH"), "<0.000001" below that; null for any other. */
function dustQuantity(value: number, symbol: string): string | null {
  const abs = Math.abs(value)
  if (!(abs > 0 && abs < DUST_AMOUNT_BELOW)) return null
  if (abs < 0.000001) return `${value < 0 ? ">-" : "<"}${formatNumber(0.000001, { minimumFractionDigits: 6, maximumFractionDigits: 6 })} ${symbol}`
  return `${formatDustAmount(value)} ${symbol}`
}

export function formatTokenQuantity(value: number, symbol: string, compactNumbers = getCompactNumbers()): string {
  if (!Number.isFinite(value)) return `— ${symbol}`
  const twoDp = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const dust = dustQuantity(value, symbol)
  if (dust) return dust
  // Two decimals, as every token amount ("11,714.10 USDC", never "11,714.1 USDC").
  if (!compactNumbers) return `${twoDp(value)} ${symbol}`
  const unit = compactUnit(value, 2)
  if (unit) return `${twoDp(value / unit.divisor)}${unit.suffix} ${symbol}`
  return `${twoDp(value)} ${symbol}`
}

/** A short token quantity for a narrow column: two decimals as every token amount, compact from 1,000 ("25.00K USDC", "5.20K EURC", "1.24 WETH"; it showed "5.199K EURC" and "0.1182 WBTC"). */
export function formatTokenQuantityShort(value: number, symbol: string): string {
  if (!Number.isFinite(value)) return `— ${symbol}`
  const twoDp = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const dust = dustQuantity(value, symbol)
  if (dust) return dust
  // The app's own K/M/B, never Intl's "5,198 k" beside "71,45K" (French): only the digits follow the locale.
  const unit = compactUnit(Math.abs(value), 2)
  if (unit) return `${twoDp(value / unit.divisor)}${unit.suffix} ${symbol}`
  return `${twoDp(value)} ${symbol}`
}

/** Token quantity for the Activity feed. Its low-order digits are oracle-drift noise, not real precision (a 100 USDC supply reconstructs to 100.0035). */
export function formatActivityTokenAmount(amount: number, symbol: string): string {
  if (!Number.isFinite(amount)) return `0.00 ${symbol}`
  // Two decimals, as every token amount ("12,513.00 GHO", "7.04 ETH"); a dust amount keeps 4 significant digits.
  const abs = Math.abs(amount)
  // The amount is rebuilt from the transaction's USD value, so its low digits are price-drift noise: below 1,000 units it keeps 3 significant figures, above it the whole units ("100.0135 USDC" reads "100.00 USDC").
  const clean = abs >= 1_000 ? Math.round(abs) : Number(abs.toPrecision(3))
  const body = abs > 0 && abs < DUST_AMOUNT_BELOW ? formatDustAmount(abs) : formatNumber(clean, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${amount < 0 ? "-" : ""}${body} ${symbol}`
}

/** Exact currency formatting from a USD value, with currency-appropriate decimals. */
export function formatExactCurrency(usd: number, ctx: CurrencyContext): string {
  if (!Number.isFinite(usd)) return "—"
  const value = convertFromUsd(usd, ctx)
  const decimals = zeroDecimalCurrency(ctx.currency) ? 0 : 2
  return `${value < 0 ? "-" : ""}${ctx.symbol}${formatNumber(Math.abs(value), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`
}

/** A USD value in the active currency with a fixed number of decimals (none for zero-decimal currencies), e.g. a live counter that ticks in its fourth decimal. */
export function formatFixedCurrency(usd: number, ctx: CurrencyContext, fractionDigits: number): string {
  if (!Number.isFinite(usd)) return "—"
  const value = convertFromUsd(usd, ctx)
  const digits = zeroDecimalCurrency(ctx.currency) ? 0 : fractionDigits
  return `${value < 0 ? "-" : ""}${ctx.symbol}${formatNumber(Math.abs(value), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`
}

/** Per-unit price with adaptive precision, so `amount × displayed price` reconciles with the displayed value instead of rounding a near-$1 token to a flat "$1.00" (13,349.72 USDC @ "$1.00" would read "$13,343.63"). A stablecoin just under $1 reads as one just over it ("$0.9993", "$1.0002"); six decimals only for a token worth under ten cents. */
export function formatPriceCurrency(usd: number, ctx: CurrencyContext): string {
  if (!Number.isFinite(usd)) return "—"
  const value = convertFromUsd(usd, ctx)
  const abs = Math.abs(value)
  // A currency with no minor unit reads whole from a thousand up ("¥7,960,846", never "¥7,960,846.43"); below it a unit
  // price keeps the decimals that tell a stablecoin off its peg ("¥149.94").
  const whole = abs >= 1_000 && zeroDecimalCurrency(ctx.currency)
  return `${value < 0 ? "-" : ""}${ctx.symbol}${formatNumber(abs, {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : abs >= 100 ? 2 : abs >= 0.1 ? 4 : 6,
  })}`
}

// One en-US number inside a label: grouped ("1,234,567") or plain digits with no leading zero, and an optional fraction.
const EN_US_NUMBER =
  /(?<![\d.,\p{L}]|\d[\u00a0\u202f])(\d{1,3}(?:,\d{3})+|0|[1-9]\d*)(?:\.(\d+))?(?![\d.,]*\d|[\u00a0\u202f]\d)/gu

// A label that is one figure alone ("3.42×", "+0.39%"), which a right-to-left page holds left to right; never a phrase around a figure.
const LONE_FIGURE = /^[+\-−<>~≈]?\$?[\p{Nd}.,٫٬\u00a0\u202f]*\p{Nd}[KMB%×x]?$/u

/** Only the digits change: the symbol, the K/M/B and the words stay as written, and so does the number of decimals. */
export function localizeFigureLabel(label: string): string {
  const locale = getActiveLocale()
  if (locale.startsWith("en")) return label
  if (usesIndianUnits(locale)) label = inIndianUnits(label)
  if (isRtlLocale(locale)) {
    const figure = localizeDigits(label)
    return LONE_FIGURE.test(figure) ? bidiFigure(figure, locale) : figure
  }
  return localizeDigits(label)
}

// A compact en-US figure built on the server: "$1.06M", "68.06M GHO", "$45.2K". A dollar sign or decimals, so a "1M" range pill is never one.
const EN_COMPACT_FIGURE = /(?<![\d.,\p{L}])(\$?)(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?([KMBT])(?![\p{L}\d])/gu

/** "$1.06M" as Hindi and Bengali count it, "$10.60L": the same number of decimals, in lakhs and crores. */
function inIndianUnits(label: string): string {
  return label.replace(EN_COMPACT_FIGURE, (token: string, dollar: string, whole: string, fraction: string | undefined, suffix: string) => {
    if (!dollar && fraction === undefined) return token
    const decimals = fraction?.length ?? 0
    const value = Number(`${whole.replace(/,/g, "")}.${fraction ?? "0"}`) * compactSuffixValue(suffix)
    const unit = compactUnit(value, decimals)
    if (!Number.isFinite(value) || !unit) return token
    return `${dollar}${(value / unit.divisor).toFixed(decimals)}${unit.suffix}`
  })
}

function localizeDigits(label: string): string {
  // "1.689" in a language that groups with a dot is already its digits (1,689 points), never 1.689: left as written.
  const dotGroups = formatNumber(1_000_000, { useGrouping: true }).includes(".")
  return label.replace(EN_US_NUMBER, (token: string, whole: string, fraction: string | undefined, at: number) => {
    const price = label[at - 1] === "$"
    if (dotGroups && !price && fraction?.length === 3 && !whole.includes(",") && whole !== "0" && whole.length <= 3) return token
    const digits = whole.replace(/,/g, "")
    const decimals = fraction?.length ?? 0
    if (digits.length > 15 || decimals > 20) return token
    return formatNumber(Number(`${digits}.${fraction ?? "0"}`), {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: whole.includes(","),
    })
  })
}

// A compact USD amount as produced by formatCompactUsd/formatCompactCurrency: optional sign, "$", digits (with optional thousands separators / decimals), and an optional B/M/K (or L/Cr) suffix.
const COMPACT_USD_RE = /^(<?)(-?)\$([\d,]+(?:\.\d+)?)(Cr|[BMKL]?)$/

export function redenominateCompactUsd(value: string, ctx: CurrencyContext): string {
  if (ctx.currency === "USD") return value
  const match = COMPACT_USD_RE.exec(value.trim())
  if (!match) return value
  const [, lessThan, sign, digits, suffix] = match
  if (lessThan) {
    return `<${ctx.symbol}${zeroDecimalCurrency(ctx.currency) ? "1" : formatNumber(0.01, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
  const usd = Number(digits.replace(/,/g, "")) * compactSuffixValue(suffix)
  if (!Number.isFinite(usd)) return value
  const signed = sign === "-" ? -usd : usd
  // Suffixed magnitudes stay compact; a plain sub-thousand amount (e.g. a token price "$883.74") keeps its decimals so it matches the live tooltip/axis.
  if (suffix) return formatCompactCurrency(signed, ctx)
  // A price quoted past the cents keeps that precision in every currency, as the oracle card and the lists.
  return (digits.split(".")[1]?.length ?? 0) > 2 ? formatPriceCurrency(signed, ctx) : formatExactCurrency(signed, ctx)
}

export function serverCompactUsd(value: string, ctx: CurrencyContext): string {
  if (ctx.currency === "USD") return localizeFigureLabel(value)
  const money = redenominateCompactUsd(value, ctx)
  return money !== value ? money : localizeFigureLabel(value)
}

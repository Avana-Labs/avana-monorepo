import type { CurrencyCode } from "@sandbox/app/components/display-preferences"
import { getActiveLocale } from "@sandbox/app/lib/currency/active-rate"
import { ZERO_DECIMAL_CURRENCIES } from "@sandbox/app/lib/currency/rates"

/**
 * Format the NUMBER part with the viewer's active locale (grouping + decimal separators) via
 * Intl.NumberFormat, instead of a hardcoded "en-US". The custom currency symbol is applied
 * separately by the callers, so this fixes locale-correct grouping (incl. Indian lakh grouping)
 * without changing the app's deliberate symbols. Defaults to en-US, so SSR/tests are unchanged.
 */
function formatNumber(value: number, options: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(getActiveLocale(), options).format(value)
}

export type CurrencyContext = {
  currency: CurrencyCode
  /** Units of `currency` per 1 USD. */
  rate: number
  symbol: string
}

/** Convert a USD value into the active currency. */
export function convertFromUsd(usd: number, ctx: CurrencyContext): number {
  return usd * ctx.rate
}

/** Compact currency formatting (e.g. $1.6M / ¥11.5M / €1.5M) from a USD value. */
export function formatCompactCurrency(usd: number, ctx: CurrencyContext): string {
  const value = convertFromUsd(usd, ctx)
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  const mantissa = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (abs >= 1_000_000_000) return `${sign}${ctx.symbol}${mantissa(abs / 1_000_000_000)}B`
  if (abs >= 1_000_000) return `${sign}${ctx.symbol}${mantissa(abs / 1_000_000)}M`
  if (abs >= 1_000) return `${sign}${ctx.symbol}${mantissa(abs / 1_000)}K`
  // Sub-$1000 shows the plain amount; keep cents for decimal currencies (JPY/KRW/etc. drop
  // them). The old ternary returned 0 in BOTH branches, rounding e.g. $500.50 to "$501".
  const decimals = ZERO_DECIMAL_CURRENCIES.has(ctx.currency) ? 0 : 2
  return `${sign}${ctx.symbol}${formatNumber(abs, { maximumFractionDigits: decimals })}`
}

/**
 * Token-denominated quantity with its symbol, e.g. "29.46M frxUSD". Used for the
 * primary line of a two-number table cell (the matching USD value sits below it),
 * mirroring the Lend table's TOTAL DEPOSITS / AVAILABLE columns.
 */
export function formatTokenQuantity(value: number, symbol: string): string {
  if (!Number.isFinite(value)) return `— ${symbol}`
  if (value > 0 && value < 0.01) return `<0.01 ${symbol}`
  const twoDp = (n: number) => formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (value >= 1_000_000) return `${twoDp(value / 1_000_000)}M ${symbol}`
  if (value >= 1_000) return `${twoDp(value / 1_000)}K ${symbol}`
  return `${formatNumber(value, { maximumFractionDigits: 2 })} ${symbol}`
}

/**
 * Token quantity for the Activity feed. The executed token amount is not persisted — the durable
 * transaction records only USD — so the amount shown here is reconstructed as `amountUsd / price`.
 * Its low-order digits are oracle-drift noise, not real precision (a 100 USDC supply reconstructs
 * to 100.0035). Round to a magnitude-appropriate scale so a round-number action reads cleanly
 * ("100 USDC", "1 GHO") while a genuinely fractional balance stays legible ("0.4932 cbBTC").
 */
export function formatActivityTokenAmount(amount: number, symbol: string): string {
  if (!Number.isFinite(amount)) return `0 ${symbol}`
  const abs = Math.abs(amount)
  // The executed token amount is reconstructed from the transaction's USD value, so its low-order
  // digits are oracle-drift noise (~1% relative), not real precision. Below 1,000 units round to 3
  // significant figures — enough to hide that noise, so a round-number action reads cleanly
  // ("100.0135 USDC" → "100", "50.01 USDC" → "50", "1.0004 GHO" → "1") while a fractional balance
  // stays legible ("0.492 cbBTC"). At/above 1,000 units keep the integer so a large deposit still
  // reads naturally ("12,513 GHO") instead of collapsing to 3 figures.
  const rounded =
    abs >= 1_000
      ? formatNumber(amount, { maximumFractionDigits: 0 })
      : formatNumber(amount, { maximumSignificantDigits: 3 })
  return `${rounded} ${symbol}`
}

/** Exact currency formatting from a USD value, with currency-appropriate decimals. */
export function formatExactCurrency(usd: number, ctx: CurrencyContext): string {
  const value = convertFromUsd(usd, ctx)
  const decimals = ZERO_DECIMAL_CURRENCIES.has(ctx.currency) ? 0 : 2
  return `${value < 0 ? "-" : ""}${ctx.symbol}${formatNumber(Math.abs(value), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`
}

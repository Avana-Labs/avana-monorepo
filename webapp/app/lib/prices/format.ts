/**
 * Shared formatting for the real token-price oracle (Convex `tokenPrices`, sourced
 * from DefiLlama). Used server-side (asset detail "Price") and client-side (the
 * borrow-list price-under-logos). Pure — no React, no server-only imports.
 */

/** Normalize a token symbol to the oracle's key (lowercase base id, e.g. "WETH" → "weth"). */
export function priceKey(symbol: string): string {
  return symbol.trim().toLowerCase()
}

/**
 * Format a USD token price: "$1,612.87", "$1.0854", "$0.998999". The same precision as the market tables'
 * per-unit price (`formatPriceCurrency`: 2 decimals from $100, up to 4 from $1, up to 6 below), so a detail
 * page's Price reads the same figure as its table row.
 */
export function formatTokenPrice(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—"
  const maximumFractionDigits = value >= 100 ? 2 : value >= 1 ? 4 : 6
  // Locale MUST be pinned to en-US: the currency switcher (redenominateCompactUsd) only parses
  // en-US grouping, so a locale-derived "$1.612,87" silently stays in USD.
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits })}`
}

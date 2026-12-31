export function formatOraclePrice(value: number): string {
  if (!Number.isFinite(value)) return "—"
  // Force en-US grouping: the currency switcher's redenomination regex parses this en-US format, so a locale-dependent grouping (e.g.
  if (value >= 100) return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  if (value >= 0.1) return `$${value.toFixed(4)}`
  return `$${value.toFixed(6)}`
}

/** Pair spot rate WITHOUT a currency symbol — the base leg priced in the quote leg's own units (callers append the quote symbol, e.g. */
export function formatPairRate(rate: number): string {
  if (!Number.isFinite(rate)) return "—"
  if (rate >= 1) return rate.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return rate.toFixed(6)
}

/** A pool's pair price the way people quote it: one unit of the dearer token in the cheaper one, so a USDC / WBTC pool reads "1 WBTC = 89,000.00 USDC" rather than "0.000011 WBTC". */
export function humanPairRate(
  price0: number,
  price1: number,
  symbol0: string,
  symbol1: string,
): { base: string; quote: string; rate: number; baseUsd: number; label: string } | null {
  if (!(price0 > 0) || !(price1 > 0) || !Number.isFinite(price0) || !Number.isFinite(price1)) return null
  const flip = price0 < price1
  const [base, quote, baseUsd, quoteUsd] = flip
    ? [symbol1, symbol0, price1, price0]
    : [symbol0, symbol1, price0, price1]
  const rate = baseUsd / quoteUsd
  return { base, quote, rate, baseUsd, label: `1 ${base} = ${formatPairRate(rate)} ${quote}` }
}

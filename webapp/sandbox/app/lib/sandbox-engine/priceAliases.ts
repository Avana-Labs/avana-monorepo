/**
 * Tokens the Sandbox prices as another token, one for one (lowercase symbol → the symbol it is priced as): WETH is
 * ETH. The price provider quotes the WETH contract and ETH as two coins a little apart, so one asset showed two
 * prices, and a balance of each its own P/L. Pure (no runtime imports): the engine's price table, the server price
 * seed and the market snapshot all read it.
 */
export const PRICE_ALIASES: ReadonlyMap<string, string> = new Map([["weth", "eth"]])

/** The symbol whose quote prices `symbol` (lowercase): the token it is an alias of, else itself. */
export function priceSourceSymbol(symbol: string): string {
  const key = symbol.trim().toLowerCase()
  return PRICE_ALIASES.get(key) ?? key
}

/**
 * Quote rows with every alias quoted as its target: an alias's own row is dropped, and a copy of its target's row
 * stands in under the alias's symbol. Rows without the target leave the alias out, so a stored alias keeps the
 * target's last quote rather than drifting back to its own.
 */
export function aliasPriceRows<Row extends { symbol: string }>(rows: readonly Row[]): Row[] {
  const out: Row[] = []
  for (const row of rows) {
    const symbol = row.symbol.trim().toLowerCase()
    if (PRICE_ALIASES.has(symbol)) continue
    out.push(row)
    for (const [alias, target] of PRICE_ALIASES) if (target === symbol) out.push({ ...row, symbol: alias })
  }
  return out
}

/** A price map keyed by lowercase symbol, with every alias priced as its target wherever the map prices the target. */
export function withPriceAliases(prices: Readonly<Record<string, number>>): Record<string, number> {
  const out = { ...prices }
  for (const [alias, target] of PRICE_ALIASES) {
    const price = prices[target]
    if (price !== undefined) out[alias] = price
  }
  return out
}

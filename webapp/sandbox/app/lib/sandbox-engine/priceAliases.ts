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
 * Tokens Aave's oracle prices at a fixed answer (lowercase symbol → USD): GHO at $1 (Aave's fixed GHO price source;
 * contracts/script/deploy/local/FixedPriceSource.sol on the test networks). The Sandbox values them at that price, as
 * Aave does, not at their market quote: GHO's oracle card read $1.00 while the pages priced it $0.999042 and 5,000 GHO
 * staked read $4,995 (23 Dec QA).
 */
export const FIXED_PRICES_USD: ReadonlyMap<string, number> = new Map([["gho", 1]])

/** A quote row at its token's fixed price, where it has one. */
function atFixedPrice<Row extends { symbol: string }>(row: Row): Row {
  const fixed = FIXED_PRICES_USD.get(row.symbol.trim().toLowerCase())
  return fixed !== undefined && typeof (row as { priceUsd?: unknown }).priceUsd === "number" ? { ...row, priceUsd: fixed } : row
}

/**
 * Quote rows with every alias quoted as its target: an alias's own row is dropped, and a copy of its target's row
 * stands in under the alias's symbol. Rows without the target leave the alias out, so a stored alias keeps the
 * target's last quote rather than drifting back to its own. A token on a fixed price source is quoted at it.
 */
export function aliasPriceRows<Row extends { symbol: string }>(rows: readonly Row[]): Row[] {
  const out: Row[] = []
  for (const quote of rows) {
    const row = atFixedPrice(quote)
    const symbol = row.symbol.trim().toLowerCase()
    if (PRICE_ALIASES.has(symbol)) continue
    out.push(row)
    for (const [alias, target] of PRICE_ALIASES) if (target === symbol) out.push({ ...row, symbol: alias })
  }
  return out
}

/**
 * A price map keyed by lowercase symbol, with every alias priced as its target wherever the map prices the target, and
 * every token on a fixed price source at that price.
 */
export function withPriceAliases(prices: Readonly<Record<string, number>>): Record<string, number> {
  const out = { ...prices }
  for (const [alias, target] of PRICE_ALIASES) {
    const price = prices[target]
    if (price !== undefined) out[alias] = price
  }
  for (const [symbol, price] of FIXED_PRICES_USD) if (out[symbol] !== undefined) out[symbol] = price
  return out
}

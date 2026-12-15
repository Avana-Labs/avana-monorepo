/** Route id of a Lend market for a token symbol, when no services/convex slug is at hand. */
export function resolveLendMarketId(symbol: string) {
  return symbol.toLowerCase().replace(/[^a-z0-9]/g, "")
}

/**
 * The Lend market a link names (`?market=` or `?asset=`): its services/convex slug (`chain-31337-core-usdc`), else
 * the one market whose token symbol it names (`?market=usdc`, as the Dashboard's Earn rows link). Undefined when it
 * names no market, or a symbol that two Hubs lend, so the page opens the picker instead.
 */
export function resolveRequestedLendMarketId(
  markets: Readonly<Record<string, { asset: { symbol: string } }>>,
  requested: string | undefined,
): string | undefined {
  if (!requested) return undefined
  if (markets[requested]) return requested
  // Ask AI may name a market by symbol, or by a scoped id such as "hub:gho" (#37): try the whole id, then each part.
  const ids = Object.keys(markets)
  for (const candidate of [requested, ...requested.split(/-|:|\//)]) {
    const wanted = resolveLendMarketId(candidate)
    const matches = ids.filter((id) => resolveLendMarketId(markets[id]!.asset.symbol) === wanted)
    if (matches.length === 1) return matches[0]
    if (matches.length > 1) return undefined
  }
  return undefined
}

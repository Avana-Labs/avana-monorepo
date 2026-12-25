export function resolveLendMarketId(symbol: string) {
  return symbol.toLowerCase().replace(/[^a-z0-9]/g, "")
}

export function resolveRequestedLendMarketId(
  markets: Readonly<Record<string, { asset: { symbol: string } }>>,
  requested: string | undefined,
): string | undefined {
  if (!requested) return undefined
  if (markets[requested]) return requested
  const ids = Object.keys(markets)
  for (const candidate of [requested, ...requested.split(/-|:|\//)]) {
    const wanted = resolveLendMarketId(candidate)
    const matches = ids.filter((id) => resolveLendMarketId(markets[id]!.asset.symbol) === wanted)
    if (matches.length === 1) return matches[0]
    if (matches.length > 1) return undefined
  }
  return undefined
}

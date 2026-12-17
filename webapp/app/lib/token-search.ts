/**
 * Token search for the pickers: an exact symbol first, then symbols that start with the query, then the rest.
 * A plain "contains" put Tether USD (t-ETH-er) above ETH for "eth", so Enter picked USDT.
 * Returns -1 when the token does not match.
 */
export function tokenSearchRank(symbol: string, name: string, needle: string): number {
  const s = symbol.toLowerCase()
  const n = name.toLowerCase()
  if (s === needle) return 0
  if (s.startsWith(needle)) return 1
  if (n.split(/[\s/()-]+/).some((word) => word.startsWith(needle))) return 2
  if (s.includes(needle)) return 3
  if (n.includes(needle)) return 4
  return -1
}

/** The tokens that match `query`, best match first (ties keep their order). All tokens when the query is empty. */
export function searchTokens<T>(tokens: readonly T[], query: string, fields: (token: T) => { symbol: string; name: string }): T[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...tokens]
  return tokens
    .map((token, index) => {
      const { symbol, name } = fields(token)
      return { token, index, rank: tokenSearchRank(symbol, name, needle) }
    })
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.token)
}

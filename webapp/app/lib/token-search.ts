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

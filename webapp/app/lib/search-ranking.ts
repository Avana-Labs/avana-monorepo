type RankableResult = {
  title: string
  subtitle: string
  eyebrow: string
  keywords: string
  /** An asset's own ticker, for an asset result. */
  symbol?: string
  /** An asset's token address (lowercase), for an asset result. */
  address?: string
  /** The list it comes from: "lend" (Earn) is where a token's own page is. */
  tab?: string
}

/** A query that is exactly an asset's ticker ("usdc") finds that asset first, above every market that holds it. */
const EXACT_ASSET = 1_000
/** The token's Earn page leads its Borrow rows: "gho" opens Earn GHO, not one Spoke's Borrow GHO. */
const EXACT_EARN = 500

const scoreField = (field: string, query: string): number => {
  const value = field.toLowerCase()
  if (!value.includes(query)) return 0
  if (value === query) return 100
  if (value.startsWith(query)) return 60
  if (new RegExp(`\\b${escapeRegExp(query)}`, "i").test(value)) return 40
  return 15
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const scoreAll = (result: RankableResult, query: string): number =>
  scoreField(result.title, query) * 4 +
  scoreField(result.eyebrow, query) * 2 +
  scoreField(result.subtitle, query) * 2 +
  scoreField(result.keywords, query)

export function scoreResult(result: RankableResult, normalizedQuery: string): number {
  const query = normalizedQuery.trim().toLowerCase()
  if (!query) return 0
  // A pasted address, whole or its start ("0x8568"), names its token as the ticker does.
  const address = /^0x[0-9a-f]{4,40}$/.test(query) && result.address?.toLowerCase().startsWith(query)
  const exact = (result.symbol && result.symbol.toLowerCase() === query) || address
  if (exact) return EXACT_ASSET + (result.tab === "lend" ? EXACT_EARN : 0) + scoreAll(result, query)
  const words = query.split(/[\s/,+]+/).filter(Boolean)
  if (words.length <= 1) return scoreAll(result, words[0] ?? query)
  let total = 0
  for (const word of words) {
    const score = scoreAll(result, word)
    if (score === 0) return 0
    total += score
  }
  return total + scoreAll(result, query)
}

export function rankResults<T extends RankableResult>(results: readonly T[], rawQuery: string): T[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return [...results]

  return results
    .map((result, index) => ({ result, index, score: scoreResult(result, query) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.result)
}

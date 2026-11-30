export const MARKET_HISTORY_TAG = "public-market-history"

export type MarketHistoryScope = "pool" | "asset" | "lend"

export function marketHistoryTag(scope: MarketHistoryScope, slug: string) {
  return `${MARKET_HISTORY_TAG}:${scope}:${slug}`
}

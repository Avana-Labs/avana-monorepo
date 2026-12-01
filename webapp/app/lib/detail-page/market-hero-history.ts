import "server-only"
import { unstable_cache } from "next/cache"
import { api } from "@/convex/_generated/api"
import { scopedPublicConvexClient, type PublicReadClient } from "@/app/lib/convex/server-client"
import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import type { ChartFeed } from "@/app/components/charts"
import { MARKET_HISTORY_TAG, marketHistoryTag, type MarketHistoryScope } from "./market-cache-tags"
import { shareMarketRead } from "./shared-market-read"

type HeroFeeds = { heroFeed?: ChartFeed; heroBorrowedFeed?: ChartFeed; heroUtilizationFeed?: ChartFeed }
type Series = { points: ReadonlyArray<{ t: string; v: number }>; intradayPoints?: ReadonlyArray<{ t: string; v: number }> }

function feed(series: Series | null, format: "usdCompact" | "percent" = "usdCompact") {
  return buildHeroFeedFromConvexSeries(series?.points ?? [], format, series?.intradayPoints) ?? undefined
}

async function readHistory(client: PublicReadClient, scope: MarketHistoryScope, slug: string) {
  const args = { slug, range: "ALL" as const }
  if (scope === "lend") {
    const supply = await client.query(api.markets.getLendHeroSeries, { ...args, metric: "supply" })
    return { heroFeed: feed(supply) }
  }
  const [supplied, borrowed, utilization] = await (
    scope === "pool"
      ? Promise.all([
          client.query(api.markets.getPoolHeroSeries, { ...args, metric: "tvl" }),
          client.query(api.markets.getPoolHeroSeries, { ...args, metric: "borrowed" }),
          client.query(api.markets.getPoolHeroSeries, { ...args, metric: "utilization" }),
        ])
      : Promise.all([
          client.query(api.markets.getAssetHeroSeries, { ...args, metric: "supply" }),
          client.query(api.markets.getAssetHeroSeries, { ...args, metric: "borrow" }),
          client.query(api.markets.getAssetHeroSeries, { ...args, metric: "utilization" }),
        ])
  )
  return { heroFeed: feed(supplied), heroBorrowedFeed: feed(borrowed), heroUtilizationFeed: feed(utilization, "percent") }
}

/** Cache only public chart history. Action quotes, risk parameters and balances stay live. */
export async function loadMarketHeroHistory(scope: MarketHistoryScope, slug: string): Promise<HeroFeeds> {
  // The network mode is read here, outside the cross-request cache (which cannot read cookies).
  const { client, scopeKey } = await scopedPublicConvexClient()
  if (!client) return {}
  const keyParts = ["market-hero-v1", scopeKey, scope, slug]
  const read = unstable_cache(() => readHistory(client, scope, slug), keyParts, {
    revalidate: 30,
    tags: [MARKET_HISTORY_TAG, marketHistoryTag(scope, slug)],
  })
  // Catch outside the cache so a failed read is never cached as an empty result.
  return shareMarketRead(keyParts, read).catch(() => ({}))
}

import "server-only"
import { unstable_cache } from "next/cache"
import { api } from "@/convex/_generated/api"
import { scopedPublicConvexClient, type PublicReadClient } from "@/app/lib/convex/server-client"
import { buildHeroFeedFromConvexSeries, sumConvexSeries, utilizationSeries } from "@/app/lib/chart-feeds"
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

/**
 * Cache only public chart history. Action quotes, risk parameters and balances stay live. Five minutes, as often as
 * Convex samples the chain: read again every 30 s, a whole history (its points by the hundred) never held anything newer.
 */
export async function loadMarketHeroHistory(scope: MarketHistoryScope, slug: string): Promise<HeroFeeds> {
  // The network mode is read here, outside the cross-request cache (which cannot read cookies).
  const { client, scopeKey } = await scopedPublicConvexClient()
  if (!client) return {}
  const keyParts = ["market-hero-v1", scopeKey, scope, slug]
  const read = unstable_cache(() => readHistory(client, scope, slug), keyParts, {
    revalidate: 300,
    tags: [MARKET_HISTORY_TAG, marketHistoryTag(scope, slug)],
  })
  // Catch outside the cache so a failed read is never cached as an empty result.
  return shareMarketRead(keyParts, read).catch(() => ({}))
}

/**
 * The hero series of one pool over its band markets (a Loop page covers the pool's Full range and Custom range bands):
 * supplied and borrowed summed point-wise, utilization as summed borrowed over summed supplied. One band reads as
 * `loadMarketHeroHistory("pool", slug)`.
 */
export async function loadPoolBandsHeroHistory(slugs: readonly string[]): Promise<HeroFeeds> {
  if (slugs.length <= 1) return slugs[0] ? loadMarketHeroHistory("pool", slugs[0]) : {}
  const { client, scopeKey } = await scopedPublicConvexClient()
  if (!client) return {}
  const keyParts = ["market-hero-bands-v1", scopeKey, ...slugs]
  const read = unstable_cache(() => readBandsHistory(client, slugs), keyParts, {
    revalidate: 300,
    tags: [MARKET_HISTORY_TAG, ...slugs.map((slug) => marketHistoryTag("pool", slug))],
  })
  return shareMarketRead(keyParts, read).catch(() => ({}))
}

async function readBandsHistory(client: PublicReadClient, slugs: readonly string[]): Promise<HeroFeeds> {
  const series = await Promise.all(
    slugs.map((slug) =>
      Promise.all([
        client.query(api.markets.getPoolHeroSeries, { slug, range: "ALL", metric: "tvl" }),
        client.query(api.markets.getPoolHeroSeries, { slug, range: "ALL", metric: "borrowed" }),
      ]),
    ),
  )
  const sum = (pick: (pair: (typeof series)[number]) => Series | null, intraday: boolean) =>
    sumConvexSeries(series.map((pair) => (intraday ? pick(pair)?.intradayPoints : pick(pair)?.points) ?? []))
  const supplied: Series = { points: sum(([tvl]) => tvl, false), intradayPoints: sum(([tvl]) => tvl, true) }
  const borrowed: Series = { points: sum(([, debt]) => debt, false), intradayPoints: sum(([, debt]) => debt, true) }
  const utilization: Series = {
    points: utilizationSeries(supplied.points, borrowed.points),
    intradayPoints: utilizationSeries(supplied.intradayPoints ?? [], borrowed.intradayPoints ?? []),
  }
  return { heroFeed: feed(supplied), heroBorrowedFeed: feed(borrowed), heroUtilizationFeed: feed(utilization, "percent") }
}

"use client"

import { useQuery } from "convex/react"
import { useMemo, useState } from "react"
import { api } from "@/convex/_generated/api"
import type { LoopRateHistory } from "@/convex/lib/loop"
import {
  useBorrowSessionContextOptional,
  useLendSessionContextOptional,
  useLoopSessionContextOptional,
} from "@/app/lib/avana-session/avana-sessions-context"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LOOP_CATEGORIES } from "@/app/lib/loop-system/categories"
import { loopMarketHref, loopNetApySeries, loopQuoteBand } from "@/app/lib/loop-system/read-model"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import {
  HOT_MARKET_LIMIT,
  HOT_MARKET_PRODUCTS,
  hasDepeggedToken,
  rankHotMarkets,
  type HotMarket,
  type HotMarketCandidate,
  type HotMarketProduct,
} from "./hot-markets-model"
import { useUmbrellaMarkets } from "./use-umbrella-markets"

type SparklineRow = { slug: string; points: number[] }

function loopTitle(category: string | null | undefined) {
  const title = LOOP_CATEGORIES.find((entry) => entry.id === category)?.title
  return title ? title.replace(/s$/, "") : "Loop"
}

/**
 * Every market the page knows, as hot-market candidates: the sessions' Lend markets, Borrow pools and Loop markets
 * (each with its own trend series where the session already carries one: Borrow pools), and the network's Umbrella
 * stake markets. A product the page's sessions do not load (on a chain, each route loads its own products, see
 * product-runtime-scope.ts) has no candidates there.
 */
function useHotMarketCandidates(): HotMarketCandidate[] {
  const { t } = useTranslation()
  const lend = useLendSessionContextOptional()
  const borrow = useBorrowSessionContextOptional()
  const loop = useLoopSessionContextOptional()
  const umbrella = useUmbrellaMarkets()
  const priceFor = useCanonicalPriceFor()
  return useMemo(() => {
    const out: HotMarketCandidate[] = []
    for (const [slug, market] of Object.entries(lend?.state.markets ?? {})) {
      out.push({
        id: slug,
        product: "lend",
        name: `${market.asset.symbol} Lend`,
        subtitle: market.hubLabel ?? "",
        apyPct: market.totalApy * 100,
        tvlUsd: market.totalSuppliedUsd ?? market.totalSupplied * (market.assetPriceUsd || 0),
        active: market.status === "active",
        depegged: hasDepeggedToken([market.asset.symbol], priceFor),
        href: `/lend/markets/${slug}`,
      })
    }
    for (const pool of borrow?.marketSummaries ?? []) {
      out.push({
        id: pool.id,
        product: "borrow",
        name: `${pool.name} pool`,
        subtitle: pool.spokeName ?? pool.spokeLabel ?? pool.venue,
        apyPct: pool.aprMax,
        tvlUsd: pool.tvlUsd,
        active: true,
        depegged: hasDepeggedToken(
          pool.constituents.map((entry) => entry.symbol),
          priceFor,
        ),
        series: pool.trendValues,
        href: `/borrow/markets/${pool.id}`,
      })
    }
    for (const market of loop?.markets ?? []) {
      out.push({
        id: market.id,
        product: "loop",
        name: loopTitle(market.category),
        subtitle: `${market.pairLabel.replace(/\s*\/\s*/g, "/")} · ${market.debt.symbol}`,
        apyPct: market.netApyAtMax * 100,
        tvlUsd: market.tvlUsd,
        active: market.status === "active",
        depegged: hasDepeggedToken([market.token0.symbol, market.token1.symbol, market.debt.symbol], priceFor),
        href: loopMarketHref(market),
      })
    }
    for (const market of umbrella) {
      out.push({
        id: market.id,
        product: "umbrella",
        name: "Umbrella",
        subtitle: t("Stake {symbol}").replace("{symbol}", market.symbol),
        apyPct: market.apyPct,
        tvlUsd: market.tvlUsd,
        active: market.active,
        depegged: hasDepeggedToken([market.symbol], priceFor),
        href: "/umbrella",
      })
    }
    return out
  }, [borrow?.marketSummaries, lend?.state.markets, loop?.markets, priceFor, t, umbrella])
}

/**
 * The top active markets by APY: every product by default (Loop, Borrow pools, Umbrella and Lend, each product's best
 * first), or only `products`. Trend lines come from each product's existing series: the Borrow pool rows' trend,
 * Lend's 24 h supply-APY sparklines, Loop's stored rate history.
 */
export function useHotMarkets(
  products: readonly HotMarketProduct[] = HOT_MARKET_PRODUCTS,
  limit = HOT_MARKET_LIMIT,
): HotMarket[] {
  const candidates = useHotMarketCandidates()
  // A caller's inline array is a new one on every render: rank on its contents.
  const productsKey = products.join(",")
  const options = useMemo(
    () => ({ products: productsKey.split(",") as HotMarketProduct[], limit }),
    [limit, productsKey],
  )
  const ranked = useMemo(() => rankHotMarkets(candidates, options), [candidates, options])
  const series = useHotMarketSeries(ranked)
  return useMemo(
    () =>
      rankHotMarkets(
        candidates.map((candidate) => {
          const extra = series.get(`${candidate.product}:${candidate.id}`)
          return extra ? { ...candidate, series: extra } : candidate
        }),
        options,
      ),
    [candidates, options, series],
  )
}

const NO_SERIES = new Map<string, number[]>()

function useHotMarketSeries(ranked: readonly HotMarket[]): Map<string, number[]> {
  if (!hasConvexClient) return NO_SERIES
  return useHotMarketSeriesWithConvex(ranked)
}

function useHotMarketSeriesWithConvex(ranked: readonly HotMarket[]): Map<string, number[]> {
  const loop = useLoopSessionContextOptional()
  const [nowSeconds] = useState(() => Math.floor(Date.now() / 1000))
  const lendSlugs = ranked.filter((market) => market.product === "lend").map((market) => market.id)
  // Rate history is stored per band (the Borrow market's slug), as the Loop page's Featured cards read it.
  const loopMarkets = (loop?.markets ?? []).flatMap((market) => {
    if (!ranked.some((entry) => entry.product === "loop" && entry.id === market.id)) return []
    const band = loopQuoteBand(market)
    return band ? [{ market, slug: band.slug }] : []
  })
  const lendRows = useQuery(api.markets.getLendSparklines, lendSlugs.length ? { slugs: lendSlugs } : "skip") as
    | SparklineRow[]
    | undefined
  const loopRows = useQuery(
    api.loop.rateHistory,
    loopMarkets.length
      ? { markets: loopMarkets.map(({ market, slug }) => ({ slug, reserveId: market.debt.reserveId })) }
      : "skip",
  ) as LoopRateHistory[] | undefined
  return useMemo(() => {
    const out = new Map<string, number[]>()
    for (const row of lendRows ?? []) out.set(`lend:${row.slug}`, row.points)
    for (const { market, slug } of loopMarkets) {
      const history = loopRows?.find((row) => row.slug === slug && row.reserveId === market.debt.reserveId)
      const netApy = loopNetApySeries(market, history?.points, nowSeconds)
      if (!netApy.seeded) out.set(`loop:${market.id}`, netApy.values)
    }
    return out
  }, [lendRows, loopRows, nowSeconds, ranked])
}

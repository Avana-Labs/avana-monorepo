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
import { LOOP_CATEGORIES } from "@/app/lib/loop-system/categories"
import { loopMarketHref, loopNetApySeries, loopQuoteBand } from "@/app/lib/loop-system/read-model"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import {
  HOT_MARKET_LIMIT,
  hasDepeggedToken,
  rankHotMarkets,
  type HotMarket,
  type HotMarketCandidate,
  type HotMarketProduct,
} from "./hot-markets-model"

type SparklineRow = { slug: string; points: number[] }

function loopTitle(category: string | null | undefined) {
  const title = LOOP_CATEGORIES.find((entry) => entry.id === category)?.title
  return title ? title.replace(/s$/, "") : "Loop"
}

/**
 * Every market the sessions know, as hot-market candidates: Lend markets, Borrow pools and Loop markets, each with
 * its own trend series where the session already carries one (Borrow pools).
 */
function useHotMarketCandidates(): HotMarketCandidate[] {
  const lend = useLendSessionContextOptional()
  const borrow = useBorrowSessionContextOptional()
  const loop = useLoopSessionContextOptional()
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
    return out
  }, [borrow?.marketSummaries, lend?.state.markets, loop?.markets, priceFor])
}

/**
 * The top active markets by APY (all products, or one product's own list). Trend lines come from each product's
 * existing series: the Borrow pool rows' trend, Lend's 24 h supply-APY sparklines, Loop's stored rate history.
 */
export function useHotMarkets(product?: HotMarketProduct, limit = HOT_MARKET_LIMIT): HotMarket[] {
  const candidates = useHotMarketCandidates()
  const ranked = useMemo(() => rankHotMarkets(candidates, { product, limit }), [candidates, limit, product])
  const series = useHotMarketSeries(ranked)
  return useMemo(
    () =>
      rankHotMarkets(
        candidates.map((candidate) => {
          const extra = series.get(`${candidate.product}:${candidate.id}`)
          return extra ? { ...candidate, series: extra } : candidate
        }),
        { product, limit },
      ),
    [candidates, limit, product, series],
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

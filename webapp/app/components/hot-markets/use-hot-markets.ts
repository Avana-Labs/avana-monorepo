"use client"

import { useConvex} from "convex/react"
import { usePathname } from "next/navigation"
import { useEffect, useMemo, useRef, useState } from "react"
import { api } from "@/convex/_generated/api"
import type { LoopMarketRow as ServerLoopMarketRow, LoopRateHistory } from "@/convex/lib/loop"
import {
  useBorrowSessionContextOptional,
  useLendSessionContextOptional,
  useLoopSessionContextOptional,
} from "@/app/lib/avana-session/avana-sessions-context"
import { resolveProductRuntimeScope } from "@/app/lib/avana-session/product-runtime-scope"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { type MarketVisualsRow, withMarketVisuals } from "@/app/lib/markets/with-visuals"
import { useMarketVisuals } from "@/app/lib/markets/use-market-visuals"
import { loopMarketsFromRows } from "@/app/lib/loop-system/data"
import { loopNetApySeries, loopQuoteBand } from "@/app/lib/loop-system/read-model"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { useNetworkMode, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import {
  PREVIEW_HISTORY_ARGS,
  hotMarketPreviewSlugs,
  readPreviewSpans,
  withHotMarketPreviewLines,
  withHotMarketsPreview,
} from "@/app/lib/preview-series"
import {
  lendSessionCandidate,
  loopCandidate,
  poolSessionCandidate,
  snapshotCandidates,
  umbrellaCandidate,
  type MarketSnapshotRowLike,
} from "./hot-market-candidates"
import {
  HOT_MARKET_LIMIT,
  HOT_MARKET_MIN_TVL_USD,
  HOT_MARKET_PRODUCTS,
  rankHotMarkets,
  type HotMarket,
  type HotMarketCandidate,
  type HotMarketProduct,
} from "./hot-markets-model"
import { useUmbrellaMarkets } from "./use-umbrella-markets"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

type SparklineRow = { slug: string; points: number[] }

/** The ranked markets, and whether their rows are still on their way (the card holds its rows' space meanwhile). */
export type HotMarketsState = { markets: HotMarket[]; loading: boolean }

const NO_LOOPS: LoopMarket[] = []

/**
 * A one-time read, again only when `key` changes; undefined until it answers, `fallback` when it fails. Hot markets
 * reads this way whatever the page does not already follow, so a list page gains no live subscription for the card.
 */
function useReadOnce<T>(load: (() => Promise<T>) | null, key: string, fallback: T): T | undefined {
  const [result, setResult] = useState<{ key: string; value: T } | null>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  const enabled = load !== null
  useEffect(() => {
    if (!enabled || !loadRef.current) return
    let current = true
    loadRef.current().then(
      (value) => current && setResult({ key, value }),
      () => current && setResult({ key, value: fallback }),
    )
    return () => {
      current = false
    }
    // Keyed by `key` alone: `load` is a new closure every render and `fallback` a constant of the caller.
  }, [enabled, key])
  return result?.key === key ? result.value : undefined
}

type ChainRows = { snapshots: MarketSnapshotRowLike[] | undefined; loops: LoopMarket[]; loading: boolean }
const NO_CHAIN_ROWS: ChainRows = { snapshots: [], loops: NO_LOOPS, loading: false }
const NO_SNAPSHOTS: MarketSnapshotRowLike[] = []
const NO_VISUALS: MarketVisualsRow[] = []
const NO_LOOP_ROWS: ServerLoopMarketRow[] = []

/**
 * A chain network: the public rows every list page already holds or can read in one go. The market snapshots
 * (`markets.listMarketSnapshots`: Lend markets and Borrow pools) are the query the page's session hydrators follow, so
 * reading it here shares their subscription; the Loop markets (`loop.markets`) are shared where the route follows them
 * (Loop, Portfolio) and read once elsewhere. No product session is hydrated for the card.
 */
function useChainRows(enabled: boolean): ChainRows {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NO_CHAIN_ROWS
  return useConvexChainRows(enabled)
}

function useConvexChainRows(enabled: boolean): ChainRows {
  const scope = resolveProductRuntimeScope(usePathname())
  const convex = useConvex()
  const sharedSnapshots = useFastQuery(
    api.markets.listMarketSnapshots,
    enabled && scope.marketSnapshots ? {} : "skip",
  ) as MarketSnapshotRowLike[] | undefined
  const onceSnapshots = useReadOnce(
    enabled && !scope.marketSnapshots
      ? () => convex.query(api.markets.listMarketSnapshots, {}) as Promise<MarketSnapshotRowLike[]>
      : null,
    "snapshots",
    NO_SNAPSHOTS,
  )
  const sharedLoops = useFastQuery(api.loop.markets, enabled && scope.loopMarkets ? {} : "skip") as
    | ServerLoopMarketRow[]
    | undefined
  const onceLoops = useReadOnce(
    enabled && !scope.loopMarkets ? () => convex.query(api.loop.markets, {}) as Promise<ServerLoopMarketRow[]> : null,
    "loops",
    NO_LOOP_ROWS,
  )
  const sharedVisuals = useMarketVisuals(enabled && scope.marketSnapshots)
  const onceVisuals = useReadOnce(
    enabled && !scope.marketSnapshots
      ? () => convex.query(api.markets.listMarketVisuals, {}) as Promise<MarketVisualsRow[]>
      : null,
    "visuals",
    NO_VISUALS,
  )
  const rawSnapshots = scope.marketSnapshots ? sharedSnapshots : onceSnapshots
  const visuals = scope.marketSnapshots ? sharedVisuals : onceVisuals
  // The icons come apart from the rows (`markets.listMarketVisuals`), so each sample re-sends only the numbers.
  const snapshots = useMemo(() => (rawSnapshots ? withMarketVisuals(rawSnapshots, visuals) : undefined), [rawSnapshots, visuals])
  const loopRows = scope.loopMarkets ? sharedLoops : onceLoops
  // The rows alone price a Loop market: each row carries its own borrow rate, collateral factor and swap-fee APR.
  const loops = useMemo(() => (loopRows ? loopMarketsFromRows(loopRows) : NO_LOOPS), [loopRows])
  return { snapshots, loops, loading: enabled && (snapshots === undefined || loopRows === undefined) }
}

/**
 * Every market the page can rank, as hot-market candidates. Sandbox: its product sessions, which it seeds on every page.
 * A chain network: the public rows (`useChainRows`). Both add the network's Umbrella stake markets. Loading until every
 * source is in: in the Sandbox, until its sessions have hydrated, never their seed catalog's markets (21 Dec, Josue: a
 * refresh listed other markets, then swapped).
 */
function useHotMarketCandidates(): { candidates: HotMarketCandidate[]; loops: readonly LoopMarket[]; loading: boolean } {
  const sandbox = useNetworkMode() === "sandbox"
  const undeployed = useNetworkModeUndeployed()
  const lend = useLendSessionContextOptional()
  const borrow = useBorrowSessionContextOptional()
  const loop = useLoopSessionContextOptional()
  // A network this build has no deployment for shows no markets, as its list pages do.
  const chain = useChainRows(!sandbox && !undeployed)
  const { markets: umbrella, loading: umbrellaLoading } = useUmbrellaMarkets()
  const priceFor = useCanonicalPriceFor()
  const loops = sandbox ? (loop?.markets ?? NO_LOOPS) : chain.loops
  const candidates = useMemo(() => {
    const out: HotMarketCandidate[] = []
    if (sandbox) {
      for (const [slug, market] of Object.entries(lend?.state.markets ?? {})) {
        out.push(lendSessionCandidate(slug, market, priceFor))
      }
      for (const pool of borrow?.marketSummaries ?? []) out.push(poolSessionCandidate(pool, priceFor))
    } else {
      out.push(...snapshotCandidates(chain.snapshots ?? [], priceFor))
    }
    for (const market of loops) out.push(loopCandidate(market, priceFor))
    for (const market of umbrella) out.push(umbrellaCandidate(market, priceFor))
    return out
  }, [borrow?.marketSummaries, chain.snapshots, lend?.state.markets, loops, priceFor, sandbox, umbrella])
  const sessionsLoading =
    sandbox && Boolean((lend && !lend.positionsLoaded) || (borrow && !borrow.positionsLoaded) || (loop && !loop.marketsLoaded))
  return { candidates, loops, loading: (sandbox ? sessionsLoading : chain.loading) || umbrellaLoading }
}

/**
 * The top active markets by APY: every product by default (Loop, Borrow pools, Umbrella and Lend, each product's best
 * first), or only `products`. Trend lines come from each product's existing series: the Borrow pool rows' trend,
 * Lend's 24 h supply-APY sparklines, Loop's stored rate history. `minTvlUsd` lowers the TVL floor for a caller that
 * applies its own (Portfolio 2's For you).
 */
export function useHotMarkets(
  products: readonly HotMarketProduct[] = HOT_MARKET_PRODUCTS,
  limit = HOT_MARKET_LIMIT,
  minTvlUsd = HOT_MARKET_MIN_TVL_USD,
): HotMarketsState {
  const sandbox = useNetworkMode() === "sandbox"
  const { candidates, loops, loading } = useHotMarketCandidates()
  // A caller's inline array is a new one on every render: rank on its contents.
  const productsKey = products.join(",")
  const options = useMemo(
    () => ({ products: productsKey.split(",") as HotMarketProduct[], limit, minTvlUsd }),
    [limit, minTvlUsd, productsKey],
  )
  const wanted = useMemo(
    () => candidates.filter((candidate) => options.products.includes(candidate.product)),
    [candidates, options],
  )
  const spans = usePreviewSpans(wanted, loops)
  // Preview (M34): on a chain, a Loop or Borrow market with under 14 days of history shows its preview and skips the
  // TVL floor, a Lend market earning nothing yet shows its preview rate, and no 0% market is listed (lib/preview-series).
  const shown = useMemo(
    () => (sandbox ? wanted : withHotMarketsPreview(wanted, loops, spans.spans)),
    [loops, sandbox, spans.spans, wanted],
  )
  const ranked = useMemo(() => rankHotMarkets(shown, options), [shown, options])
  const { series, loading: seriesLoading } = useHotMarketSeries(ranked, loops)
  const markets = useMemo(() => {
    const rows = rankHotMarkets(
      shown.map((candidate) => {
        const extra = candidate.preview ? undefined : series.get(`${candidate.product}:${candidate.id}`)
        return extra ? { ...candidate, series: extra } : candidate
      }),
      options,
    )
    // Preview (M34): a chain's row whose history has not moved yet draws the preview line to its own rate.
    return sandbox ? rows : withHotMarketPreviewLines(rows)
  }, [options, sandbox, series, shown])
  // The rows wait for their first trends too, so a level placeholder line never turns into the real one. Only the first:
  // a later read (the ranking moved) keeps the rows on screen.
  const trendsShown = useRef(false)
  if (!loading && !spans.loading && !seriesLoading) trendsShown.current = true
  return { markets, loading: loading || spans.loading || (seriesLoading && !trendsShown.current) }
}

type PreviewSpans = { spans: ReadonlyMap<string, number>; loading: boolean }
const NO_SPANS: ReadonlyMap<string, number> = new Map()
const NO_PREVIEW_SPANS: PreviewSpans = { spans: NO_SPANS, loading: false }

/**
 * Preview (M34): the history span of each Loop and Borrow market on a chain, read once (lib/preview-series). Read for
 * every candidate, not the ranked rows: a market in its preview window is ranked by its preview.
 */
function usePreviewSpans(candidates: readonly HotMarketCandidate[], loops: readonly LoopMarket[]): PreviewSpans {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NO_PREVIEW_SPANS
  return usePreviewSpansWithConvex(candidates, loops)
}

function usePreviewSpansWithConvex(candidates: readonly HotMarketCandidate[], loops: readonly LoopMarket[]): PreviewSpans {
  const sandbox = useNetworkMode() === "sandbox"
  const convex = useConvex()
  const slugs = sandbox ? [] : [...new Set(hotMarketPreviewSlugs(candidates, loops))]
  const spans = useReadOnce<ReadonlyMap<string, number>>(
    slugs.length
      ? () =>
          readPreviewSpans(slugs, (slug) =>
            convex.query(api.markets.getPoolHeroSeries, { slug, ...PREVIEW_HISTORY_ARGS }),
          )
      : null,
    `spans:${slugs.join(",")}`,
    NO_SPANS,
  )
  return { spans: spans ?? NO_SPANS, loading: slugs.length > 0 && spans === undefined }
}

const NO_SERIES = new Map<string, number[]>()
const NO_SPARKLINES: SparklineRow[] = []
const NO_RATES: LoopRateHistory[] = []

type ReferenceSeries = (index: number, endValue: number) => number[]

/**
 * Sandbox: the Featured cards' reference lines (`sandbox-mode/featured-reference-paths`), loaded only in the Sandbox,
 * for the markets whose rate history the Sandbox does not store (its Loops and Umbrella).
 */
function useSandboxReferenceSeries(sandbox: boolean): { reference: ReferenceSeries | null; loading: boolean } {
  const [read, setRead] = useState<{ reference: ReferenceSeries | null } | null>(null)
  useEffect(() => {
    if (!sandbox) return
    let current = true
    void import("@/app/lib/sandbox-mode/featured-reference-paths")
      .then((module) => {
        if (current) setRead({ reference: module.sandboxFeaturedReferenceSeries })
      })
      // A failed load draws level lines rather than holding the rows forever.
      .catch(() => {
        if (current) setRead({ reference: null })
      })
    return () => {
      current = false
    }
  }, [sandbox])
  return sandbox ? { reference: read?.reference ?? null, loading: read === null } : { reference: null, loading: false }
}

/**
 * A trend for every shown market. Stored series first: Lend's 24 h supply-APY sparklines, the Borrow pool rows' own
 * trend, Loop's rate history on a chain. The Sandbox's Loops and Umbrella draw its reference lines. A market with no
 * recorded history draws a level line at today's APY, so every row has its line and none invents a move.
 */
function useHotMarketSeries(
  ranked: readonly HotMarket[],
  loops: readonly LoopMarket[],
): { series: Map<string, number[]>; loading: boolean } {
  const sandbox = useNetworkMode() === "sandbox"
  const { reference, loading: referenceLoading } = useSandboxReferenceSeries(sandbox)
  const { series: stored, loading: storedLoading } = useStoredSeries(ranked, loops, sandbox)
  const series = useMemo(() => {
    const out = new Map(stored)
    let referenceIndex = 0
    for (const market of ranked) {
      const key = `${market.product}:${market.id}`
      if (out.has(key) || (market.series?.length ?? 0) >= 2) continue
      if (reference && (market.product === "loop" || market.product === "umbrella")) {
        out.set(key, reference(referenceIndex++, market.apyPct))
        continue
      }
      out.set(key, [market.apyPct, market.apyPct])
    }
    return out
  }, [ranked, reference, stored])
  return { series, loading: referenceLoading || storedLoading }
}

type StoredSeries = { series: Map<string, number[]>; loading: boolean }
const NO_STORED_SERIES: StoredSeries = { series: NO_SERIES, loading: false }

function useStoredSeries(ranked: readonly HotMarket[], loops: readonly LoopMarket[], sandbox: boolean): StoredSeries {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NO_STORED_SERIES
  return useStoredSeriesWithConvex(ranked, loops, sandbox)
}

/**
 * The shown markets' stored trends, read once per set of markets: a sparkline does not need live updates. Lend's
 * sparklines are answered in the Sandbox too (its runtime serves them); Loop rate history exists only on a chain.
 */
function useStoredSeriesWithConvex(
  ranked: readonly HotMarket[],
  loops: readonly LoopMarket[],
  sandbox: boolean,
): StoredSeries {
  const convex = useConvex()
  const [nowSeconds] = useState(() => Math.floor(Date.now() / 1000))
  const lendSlugs = ranked.filter((market) => market.product === "lend").map((market) => market.id)
  // Rate history is stored per band (the Borrow market's slug), as the Loop page's Featured cards read it.
  const loopMarkets = sandbox
    ? []
    : loops.flatMap((market) => {
        if (!ranked.some((entry) => entry.product === "loop" && entry.id === market.id)) return []
        const band = loopQuoteBand(market)
        return band ? [{ market, slug: band.slug }] : []
      })
  const loopKeys = loopMarkets.map(({ market, slug }) => ({ slug, reserveId: market.debt.reserveId }))
  const lendRows = useReadOnce(
    lendSlugs.length ? () => convex.query(api.markets.getLendSparklines, { slugs: lendSlugs }) as Promise<SparklineRow[]> : null,
    lendSlugs.join(","),
    NO_SPARKLINES,
  )
  const loopRows = useReadOnce(
    loopKeys.length ? () => convex.query(api.loop.rateHistory, { markets: loopKeys }) as Promise<LoopRateHistory[]> : null,
    loopKeys.map((entry) => `${entry.slug}|${entry.reserveId}`).join(","),
    NO_RATES,
  )
  const marketsKey = loopMarkets.map(({ market }) => market.id).join(",")
  const loading = (lendSlugs.length > 0 && lendRows === undefined) || (loopKeys.length > 0 && loopRows === undefined)
  const series = useMemo(() => {
    const out = new Map<string, number[]>()
    for (const row of lendRows ?? []) if (row.points.length >= 2) out.set(`lend:${row.slug}`, row.points)
    for (const { market, slug } of loopMarkets) {
      const history = loopRows?.find((row) => row.slug === slug && row.reserveId === market.debt.reserveId)
      // A market with fewer than two stored points holds today's Net APY level, as the Loop page's cards draw it.
      out.set(`loop:${market.id}`, loopNetApySeries(market, history?.points, nowSeconds).values)
    }
    return out
    // `loopMarkets` is rebuilt every render; its content is keyed by `marketsKey`.
  }, [lendRows, loopRows, marketsKey, nowSeconds])
  return { series, loading }
}

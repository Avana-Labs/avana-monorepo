"use client"

import { useConvex} from "convex/react"
import { useEffect, useMemo, useRef, useState } from "react"
import { api } from "@/convex/_generated/api"
import type { LoopMarketRow as ServerLoopMarketRow, LoopRateHistory } from "@/convex/lib/loop"
import {
  useBorrowSessionContextOptional,
  useLendSessionContextOptional,
  useLoopSessionContextOptional,
} from "@/app/lib/avana-session/avana-sessions-context"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { withMarketVisuals } from "@/app/lib/markets/with-visuals"
import { useMarketVisuals } from "@/app/lib/markets/use-market-visuals"
import { loopMarketsFromRows } from "@/app/lib/loop-system/data"
import { loopNetApySeries, loopQuoteBand } from "@/app/lib/loop-system/read-model"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { useNetworkMode, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { fixtureLine, marketFixturesOn } from "@/app/lib/market-fixtures"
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

/** The last answer of each one-time read this tab made, so a page that draws the card again has its rows in its first frame. */
const lastReads = new Map<string, unknown>()
const LAST_READS_KEPT = 24

function keepRead(key: string, value: unknown) {
  lastReads.delete(key)
  lastReads.set(key, value)
  if (lastReads.size > LAST_READS_KEPT) lastReads.delete(lastReads.keys().next().value as string)
}

/**
 * A one-time read, again only when `key` changes; undefined until it answers, `fallback` when it fails. The stored
 * trends are read this way, so a page gains no live subscription for the card. A read this tab already made (the card
 * on a page opened earlier) answers at once with what it got then, and is still made again.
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
      (value) => {
        keepRead(key, value)
        if (current) setResult({ key, value })
      },
      () => current && setResult({ key, value: fallback }),
    )
    return () => {
      current = false
    }
    // Keyed by `key` alone: `load` is a new closure every render and `fallback` a constant of the caller.
  }, [enabled, key])
  if (result?.key === key) return result.value
  return enabled ? (lastReads.get(key) as T | undefined) : undefined
}

type ChainRows = { snapshots: MarketSnapshotRowLike[] | undefined; loops: LoopMarket[]; loading: boolean }
const NO_CHAIN_ROWS: ChainRows = { snapshots: [], loops: NO_LOOPS, loading: false }

/**
 * A chain network: the public rows of the CDN copies every list page reads (Lend markets and Borrow pools, Loop
 * markets, icons), so the card asks Convex for nothing. No product session is hydrated for the card.
 */
function useChainRows(enabled: boolean): ChainRows {
  // `hasConvexClient` is a build-time constant, so every render takes the same branch.
  if (!hasConvexClient) return NO_CHAIN_ROWS
  return useConvexChainRows(enabled)
}

function useConvexChainRows(enabled: boolean): ChainRows {
  const rawSnapshots = useFastQuery(api.markets.listMarketSnapshots, enabled ? {} : "skip") as MarketSnapshotRowLike[] | undefined
  const loopRows = useFastQuery(api.loop.markets, enabled ? {} : "skip") as ServerLoopMarketRow[] | undefined
  const visuals = useMarketVisuals(enabled)
  // The icons come apart from the rows (`markets.listMarketVisuals`), so each sample re-sends only the numbers.
  const snapshots = useMemo(() => (rawSnapshots ? withMarketVisuals(rawSnapshots, visuals) : undefined), [rawSnapshots, visuals])
  // The rows alone price a Loop market: each row carries its own borrow rate, collateral factor and swap-fee APR.
  const loops = useMemo(() => (loopRows ? loopMarketsFromRows(loopRows) : NO_LOOPS), [loopRows])
  return { snapshots, loops, loading: enabled && (snapshots === undefined || loopRows === undefined) }
}

/**
 * Every market the page can rank, as hot-market candidates. Sandbox: its product sessions, which it seeds on every page.
 * A chain network: the public rows (`useChainRows`). Both add the network's Umbrella stake markets. Loading until every
 * source is in: in the Sandbox, until its sessions have hydrated, never their seed catalog's markets (A
 * refresh listed other markets, then swapped).
 */
function useHotMarketCandidates(): {
  candidates: HotMarketCandidate[]
  loops: readonly LoopMarket[]
  /** The rows are a test network's, whose trends may be stand-ins (lib/market-fixtures). */
  testNetwork: boolean
  loading: boolean
} {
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
  const sessionsLoading =
    sandbox && Boolean((lend && !lend.positionsLoaded) || (borrow && !borrow.positionsLoaded) || (loop && !loop.marketsLoaded))
  const loading = (sandbox ? sessionsLoading : chain.loading) || umbrellaLoading
  const candidates = useMemo(() => {
    const out: HotMarketCandidate[] = []
    // Nothing shows them before every source is in: ranking each part as it arrived was the page's work ten times over.
    if (loading) return out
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
  }, [borrow?.marketSummaries, chain.snapshots, lend?.state.markets, loading, loops, priceFor, sandbox, umbrella])
  const testNetwork = !sandbox && (chain.snapshots ?? []).some((row) => marketFixturesOn(row.chainId))
  return { candidates, loops, testNetwork, loading }
}

/**
 * A test network's row whose rate is a stand-in, or whose stored history has not moved, draws the stand-in line ending
 * at its own rate instead of a level line beside "0.00%".
 */
function withFixtureTrend(market: HotMarket): HotMarket {
  const series = market.series ?? []
  if (!market.fixture && series.some((value) => Math.abs(value - series[0]!) >= 0.005)) return market
  const { values } = fixtureLine(market.id, market.apyPct, 0)
  return { ...market, series: values, changePct: (values.at(-1) ?? 0) - (values[0] ?? 0) }
}

/**
 * The top active markets by APY: every product by default (Loop, Borrow pools, Umbrella and Lend, each product's best
 * first), or only `products`. Trend lines come from each product's existing series: the Borrow pool rows' trend,
 * Lend's 24 h supply-APY sparklines, Loop's stored rate history.
 */
export function useHotMarkets(
  products: readonly HotMarketProduct[] = HOT_MARKET_PRODUCTS,
  limit = HOT_MARKET_LIMIT,
): HotMarketsState {
  const sandbox = useNetworkMode() === "sandbox"
  const { candidates, loops, testNetwork, loading } = useHotMarketCandidates()
  // A caller's inline array is a new one on every render: rank on its contents.
  const productsKey = products.join(",")
  const options = useMemo(
    () => ({ products: productsKey.split(",") as HotMarketProduct[], limit, minTvlUsd: HOT_MARKET_MIN_TVL_USD }),
    [limit, productsKey],
  )
  const wanted = useMemo(
    () => candidates.filter((candidate) => options.products.includes(candidate.product)),
    [candidates, options],
  )
  // A chain's market that earns nothing yet is never a hot one.
  const shown = useMemo(
    () => (sandbox ? wanted : wanted.filter((candidate) => candidate.apyPct > 0)),
    [sandbox, wanted],
  )
  const ranked = useMemo(() => rankHotMarkets(shown, options), [shown, options])
  const { series, loading: seriesLoading } = useHotMarketSeries(ranked, loops)
  const markets = useMemo(() => {
    const rows = rankHotMarkets(
      shown.map((candidate) => {
        const extra = series.get(`${candidate.product}:${candidate.id}`)
        return extra ? { ...candidate, series: extra } : candidate
      }),
      options,
    )
    return testNetwork ? rows.map(withFixtureTrend) : rows
  }, [options, series, shown, testNetwork])
  // The rows wait for their first trends too, so a level placeholder line never turns into the real one. Only the first:
  // a later read (the ranking moved) keeps the rows on screen.
  const trendsShown = useRef(false)
  if (!loading && !seriesLoading) trendsShown.current = true
  return { markets, loading: loading || (seriesLoading && !trendsShown.current) }
}

const NO_SERIES = new Map<string, number[]>()
const NO_SPARKLINES: SparklineRow[] = []
const NO_RATES: LoopRateHistory[] = []

type ReferenceSeries = (index: number, endValue: number) => number[]

/** The Sandbox's reference lines once their module has loaded. */
let loadedReference: ReferenceSeries | null = null

/**
 * Sandbox: the Featured cards' reference lines (`sandbox-mode/featured-reference-paths`), loaded only in the Sandbox,
 * for the markets whose rate history the Sandbox does not store (its Loops and Umbrella).
 */
function useSandboxReferenceSeries(sandbox: boolean): { reference: ReferenceSeries | null; loading: boolean } {
  // Already loaded by an earlier card: its lines are there in the first frame.
  const [read, setRead] = useState<{ reference: ReferenceSeries | null } | null>(() =>
    loadedReference ? { reference: loadedReference } : null,
  )
  useEffect(() => {
    if (!sandbox) return
    if (loadedReference) {
      // Loaded by another card since this one was first drawn.
      const reference = loadedReference
      setRead((known) => known ?? { reference })
      return
    }
    let current = true
    void import("@/app/lib/sandbox-mode/featured-reference-paths")
      .then((module) => {
        loadedReference = module.sandboxFeaturedReferenceSeries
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
  // Each read is kept under its network's name: two networks can list the same slugs.
  const mode = useNetworkMode()
  const lendRows = useReadOnce(
    lendSlugs.length ? () => convex.query(api.markets.getLendSparklines, { slugs: lendSlugs }) as Promise<SparklineRow[]> : null,
    `${mode}:lend:${lendSlugs.join(",")}`,
    NO_SPARKLINES,
  )
  const loopRows = useReadOnce(
    loopKeys.length ? () => convex.query(api.loop.rateHistory, { markets: loopKeys }) as Promise<LoopRateHistory[]> : null,
    `${mode}:loop:${loopKeys.map((entry) => `${entry.slug}|${entry.reserveId}`).join(",")}`,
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

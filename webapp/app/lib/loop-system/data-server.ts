import "server-only"
import { api } from "@/convex/_generated/api"
import { publicConvexClient, isNoDeploymentError } from "@/app/lib/convex/server-client"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { getAssetDetailFromConvex, getPoolDetailFromConvex } from "@/app/lib/borrow-detail/convex-detail"
import { loadPoolBandsHeroHistory } from "@/app/lib/detail-page/market-hero-history"
import { buildCollateralBands, type CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { reportServerFetchFailure, reportServerFetchSuccess } from "@/app/lib/detail-page/report-server-fetch-failure"
import { loopMarketsFromRows, parseLoopMarketSlug, type LoopBorrowData } from "./data"
import { buildLoopMarketDetail, type LoopMarketDetail } from "./detail"
import type { LoopRateHistory } from "@/convex/lib/loop"
import {
  buildLoopPageData,
  EMPTY_LOOP_PAGE,
  loopQuoteBand,
  loopRateHistoryKey,
  selectLoopFeatured,
} from "./read-model"
import type { LoopMarket, LoopPageData } from "./types"
import { isSandboxRequest } from "@/app/lib/network-mode/server"
import { fixtureLine } from "@/app/lib/market-fixtures"

/** Sandbox: the Sandbox's Multiply markets as Loop markets (`sandbox-mode/loop-markets`). */
async function fetchSandboxLoopMarkets(): Promise<LoopMarket[]> {
  const [{ sandboxServerQuery }, { sandboxLoopMarkets }] = await Promise.all([
    import("@/app/lib/sandbox-mode/server-reads"),
    import("@/app/lib/sandbox-mode/loop-markets"),
  ])
  const rows = (await sandboxServerQuery("markets:listMultiplyMarketSnapshots", {}).catch(() => [])) as Parameters<
    typeof sandboxLoopMarkets
  >[0]
  return sandboxLoopMarkets(rows ?? [])
}

/**
 * The Loop list page: one row per (LP market with an approved LoopHook, debt reserve that is one of the pool's tokens).
 * `loop.markets` names the hooked LP markets; the pool and debt figures are the Borrow page's.
 */
/** The venue and Spoke label of a Sandbox Loop's pool, as its detail page reads them. */
const SANDBOX_LOOP_VENUE = "Sandbox Loop"

export async function fetchLoopPage(): Promise<LoopPageData> {
  if (await isSandboxRequest()) {
    // A Sandbox Loop's pool is the Sandbox's own (sandbox-mode/loop-detail-server.ts names it "Sandbox Loop").
    const markets = (await fetchSandboxLoopMarkets()).map((market) => ({
      ...market,
      poolVenue: SANDBOX_LOOP_VENUE,
      poolMarketLabel: SANDBOX_LOOP_VENUE,
    }))
    const page = buildLoopPageData(markets, new Map(), Math.floor(Date.now() / 1000))
    return { ...page, featured: await withSandboxFeaturedHistory(page.featured) }
  }
  const client = publicConvexClient()
  if (!client) return EMPTY_LOOP_PAGE
  const startedAt = Date.now()
  try {
    const [rows, borrow] = await Promise.all([client.query(api.loop.markets, {}), fetchBorrowPage().catch(() => null)])
    reportServerFetchSuccess("fetchLoopPage", { product: "loop", query: "loop.markets" }, Date.now() - startedAt)
    const markets = loopMarketsFromRows(rows, borrowFigures(borrow))
    const now = Math.floor(Date.now() / 1000)
    // FEATURED FIXTURE (Josue, 22 Dec): with too little rate history yet, every Featured card draws the stand-in line,
    // as it did before. When Josue says so, delete the next line and uncomment the one after it.
    return withFixtureLines(buildLoopPageData(markets, new Map(), now), now, { allCards: true })
    // return withFixtureLines(buildLoopPageData(markets, await _fetchFeaturedRates(client, markets), now), now)
  } catch (error) {
    reportServerFetchFailure("fetchLoopPage", error, { product: "loop", query: "loop.markets" })
    return EMPTY_LOOP_PAGE
  }
}

/**
 * A test network's Featured cards have no fee history: each draws the stand-in line, ending at its own Net APY, as
 * recorded (unsmoothed). `allCards` draws it on every card, the real history hidden for now (FEATURED FIXTURE above).
 */
function withFixtureLines(page: LoopPageData, now: number, { allCards = false }: { allCards?: boolean } = {}): LoopPageData {
  const replaced = new Set(page.markets.filter((market) => allCards || market.fixture).map((market) => market.id))
  if (replaced.size === 0) return page
  return {
    ...page,
    featured: page.featured.map((card) =>
      replaced.has(card.marketId)
        ? { ...card, series: fixtureLine(card.marketId, card.netApyPct, now, { smooth: false }) }
        : card,
    ),
  }
}

/**
 * The stored rate history (`loop.rateHistory`) of the Featured markets, by `loopRateHistoryKey`. Empty when the query
 * fails; the cards then hold their current Net APY flat (see `loopNetApySeries`).
 */
async function _fetchFeaturedRates(
  client: NonNullable<ReturnType<typeof publicConvexClient>>,
  markets: readonly LoopMarket[],
): Promise<Map<string, LoopRateHistory["points"]>> {
  const keys = selectLoopFeatured(markets).flatMap((market) => {
    if (market.fixture) return []
    const band = loopQuoteBand(market)
    return band ? [{ slug: band.slug, reserveId: market.debt.reserveId }] : []
  })
  if (keys.length === 0) return new Map()
  try {
    const history = await client.query(api.loop.rateHistory, { markets: keys })
    return new Map(history.map((entry) => [loopRateHistoryKey(entry.slug, entry.reserveId), entry.points] as const))
  } catch (error) {
    reportServerFetchFailure("fetchLoopFeaturedRates", error, { product: "loop", query: "loop.rateHistory" })
    return new Map()
  }
}

/**
 * The Borrow figures of each band market, by slug, from the Borrow page: the band's pool snapshot and the borrowable
 * assets (the debt reserve's APR, liquidity and utilization).
 */
function borrowFigures(borrow: Awaited<ReturnType<typeof fetchBorrowPage>> | null) {
  return (slug: string): LoopBorrowData => {
    const pool = borrow?.poolCatalog.find((entry) => entry.id === slug)
    return {
      pool: pool
        ? {
            tvlUsd: pool.tvlUsd,
            feeTier: pool.feeTier,
            spoke: pool.spoke,
            venue: pool.venue,
            spokeLabel: pool.spokeLabel,
            riskPremiumBps: pool.riskPremiumBps,
          }
        : null,
      assets: borrow?.borrowableAssets ?? [],
    }
  }
}

/**
 * One Loop market: a pool's band markets (`loop.market` each) for the debt token in the slug, read as one market, its
 * Borrow pool detail (pool and collateral sections, hero series), the debt asset's Borrow detail (borrow sections) and
 * the pool's collateral bands. Null when the slug names no Loop market (the route 404s); throws when Convex fails. The
 * detail's `id` is the canonical slug, so a band's slug can redirect to it.
 */
export async function fetchLoopMarketDetail(slug: string): Promise<LoopMarketDetail | null> {
  if (await isSandboxRequest()) {
    const { fetchSandboxLoopMarketDetail } = await import("@/app/lib/sandbox-mode/loop-detail-server")
    return fetchSandboxLoopMarketDetail(slug)
  }
  const parsed = parseLoopMarketSlug(slug)
  const client = publicConvexClient()
  if (!parsed || !client) return null
  const startedAt = Date.now()
  try {
    const [rows, borrow] = await Promise.all([client.query(api.loop.markets, {}), fetchBorrowPage().catch(() => null)])
    const named = rows.find((row) => row.slug === parsed.poolSlug)
    if (!named) return null
    const bandRows = rows.filter(
      (row) => row.chainId === named.chainId && row.poolId.toLowerCase() === named.poolId.toLowerCase(),
    )
    const figures = borrowFigures(borrow)
    const canonical = loopMarketsFromRows(bandRows, figures).find(
      (market) => market.debt.symbol.toLowerCase() === parsed.debtSymbol.toLowerCase(),
    )
    if (!canonical) return null
    const [docs, collateral, poolRaw, feeds] = await Promise.all([
      Promise.all(bandRows.map((row) => client.query(api.loop.market, { slug: row.slug }))),
      client.query(api.collateralMarkets.list, { chainId: named.chainId }).catch(() => []),
      getPoolDetailFromConvex(canonical.poolSlug).catch(() => null),
      // The page covers every band of the pool, so its hero sums the bands' series (Loop TVL is their sum too).
      loadPoolBandsHeroHistory([canonical.poolSlug, ...bandRows.map((row) => row.slug).filter((slug) => slug !== canonical.poolSlug)]),
    ])
    reportServerFetchSuccess(
      "fetchLoopMarketDetail",
      { product: "loop", slug, query: "loop.market" },
      Date.now() - startedAt,
    )
    const bandDocs = docs.filter((doc): doc is NonNullable<typeof doc> => doc != null)
    if (bandDocs.length === 0) return null
    const pool = poolRaw ? { ...poolRaw, ...feeds } : null
    const asset = pool
      ? await getAssetDetailFromConvex(`${pool.row.spoke}:${parsed.debtSymbol}`).catch(() => null)
      : null
    const bands = buildCollateralBands(collateral as unknown as CollateralMarketDoc[], {
      chainId: named.chainId,
      pool: named.poolId,
      report: bandDocs[0]?.bands ?? null,
      figures: (bandSlug) => {
        const row = borrow?.poolCatalog.find((entry) => entry.id === bandSlug)
        return row ? { tvlUsd: row.tvlUsd, capacityFilledPct: row.capacityFilledPct } : null
      },
    })
    return buildLoopMarketDetail(bandDocs, parsed.debtSymbol, {
      pool,
      asset,
      bands,
      data: (bandSlug) => ({
        ...figures(bandSlug),
        assets: asset
          ? [
              {
                symbol: asset.row.symbol,
                borrowApr: asset.row.borrowApr,
                availableUsd: asset.row.availableUsd,
                utilization: asset.row.utilization,
                ...(asset.row.fixture ? { fixture: true } : {}),
              },
            ]
          : (borrow?.borrowableAssets ?? []),
      }),
    })
  } catch (error) {
    if (isNoDeploymentError(error)) return null
    reportServerFetchFailure("fetchLoopMarketDetail", error, { product: "loop", slug, query: "loop.market" })
    throw new Error("Market data is unavailable. Please try again.", { cause: error })
  }
}

/**
 * FEATURED FIXTURE (Josue, 22 Dec), Sandbox half: the Sepolia half is in `fetchLoopPage`.
 * Sandbox: each Featured card draws one of the Lend Featured cards' reference lines (in turn), ending at the card's
 * Net APY, over the last 24 hours, as the Lend Featured carousel did.
 */
async function withSandboxFeaturedHistory(featured: LoopPageData["featured"]): Promise<LoopPageData["featured"]> {
  const { sandboxFeaturedReferenceSeries } = await import("@/app/lib/sandbox-mode/featured-reference-paths")
  const end = Math.floor(Date.now() / 1000)
  return featured.map((card, index) => {
    const values = sandboxFeaturedReferenceSeries(index, card.netApyPct, { smooth: false })
    const step = 86_400 / Math.max(1, values.length - 1)
    return {
      ...card,
      series: {
        values,
        timestamps: values.map((_, point) => Math.round(end - (values.length - 1 - point) * step)),
        seeded: false,
      },
    }
  })
}

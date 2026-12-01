import "server-only"
import { api } from "@/convex/_generated/api"
import { publicConvexClient } from "@/app/lib/convex/server-client"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { getAssetDetailFromConvex, getPoolDetailFromConvex } from "@/app/lib/borrow-detail/convex-detail"
import { loadMarketHeroHistory } from "@/app/lib/detail-page/market-hero-history"
import { reportServerFetchFailure, reportServerFetchSuccess } from "@/app/lib/detail-page/report-server-fetch-failure"
import { loopMarketsFromRows, parseLoopMarketSlug, type LoopBorrowData } from "./data"
import { buildLoopMarketDetail, type LoopMarketDetail } from "./detail"
import { buildLoopPageData, EMPTY_LOOP_PAGE } from "./read-model"
import type { LoopPageData } from "./types"

/**
 * The Loop list page: one row per (LP market with an approved LoopHook, debt reserve that is one of the pool's tokens).
 * `loop.markets` names the hooked LP markets; the pool and debt figures are the Borrow page's.
 */
export async function fetchLoopPage(): Promise<LoopPageData> {
  const client = publicConvexClient()
  if (!client) return EMPTY_LOOP_PAGE
  const startedAt = Date.now()
  try {
    const [rows, borrow] = await Promise.all([client.query(api.loop.markets, {}), fetchBorrowPage().catch(() => null)])
    reportServerFetchSuccess("fetchLoopPage", { product: "loop", query: "loop.markets" }, Date.now() - startedAt)
    const borrowFor = (poolSlug: string): LoopBorrowData => {
      const pool = borrow?.poolCatalog.find((entry) => entry.id === poolSlug)
      return {
        pool: pool ? { tvlUsd: pool.tvlUsd, feeTier: pool.feeTier, spoke: pool.spoke } : null,
        assets: borrow?.borrowableAssets ?? [],
      }
    }
    return buildLoopPageData(loopMarketsFromRows(rows, borrowFor))
  } catch (error) {
    reportServerFetchFailure("fetchLoopPage", error, { product: "loop", query: "loop.markets" })
    return EMPTY_LOOP_PAGE
  }
}

/**
 * One Loop market: the LP market's `loop.market` for the debt token in the slug, its Borrow pool detail (pool and
 * collateral sections, hero series) and the debt asset's Borrow detail (borrow sections). Null when the slug names no
 * Loop market (the route 404s); throws when Convex fails.
 */
export async function fetchLoopMarketDetail(slug: string): Promise<LoopMarketDetail | null> {
  const parsed = parseLoopMarketSlug(slug)
  const client = publicConvexClient()
  if (!parsed || !client) return null
  const startedAt = Date.now()
  try {
    const [doc, poolRaw, feeds] = await Promise.all([
      client.query(api.loop.market, { slug: parsed.poolSlug }),
      getPoolDetailFromConvex(parsed.poolSlug).catch(() => null),
      loadMarketHeroHistory("pool", parsed.poolSlug),
    ])
    reportServerFetchSuccess(
      "fetchLoopMarketDetail",
      { product: "loop", slug, query: "loop.market" },
      Date.now() - startedAt,
    )
    if (!doc) return null
    const pool = poolRaw ? { ...poolRaw, ...feeds } : null
    const asset = pool
      ? await getAssetDetailFromConvex(`${pool.row.spoke}:${parsed.debtSymbol}`).catch(() => null)
      : null
    return buildLoopMarketDetail(doc, parsed.debtSymbol, {
      pool,
      asset,
      data: {
        pool: pool ? { tvlUsd: pool.row.tvlUsd, feeTier: pool.row.feeTier, spoke: pool.row.spoke } : null,
        assets: asset
          ? [
              {
                symbol: asset.row.symbol,
                borrowApr: asset.row.borrowApr,
                availableUsd: asset.row.availableUsd,
                utilization: asset.row.utilization,
              },
            ]
          : [],
      },
    })
  } catch (error) {
    reportServerFetchFailure("fetchLoopMarketDetail", error, { product: "loop", slug, query: "loop.market" })
    throw new Error("Market data is unavailable. Please try again.", { cause: error })
  }
}

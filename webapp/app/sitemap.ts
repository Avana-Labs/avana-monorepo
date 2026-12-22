import type { MetadataRoute } from "next"
import { getCachedRouteManifest } from "@/app/lib/route-manifest"
import { SITE_URL } from "@/app/lib/site-url"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { fetchLendPage } from "@/app/lib/data/providers/lend"
import { groupBorrowRowsByPool } from "@/app/lib/detail-page/collateral-bands-server"
import { fetchLoopPage } from "@/app/lib/loop-system/data-server"
import { borrowAssetDetailPath, borrowMarketDetailPath } from "@/app/lib/borrow-routes"
import { readNetworkMode } from "@/app/lib/network-mode/server"

const baseUrl = SITE_URL

/** How long the list of detail pages is kept: markets are listed rarely, and each read is three list-page fetches. */
const DETAIL_PATHS_TTL_MS = 60 * 60 * 1000
const detailPathsCache = new Map<string, { at: number; paths: string[] }>()

/**
 * The detail pages, each `index: true`: every Hub asset, Borrow collateral, borrowable asset and Loop market the list
 * pages show, from the same data and with the same addresses as their rows. Kept an hour per network (a crawler has
 * no network cookie and gets the default one, as on the pages themselves). A list that failed to load is left out and
 * not kept.
 */
async function detailPaths(): Promise<string[]> {
  const mode = (await readNetworkMode()) ?? ""
  const kept = detailPathsCache.get(mode)
  if (kept && Date.now() - kept.at < DETAIL_PATHS_TTL_MS) return kept.paths

  const [lend, borrow, loop] = await Promise.all([
    fetchLendPage().catch(() => null),
    fetchBorrowPage().catch(() => null),
    fetchLoopPage().catch(() => null),
  ])
  // One collateral page per pool, as the Borrow list has one row per pool.
  const pools = borrow ? await groupBorrowRowsByPool(borrow.poolCatalog).catch(() => []) : []
  const paths = new Set<string>()
  for (const group of lend?.assetGroups ?? []) {
    for (const row of group.rows as ReadonlyArray<{ symbol: string; marketId?: unknown; href?: unknown }>) {
      // The Earn row's own link (lend/components/lend-asset-spokes.tsx).
      const marketId = typeof row.marketId === "string" ? row.marketId : row.symbol.toLowerCase()
      paths.add(typeof row.href === "string" ? row.href : `/earn/assets/${marketId}`)
    }
  }
  for (const pool of pools) paths.add(borrowMarketDetailPath(pool.id))
  for (const asset of borrow?.borrowableAssets ?? []) paths.add(borrowAssetDetailPath(asset.id))
  for (const market of loop?.markets ?? []) paths.add(`/loop/markets/${market.id}`)

  const list = [...paths].filter((path) => path.startsWith("/"))
  if (lend && borrow && loop && list.length > 0) detailPathsCache.set(mode, { at: Date.now(), paths: list })
  return list
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [routes, details] = await Promise.all([getCachedRouteManifest(), detailPaths().catch(() => [])])
  const lastModified = new Date()

  // Only indexable routes belong in the sitemap; the rest are noindex (wallet-gated).
  const entries: MetadataRoute.Sitemap = routes
    .filter((route) => route.indexable)
    .map(({ route, priority }) => ({
      url: `${baseUrl}${route}`,
      lastModified,
      changeFrequency: "daily" as const,
      priority,
    }))

  // /ask is the one crawlable product route with real public content, but it isn't part of the
  // perf-budget manifest, so it's added here.
  entries.push({ url: `${baseUrl}/ask`, lastModified, changeFrequency: "daily", priority: 0.9 })

  for (const path of details) {
    entries.push({ url: `${baseUrl}${path}`, lastModified, changeFrequency: "daily", priority: 0.6 })
  }

  return entries
}

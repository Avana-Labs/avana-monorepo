import "server-only"
import { api } from "@/convex/_generated/api"
import { publicConvexClient } from "@/app/lib/convex/server-client"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { bandFiguresFromRows, groupBorrowPoolRows, pairKeyOf } from "@/app/lib/borrow-system/pool-groups"
import { isSandboxRequest } from "@/app/lib/network-mode/server"
import { PREVIEW_HISTORY_ARGS, withBorrowPoolsPreview } from "@/app/lib/preview-series"
import {
  buildCollateralBands,
  type CollateralBand,
  type CollateralMarketDoc,
  type PoolBandsReport,
} from "./collateral-bands"

/** Every listed band market (`collateralMarkets.list`); empty when Convex cannot be read. */
export async function fetchCollateralMarketDocs(): Promise<CollateralMarketDoc[]> {
  const client = publicConvexClient()
  if (!client) return []
  try {
    return (await client.query(api.collateralMarkets.list, {})) as unknown as CollateralMarketDoc[]
  } catch {
    return []
  }
}

/** The LoopHook pools (`chainId:poolId`, lower case) of the Loop markets; empty when Convex cannot be read. */
async function fetchLoopPoolKeys(): Promise<Set<string>> {
  const client = publicConvexClient()
  if (!client) return new Set()
  try {
    const rows = (await client.query(api.loop.markets, {})) as ReadonlyArray<{ chainId: number; poolId: string }>
    return new Set(rows.map((row) => `${row.chainId}:${row.poolId.toLowerCase()}`))
  } catch {
    return new Set()
  }
}

/**
 * The Borrow rows as one row per pair on its Spoke (every band of each of its pools, one pool per fee tier); the rows
 * as they are when the band markets cannot be read. A LoopHook pool's row is marked.
 */
export async function groupBorrowRowsByPool(rows: readonly BorrowPoolRow[]): Promise<BorrowPoolRow[]> {
  const [docs, loopPools] = await Promise.all([fetchCollateralMarketDocs(), fetchLoopPoolKeys()])
  const grouped = await previewBorrowPoolRows(groupBorrowPoolRows(rows, docs))
  if (loopPools.size === 0) return grouped
  return grouped.map((row) => {
    const doc = docs.find((entry) => entry.slug === row.id)
    return doc && loopPools.has(`${doc.chainId}:${doc.pool.toLowerCase()}`) ? { ...row, loopPool: true } : row
  })
}

/**
 * Preview (M34): a chain's grouped pool rows, each pool under 14 days of history with its preview Fee APR and
 * utilization (lib/preview-series); the rows as they are in the Sandbox. The list and the pool's own page read it.
 */
export async function previewBorrowPoolRows(grouped: BorrowPoolRow[]): Promise<BorrowPoolRow[]> {
  const client = publicConvexClient()
  if (!client || grouped.length === 0 || (await isSandboxRequest())) return grouped
  return withBorrowPoolsPreview(grouped, (slug) => client.query(api.markets.getPoolHeroSeries, { slug, ...PREVIEW_HISTORY_ARGS }))
}

/** A pool's bands' fee tier as a number (0.05 for "0.05%"), for ordering; a pool without one goes last. */
const feeOrder = (bands: readonly CollateralBand[]) => {
  const fee = Number.parseFloat(bands[0]?.feeTier ?? "")
  return Number.isFinite(fee) ? fee : Number.POSITIVE_INFINITY
}

/**
 * The collateral bands of the market `slug` belongs to: every pool of its pair on its Spoke (one per fee tier, the
 * lowest first), each with its own tick and positions report, and each band's Borrow snapshot figures. Empty when
 * Convex cannot be read: the section is left out rather than failing the page.
 */
export async function fetchCollateralBands(
  slug: string,
  preloaded?: { docs?: CollateralMarketDoc[]; borrow?: Awaited<ReturnType<typeof fetchBorrowPage>> | null },
): Promise<CollateralBand[]> {
  try {
    const client = publicConvexClient()
    const [docs, borrow, sandbox] = await Promise.all([
      preloaded?.docs ?? fetchCollateralMarketDocs(),
      preloaded?.borrow !== undefined ? preloaded.borrow : fetchBorrowPage().catch(() => null),
      isSandboxRequest(),
    ])
    const market = docs.find((doc) => doc.slug === slug)
    if (!market) return []
    // The pair's pools, each read through one of its band markets (the page's own for its pool).
    const key = pairKeyOf(market)
    const pools = new Map<string, string>([[market.pool.toLowerCase(), slug]])
    for (const doc of docs) {
      const pool = doc.pool.toLowerCase()
      if (doc.chainId === market.chainId && pairKeyOf(doc) === key && !pools.has(pool)) pools.set(pool, doc.slug)
    }
    // The Sandbox's Custom band has no Borrow row of its own: it reads its pool's (see `bandFiguresFromRows`).
    const figures = bandFiguresFromRows(borrow?.poolCatalog ?? [], docs, { poolRowFallback: sandbox })
    const perPool = await Promise.all(
      [...pools].map(async ([pool, poolSlug]) => {
        const report = client
          ? await client
              .query(api.detailHydration.getBorrowPoolDetail, { slug: poolSlug })
              .then((detail) => (detail as { bands?: PoolBandsReport | null } | null)?.bands ?? null)
              .catch(() => null)
          : null
        return buildCollateralBands(docs, { chainId: market.chainId, pool, report, figures })
      }),
    )
    return perPool.sort((a, b) => feeOrder(a) - feeOrder(b)).flat()
  } catch {
    return []
  }
}

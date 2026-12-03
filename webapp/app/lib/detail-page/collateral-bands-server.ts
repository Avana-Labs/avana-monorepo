import "server-only"
import { api } from "@/convex/_generated/api"
import { publicConvexClient } from "@/app/lib/convex/server-client"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { bandFiguresFromRows, groupBorrowPoolRows } from "@/app/lib/borrow-system/pool-groups"
import { isSandboxRequest } from "@/app/lib/network-mode/server"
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
 * The Borrow rows as one row per pool; the rows as they are when the band markets cannot be read. A LoopHook pool's
 * row is marked, so it reads apart from a plain pool of the same pair on the same Spoke.
 */
export async function groupBorrowRowsByPool(rows: readonly BorrowPoolRow[]): Promise<BorrowPoolRow[]> {
  const [docs, loopPools] = await Promise.all([fetchCollateralMarketDocs(), fetchLoopPoolKeys()])
  const grouped = groupBorrowPoolRows(rows, docs)
  if (loopPools.size === 0) return grouped
  return grouped.map((row) => {
    const doc = docs.find((entry) => entry.slug === row.id)
    return doc && loopPools.has(`${doc.chainId}:${doc.pool.toLowerCase()}`) ? { ...row, loopPool: true } : row
  })
}

/**
 * The collateral bands of the pool `slug` belongs to, with each band's Borrow snapshot figures. Empty when Convex
 * cannot be read: the section is left out rather than failing the page.
 */
export async function fetchCollateralBands(
  slug: string,
  preloaded?: { docs?: CollateralMarketDoc[]; borrow?: Awaited<ReturnType<typeof fetchBorrowPage>> | null },
): Promise<CollateralBand[]> {
  try {
    const client = publicConvexClient()
    const [docs, borrow, report, sandbox] = await Promise.all([
      preloaded?.docs ?? fetchCollateralMarketDocs(),
      preloaded?.borrow !== undefined ? preloaded.borrow : fetchBorrowPage().catch(() => null),
      client
        ? client
            .query(api.detailHydration.getBorrowPoolDetail, { slug })
            .then((detail) => (detail as { bands?: PoolBandsReport | null } | null)?.bands ?? null)
            .catch(() => null)
        : null,
      isSandboxRequest(),
    ])
    const market = docs.find((doc) => doc.slug === slug)
    if (!market) return []
    return buildCollateralBands(docs, {
      chainId: market.chainId,
      pool: market.pool,
      report,
      // The Sandbox's Custom band has no Borrow row of its own: it reads its pool's (see `bandFiguresFromRows`).
      figures: bandFiguresFromRows(borrow?.poolCatalog ?? [], docs, { poolRowFallback: sandbox }),
    })
  } catch {
    return []
  }
}

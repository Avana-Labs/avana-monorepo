import "server-only"
import { api } from "@/convex/_generated/api"
import { publicConvexClient } from "@/app/lib/convex/server-client"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { groupBorrowPoolRows } from "@/app/lib/borrow-system/pool-groups"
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

/** The Borrow rows as one row per pool; the rows as they are when the band markets cannot be read. */
export async function groupBorrowRowsByPool(rows: readonly BorrowPoolRow[]): Promise<BorrowPoolRow[]> {
  return groupBorrowPoolRows(rows, await fetchCollateralMarketDocs())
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
    const [docs, borrow, report] = await Promise.all([
      preloaded?.docs ?? fetchCollateralMarketDocs(),
      preloaded?.borrow !== undefined ? preloaded.borrow : fetchBorrowPage().catch(() => null),
      client
        ? client
            .query(api.detailHydration.getBorrowPoolDetail, { slug })
            .then((detail) => (detail as { bands?: PoolBandsReport | null } | null)?.bands ?? null)
            .catch(() => null)
        : null,
    ])
    const market = docs.find((doc) => doc.slug === slug)
    if (!market) return []
    return buildCollateralBands(docs, {
      chainId: market.chainId,
      pool: market.pool,
      report,
      figures: (bandSlug) => {
        const row = borrow?.poolCatalog.find((entry) => entry.id === bandSlug)
        return row ? { tvlUsd: row.tvlUsd, capacityFilledPct: row.capacityFilledPct } : null
      },
    })
  } catch {
    return []
  }
}

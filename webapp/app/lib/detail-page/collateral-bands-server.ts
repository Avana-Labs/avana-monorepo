import "server-only"
import { api } from "@/convex/_generated/api"
import { publicConvexClient } from "@/app/lib/convex/server-client"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { buildCollateralBands, type CollateralBand, type CollateralMarketDoc } from "./collateral-bands"

/**
 * The collateral bands of the pool the band market `slug` belongs to, with each band's Borrow snapshot figures. Empty
 * when Convex cannot be read: the section is left out rather than failing the page.
 */
export async function fetchCollateralBands(slug: string): Promise<CollateralBand[]> {
  const client = publicConvexClient()
  if (!client) return []
  try {
    const [docs, borrow] = await Promise.all([
      client.query(api.collateralMarkets.list, {}) as Promise<unknown> as Promise<CollateralMarketDoc[]>,
      fetchBorrowPage().catch(() => null),
    ])
    const market = docs.find((doc) => doc.slug === slug)
    if (!market) return []
    return buildCollateralBands(docs, {
      chainId: market.chainId,
      pool: market.pool,
      figures: (bandSlug) => {
        const row = borrow?.poolCatalog.find((entry) => entry.id === bandSlug)
        return row ? { tvlUsd: row.tvlUsd, capacityFilledPct: row.capacityFilledPct } : null
      },
    })
  } catch {
    return []
  }
}

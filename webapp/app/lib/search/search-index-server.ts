import "server-only"
import type { BorrowPoolRow, BorrowableAsset } from "@/app/lib/borrow-market-rows"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import {
  collateralBandFigures,
  fetchCollateralMarketDocs,
  groupBorrowRowsByPool,
  pairAvailableToBorrowUsd,
} from "@/app/lib/detail-page/collateral-bands-server"
import { isSandboxRequest } from "@/app/lib/network-mode/server"
import type { LendMarket } from "@/app/lib/lend-system/model"
import { emptyLendSystemState, mergeConvexLendSnapshots } from "@/app/lib/lend-system/market-hydration"
import { fetchLendMarketSnapshots } from "@/app/lib/lend-system/market-hydration-server"
import { fetchLoopPage } from "@/app/lib/loop-system/data-server"
import type { LoopMarket } from "@/app/lib/loop-system/types"

/** A pool as search lists it: its Borrow row and "Available to borrow" as its page opens on it (null: not known). */
export type SearchPoolRow = BorrowPoolRow & { availableToBorrowUsd?: number | null }

/** What the header search lists: the same pools, borrowable assets, Lend markets and Loop markets as their pages. */
export type SearchIndex = {
  pools: SearchPoolRow[]
  assets: BorrowableAsset[]
  lendMarkets: LendMarket[]
  loopMarkets: LoopMarket[]
}

/**
 * The header search's data, read on the server from the same sources as the Borrow and Lend pages. The header sits
 * above the session providers (layout.tsx), so it cannot read the session state the pages use.
 */
export async function buildSearchIndex(): Promise<SearchIndex> {
  // Each product is optional in the index: one whose read fails leaves the others searchable (a failed Borrow read
  // used to fail the whole index, so the Loop markets vanished with it).
  const [borrow, lendSnapshots, loop, docs, sandbox] = await Promise.all([
    fetchBorrowPage().catch(() => null),
    fetchLendMarketSnapshots().catch(() => []),
    fetchLoopPage().catch(() => null),
    fetchCollateralMarketDocs(),
    isSandboxRequest(),
  ])
  const lend = mergeConvexLendSnapshots(emptyLendSystemState("search"), lendSnapshots)
  return {
    pools: borrow ? await searchPools(borrow.poolCatalog, docs, sandbox).catch(() => []) : [],
    assets: [...(borrow?.borrowableAssets ?? [])],
    lendMarkets: Object.values(lend.markets),
    loopMarkets: [...(loop?.markets ?? [])],
  }
}

/** The Borrow pools, one per pair, each with the "Available to borrow" its page's Collateral section opens on. */
async function searchPools(
  rows: readonly BorrowPoolRow[],
  docs: Awaited<ReturnType<typeof fetchCollateralMarketDocs>>,
  sandbox: boolean,
): Promise<SearchPoolRow[]> {
  const pools = await groupBorrowRowsByPool(rows, undefined, docs)
  const figures = collateralBandFigures(rows, docs, sandbox)
  return pools.map((pool) => ({ ...pool, availableToBorrowUsd: pairAvailableToBorrowUsd(pool.id, docs, figures) }))
}

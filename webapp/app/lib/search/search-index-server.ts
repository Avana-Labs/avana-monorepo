import "server-only"
import type { BorrowPoolRow, BorrowableAsset } from "@/app/lib/borrow-market-rows"
import { fetchBorrowPage } from "@/app/lib/data/providers/borrow"
import { groupBorrowRowsByPool } from "@/app/lib/detail-page/collateral-bands-server"
import type { LendMarket } from "@/app/lib/lend-system/model"
import { emptyLendSystemState, mergeConvexLendSnapshots } from "@/app/lib/lend-system/market-hydration"
import { fetchLendMarketSnapshots } from "@/app/lib/lend-system/market-hydration-server"
import { fetchLoopPage } from "@/app/lib/loop-system/data-server"
import type { LoopMarket } from "@/app/lib/loop-system/types"

/** What the header search lists: the same pools, borrowable assets, Lend markets and Loop markets as their pages. */
export type SearchIndex = {
  pools: BorrowPoolRow[]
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
  const [borrow, lendSnapshots, loop] = await Promise.all([
    fetchBorrowPage().catch(() => null),
    fetchLendMarketSnapshots().catch(() => []),
    fetchLoopPage().catch(() => null),
  ])
  const lend = mergeConvexLendSnapshots(emptyLendSystemState("search"), lendSnapshots)
  return {
    pools: borrow ? await groupBorrowRowsByPool(borrow.poolCatalog).catch(() => []) : [],
    assets: [...(borrow?.borrowableAssets ?? [])],
    lendMarkets: Object.values(lend.markets),
    loopMarkets: [...(loop?.markets ?? [])],
  }
}

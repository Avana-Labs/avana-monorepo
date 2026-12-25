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

export type SearchPoolRow = BorrowPoolRow & { availableToBorrowUsd?: number | null }

export type SearchIndex = {
  pools: SearchPoolRow[]
  assets: BorrowableAsset[]
  lendMarkets: LendMarket[]
  loopMarkets: LoopMarket[]
}

export async function buildSearchIndex(): Promise<SearchIndex> {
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

async function searchPools(
  rows: readonly BorrowPoolRow[],
  docs: Awaited<ReturnType<typeof fetchCollateralMarketDocs>>,
  sandbox: boolean,
): Promise<SearchPoolRow[]> {
  const pools = await groupBorrowRowsByPool(rows, undefined, docs)
  const figures = collateralBandFigures(rows, docs, sandbox)
  return pools.map((pool) => ({ ...pool, availableToBorrowUsd: pairAvailableToBorrowUsd(pool.id, docs, figures) }))
}

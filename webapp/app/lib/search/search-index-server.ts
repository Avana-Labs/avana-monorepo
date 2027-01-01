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
import { api } from "@/convex/_generated/api"
import { publicConvexClient } from "@/app/lib/convex/server-client"
import { chainIds } from "@/app/lib/chains"

export type SearchPoolRow = BorrowPoolRow & { availableToBorrowUsd?: number | null }

export type SearchIndex = {
  pools: SearchPoolRow[]
  assets: BorrowableAsset[]
  lendMarkets: LendMarket[]
  loopMarkets: LoopMarket[]
  /** The chain's tokens by symbol (none in the Sandbox), so a pasted token address finds its markets. */
  tokens: Array<{ symbol: string; address: string }>
}

/** The chain's tokens from its release manifest; none in the Sandbox or when the read fails. */
async function chainTokens(sandbox: boolean): Promise<SearchIndex["tokens"]> {
  if (sandbox) return []
  try {
    const contracts = await publicConvexClient()?.query(api.deployments.swapContractsOf, { chainId: chainIds().ethereum })
    return (contracts?.tokens ?? []).map(({ symbol, address }) => ({ symbol, address }))
  } catch {
    return []
  }
}

export async function buildSearchIndex(): Promise<SearchIndex> {
  const [borrow, lendSnapshots, loop, docs, sandbox] = await Promise.all([
    fetchBorrowPage().catch(() => null),
    fetchLendMarketSnapshots().catch(() => []),
    fetchLoopPage().catch(() => null),
    fetchCollateralMarketDocs(),
    isSandboxRequest(),
  ])
  const tokens = await chainTokens(sandbox)
  const lend = mergeConvexLendSnapshots(emptyLendSystemState("search"), lendSnapshots)
  return {
    pools: borrow ? await searchPools(borrow.poolCatalog, docs, sandbox).catch(() => []) : [],
    assets: [...(borrow?.borrowableAssets ?? [])],
    lendMarkets: Object.values(lend.markets),
    loopMarkets: [...(loop?.markets ?? [])],
    tokens,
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

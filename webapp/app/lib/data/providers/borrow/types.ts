import type { BorrowDex, BorrowPoolRow, BorrowableAsset, PendingMarketRow } from "@/app/lib/borrow-market-rows"
import type { HomeCollateralPool } from "@/app/lib/home-view-model"

export type BorrowPageData = {
  walletId: string
  poolCatalog: ReadonlyArray<BorrowPoolRow>
  heroMetrics: {
    totalTvlUsd: number
    totalCollateralUsd: number
    availableCreditUsd: number
    outstandingLoansUsd: number
    totalTvlChangePct: number
    /**
     * The part of the pledged collateral that sits in Loop pools (a loop pledges first). Borrow's Total Pledged leaves
     * it out and Loop's Total Deposits counts it, so the two add up to all collateral once (Josue, 22 Dec; DeFiLlama).
     */
    loopPledgedUsd?: number
  }
  borrowableAssets: ReadonlyArray<BorrowableAsset>
  pendingRows: ReadonlyArray<PendingMarketRow>
  dexes: ReadonlyArray<BorrowDex>
  collateralPools: ReadonlyArray<HomeCollateralPool>
  initialDebts: Record<string, number>
  borrowSnapshot: {
    totalBorrowedUsd: number
    availableCreditUsd: number
    totalCollateralUsd: number
    liquidationValueUsd: number
    healthFactor: number | null
  }
}

export type BorrowWorkspaceData = Pick<BorrowPageData, "walletId" | "poolCatalog" | "borrowableAssets" | "pendingRows">
export type BorrowCatalogData = BorrowWorkspaceData & Pick<BorrowPageData, "heroMetrics">

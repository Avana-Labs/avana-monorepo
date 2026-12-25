import type { BorrowAssetVisual, BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import type { SpokeBorrowableRecord } from "./types"
import { borrowAssetDetailPath, borrowMarketDetailPath } from "@/app/lib/borrow-routes"

export type BorrowableAssetRef = {
  id: string
  name: string
  symbol: string
  visual: BorrowAssetVisual
  /** Borrow APY percent (e.g. 4.2). */
  apy: number
  tvlUsd?: number
  href: string
}

type CollateralMarketRef = {
  id: string
  name: string
  venue: string
  visuals: [BorrowAssetVisual, BorrowAssetVisual]
  /** Max LTV / collateral factor as a percent (e.g. 78). */
  collateralFactorPct: number
  href: string
}

export function resolveBorrowablesForPool(
  pool: Pick<BorrowPoolRow, "id" | "spoke">,
  borrowables: readonly SpokeBorrowableRecord[] = [],
): BorrowableAssetRef[] {
  return borrowables
    .filter((asset) => asset.spokeId === pool.spoke && asset.marketIds.includes(pool.id))
    .map((asset) => ({
      id: asset.id,
      name: asset.name,
      symbol: asset.symbol,
      visual: asset.visual,
      apy: asset.borrowApr,
      tvlUsd: asset.totalBorrowedUsd + asset.availableUsd,
      href: borrowAssetDetailPath(asset.id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function resolveCollateralForAsset(
  asset: Pick<SpokeBorrowableRecord, "id" | "marketIds">,
  pools: readonly BorrowPoolRow[] = [],
): CollateralMarketRef[] {
  return pools
    .filter((pool) => asset.marketIds.includes(pool.id))
    .map((pool) => ({
      id: pool.id,
      name: pool.name,
      venue: pool.venue,
      visuals: pool.visuals,
      collateralFactorPct: pool.ltv,
      href: borrowMarketDetailPath(pool.id),
    }))
    .sort((a, b) => b.collateralFactorPct - a.collateralFactorPct || a.name.localeCompare(b.name))
}

import type { BorrowPageData } from "@/app/lib/data/providers/borrow/types"

type HeroMetrics = BorrowPageData["heroMetrics"]

/**
 * Borrow's headline without Loop: a Loop pool's collateral and what its Spoke's borrowers owe are Loop's own totals, so
 * Pledged and Outstanding Loans cover the same pools and Borrow + Loop counts every pledge and loan once (Josue, 22 and
 * 24 Dec). The rows stay listed: a loop is a pledge on its Spoke. "Available to borrow" is the Hub's, shared by both.
 */
export function borrowOnlyTotals(
  metrics: HeroMetrics,
  pools: ReadonlyArray<{ loopPool?: boolean; tvlUsd: number; spoke: string }>,
  assets: ReadonlyArray<{ spokeId: string; totalBorrowedUsd: number }>,
): HeroMetrics {
  const loopPools = pools.filter((pool) => pool.loopPool)
  if (loopPools.length === 0) return metrics
  const loopSpokes = new Set(loopPools.map((pool) => pool.spoke.toLowerCase()))
  const loopPledgedUsd = loopPools.reduce((sum, pool) => sum + Math.max(0, pool.tvlUsd), 0)
  const loopLoansUsd = assets.reduce(
    (sum, asset) => (loopSpokes.has(asset.spokeId.toLowerCase()) ? sum + Math.max(0, asset.totalBorrowedUsd) : sum),
    0,
  )
  return {
    ...metrics,
    totalTvlUsd: Math.max(0, metrics.totalTvlUsd - loopPledgedUsd),
    totalCollateralUsd: Math.max(0, metrics.totalCollateralUsd - loopPledgedUsd),
    outstandingLoansUsd: Math.max(0, metrics.outstandingLoansUsd - loopLoansUsd),
  }
}

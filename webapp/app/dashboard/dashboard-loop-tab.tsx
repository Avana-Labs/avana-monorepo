"use client"

import { defaultLoopDebtMarket } from "@/app/lib/loop-system/data"
import { loopNetApy } from "@/app/lib/loop-system/read-model"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import { type LoopBalanceRow } from "./dashboard-tab-metrics"
import { type DashboardLoopRow } from "./loop-collateral-table"

export type { DashboardLoopRow } from "./loop-collateral-table"

/**
 * The wallet's active loops: pledged NFTs in a Loop pool that carry debt, each shown in the Loop market of the debt
 * it owes (the same pick the Loop action page makes).
 */
export function buildDashboardLoopRows(
  positions: readonly LoopPosition[],
  markets: readonly LoopMarket[],
): DashboardLoopRow[] {
  return positions.flatMap((position) => {
    if (position.collateralValueUsd <= 0 || position.debtValueUsd <= 0) return []
    const inPool = markets.filter((market) => market.poolSlug === position.marketSlug)
    const market =
      inPool.find((entry) => position.debtReserveIds.includes(entry.debt.reserveId)) ?? defaultLoopDebtMarket(inPool)
    if (!market) return []
    // The position earns its own band's swap fees, not the pool's canonical band's.
    const band = market.bands.find((entry) => entry.marketId === position.marketId)
    const swapFeeApr = band?.swapFeeApr ?? market.swapFeeApr
    const netApyPct = loopNetApy(swapFeeApr, market.debt.borrowApy, position.leverage) * 100
    return [{ position, market, netApyPct }]
  })
}

/** The Loop Balance input of a Dashboard loop row. */
export function loopBalanceRow({ position, netApyPct }: DashboardLoopRow): LoopBalanceRow {
  return {
    // NFTs that share an account all report that account's debt.
    accountKey: position.sharesAccount ? `${position.chainId}:${position.marketId}` : position.id,
    collateralValueUsd: position.collateralValueUsd,
    debtValueUsd: position.debtValueUsd,
    healthFactor: position.healthFactor,
    netApyPct,
    ...(position.openedAtMs != null ? { openedAtMs: position.openedAtMs } : {}),
  }
}

"use client"

import { defaultLoopDebtMarket } from "@/app/lib/loop-system/data"
import { loopNetApy } from "@/app/lib/loop-system/read-model"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import { type LoopBalanceRow } from "./dashboard-tab-metrics"
import { type DashboardLoopRow } from "./loop-collateral-table"

export type { DashboardLoopRow } from "./loop-collateral-table"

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
    const band = market.bands.find((entry) => entry.marketId === position.marketId)
    const swapFeeApr = band?.swapFeeApr ?? market.swapFeeApr
    const netApyPct = loopNetApy(swapFeeApr, market.debt.borrowApy, position.leverage) * 100
    return [{ position, market, netApyPct }]
  })
}

export function loopBalanceRow({ position, netApyPct }: DashboardLoopRow): LoopBalanceRow {
  return {
    accountKey: position.sharesAccount ? `${position.chainId}:${position.marketId}` : position.id,
    collateralValueUsd: position.collateralValueUsd,
    debtValueUsd: position.debtValueUsd,
    healthFactor: position.healthFactor,
    netApyPct,
    ...(position.openedAtMs != null ? { openedAtMs: position.openedAtMs } : {}),
  }
}

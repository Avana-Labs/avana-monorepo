"use client"

import { useMemo } from "react"
import { poolIdForRow } from "@/app/dashboard/dashboard-wallet-tab"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { shownMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { borrowLimits, maxBorrowLtv } from "@/app/lib/borrow-system/borrow-limits"
import { availableToBorrowUsd } from "@/app/lib/borrow-system/dashboard-selectors"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import {
  buildDashboardWalletBalanceRows,
  selectDashboardWalletValueRows,
  type DashboardWalletBalanceRow,
} from "@/app/lib/swap-system/wallet-balances"

export type UnpledgedPool = { row: DashboardWalletBalanceRow; marketId: string; borrowUsd: number }

const usd6 = (value: number) => BigInt(Math.max(0, Math.round(value * 1_000_000)))
const wadToNumber = (value: bigint) => Number(value) / 1e18

/** What pledging `valueUsd` of LP into a market adds to "Available to borrow": the borrow form's own limits (a health factor of 1.10, within the borrowing power), never above the shown Max LTV × the value. */
export function pledgeBorrowUsd(
  state: BorrowSystemState | undefined,
  walletId: string,
  marketId: string,
  valueUsd: number,
): number | null {
  const market = state?.markets[marketId]
  if (!state || !market || !(valueUsd > 0)) return null
  const { collateralFactorWad, liquidationThresholdWad } = market.riskConfig
  // Never above the Max LTV the row shows (rounded down) × the value.
  const capUsd =
    (shownMaxLtvPct(maxBorrowLtv(wadToNumber(collateralFactorWad) * 100, wadToNumber(liquidationThresholdWad) * 100)) / 100) * valueUsd
  if (state.accounts[walletId]) {
    const now = availableToBorrowUsd(state, walletId, marketId)
    return Math.min(capUsd, Math.max(0, availableToBorrowUsd(state, walletId, marketId, usd6(valueUsd)) - now))
  }
  return Math.min(
    capUsd,
    borrowLimits({
      liquidationValueUsd: valueUsd * wadToNumber(liquidationThresholdWad),
      debtUsd: 0,
      borrowPowerUsd: valueUsd * wadToNumber(collateralFactorWad),
      liquidityUsd: null,
    }).safeUsd,
  )
}

export function unpledgedPools(
  rows: readonly DashboardWalletBalanceRow[],
  state: BorrowSystemState | undefined,
  walletId: string,
): UnpledgedPool[] {
  return rows
    .flatMap((row) => {
      if (!row.isLpToken || row.unsupportedLp || row.priceUnavailable || !(row.valueUsd > 0)) return []
      const marketId = poolIdForRow(row)
      const borrowUsd = pledgeBorrowUsd(state, walletId, marketId, row.valueUsd)
      return borrowUsd == null ? [] : [{ row, marketId, borrowUsd }]
    })
    .sort((left, right) => right.borrowUsd - left.borrowUsd || right.row.valueUsd - left.row.valueUsd)
}

export function useUnpledgedPools(walletId: string | null | undefined): { pools: UnpledgedPool[]; borrowUsd: number } {
  const balances = useConvexProductWalletBalances(walletId)
  const priceFor = useCanonicalPriceFor()
  const state = useBorrowSessionContextOptional()?.state
  return useMemo(() => {
    if (!walletId || !balances) return { pools: [], borrowUsd: 0 }
    const rows = selectDashboardWalletValueRows(buildDashboardWalletBalanceRows({ walletId, balances, priceFor }))
    const pools = unpledgedPools(rows, state, walletId)
    return { pools, borrowUsd: pools.reduce((sum, pool) => sum + pool.borrowUsd, 0) }
  }, [balances, priceFor, state, walletId])
}

"use client"

import { useMemo } from "react"
import { useOptionalAvanaSessions } from "@/app/lib/avana-session/avana-sessions-context"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { buildPortfolioBorrowData } from "@/app/lib/borrow-system/read-model"
import type { DebtRowContext } from "@/app/lib/data/borrow-position-types"
import { loopsOutsideBorrow } from "./loop-groups"

/**
 * The equity of the Sandbox's loops that its Borrow accounts do not hold, as the Portfolio hero adds it to net value
 * (`use-net-value.ts`, S12). Zero outside the session providers. `loaded` is false until the Sandbox's loops are read,
 * so net value never shows without them; a chain counts none here, so it waits for nothing.
 */
export function useLoopsOutsideEquity(walletId: string | null | undefined): { usd: number; loaded: boolean } {
  const sessions = useOptionalAvanaSessions()
  const loop = sessions?.loop
  const borrow = sessions?.borrow
  const sandbox = useIsSandbox()
  const loaded =
    !sandbox ||
    (sessions != null && (!loop || (loop.marketsLoaded && (loop.markets.length === 0 || loop.positionsLoaded))))
  const usd = useMemo(() => {
    if (!loop || !borrow || !walletId) return 0
    // The Portfolio's loop rows (buildDashboardLoopRows) without the Loop tab's imports, which the header must not load.
    const rows = loop.positions.flatMap((position) => {
      if (position.collateralValueUsd <= 0 || position.debtValueUsd <= 0) return []
      const inPool = loop.markets.filter((market) => market.poolSlug === position.marketSlug)
      const market = inPool.find((entry) => position.debtReserveIds.includes(entry.debt.reserveId)) ?? inPool[0]
      return market ? [{ position, market }] : []
    })
    if (rows.length === 0) return 0
    const data = borrow.state.accounts[walletId] ? buildPortfolioBorrowData(borrow.state, walletId) : null
    const debts = (data?.debtPositions as DebtRowContext[] | undefined) ?? []
    const withDebt = new Set(debts.filter((debt) => debt.borrowedUsd > 0).map((debt) => debt.pool.id))
    const outside = loopsOutsideBorrow(rows, withDebt, !sandbox)
    return outside.collateralUsd - outside.debtUsd
  }, [borrow, loop, sandbox, walletId])
  return { usd, loaded }
}

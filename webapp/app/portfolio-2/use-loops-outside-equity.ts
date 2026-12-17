"use client"

import { useMemo } from "react"
import { buildDashboardLoopRows } from "@/app/dashboard/dashboard-loop-tab"
import {
  useBorrowSessionContextOptional,
  useLoopSessionContextOptional,
} from "@/app/lib/avana-session/avana-sessions-context"
import { buildPortfolioBorrowData } from "@/app/lib/borrow-system/read-model"
import type { DebtRowContext } from "@/app/lib/data/borrow-position-types"
import { loopsOutsideBorrow } from "./loop-groups"

/**
 * The equity of the Sandbox's loops that its Borrow accounts do not hold, as the Portfolio hero adds it to net value
 * (`use-portfolio-figures.ts`), so the header's total is the same number (S12). Zero outside the session providers.
 */
export function useLoopsOutsideEquityUsd(walletId: string | null | undefined): number {
  const loop = useLoopSessionContextOptional()
  const borrow = useBorrowSessionContextOptional()
  return useMemo(() => {
    if (!loop || !borrow || !walletId) return 0
    const rows = buildDashboardLoopRows(loop.positions, loop.markets)
    if (rows.length === 0) return 0
    const data = borrow.state.accounts[walletId] ? buildPortfolioBorrowData(borrow.state, walletId) : null
    const debts = (data?.debtPositions as DebtRowContext[] | undefined) ?? []
    const withDebt = new Set(debts.filter((debt) => debt.borrowedUsd > 0).map((debt) => debt.pool.id))
    const outside = loopsOutsideBorrow(rows, withDebt)
    return outside.collateralUsd - outside.debtUsd
  }, [borrow, loop, walletId])
}

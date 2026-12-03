"use client"

import { useMemo } from "react"
import { mapSwapTransactionHistoryToActivityRows } from "@/app/dashboard/swap-activity"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-context"
import { mapTransactionHistoryToActivityRows } from "@/app/lib/borrow-system/read-model"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"
import { buildLendActivityHistory } from "@/app/lib/lend-system/read-model"

/**
 * The product sessions' own Activity rows (Borrow, Lend and Swap, each once), the rows Portfolio's Activity rail passes
 * to `RecentActivity`, which merges them with the wallet's indexed activity. The account panel's Recent activity reads
 * the same rows, so its three rows are the rail's first three.
 */
export function useSessionActivityRows(): { walletId: string; rows: PortfolioActivityRow[] } {
  const avana = useAvanaSessions()
  const rows = useMemo(() => {
    const combined = [
      ...mapTransactionHistoryToActivityRows(avana.borrow.transactionHistory, avana.borrow.state.markets),
      ...buildLendActivityHistory(avana.lend.walletId, avana.lend.transactionHistory, avana.lend.state),
      ...mapSwapTransactionHistoryToActivityRows(avana.swap.transactionHistory),
    ]
    const seen = new Set<string>()
    return combined.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)))
  }, [
    avana.borrow.state.markets,
    avana.borrow.transactionHistory,
    avana.lend.state,
    avana.lend.transactionHistory,
    avana.lend.walletId,
    avana.swap.transactionHistory,
  ])
  return { walletId: avana.walletId, rows }
}

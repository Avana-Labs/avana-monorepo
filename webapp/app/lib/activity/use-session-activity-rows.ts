"use client"

import { useMemo } from "react"
import { mapSwapTransactionHistoryToActivityRows } from "@/app/dashboard/swap-activity"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-context"
import { mapTransactionHistoryToActivityRows } from "@/app/lib/borrow-system/read-model"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"
import { buildLendActivityHistory } from "@/app/lib/lend-system/read-model"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useSandboxActivity } from "@/app/lib/sandbox-mode/sandbox-activity"

/**
 * The product sessions' own Activity rows (Borrow, Lend and Swap, each once), plus in Sandbox the visitor's own
 * simulated actions (loops, deleverages, pledges, stakes...) from the Sandbox engine: the rows Portfolio's Activity rail
 * passes to `RecentActivity`, which merges them with the wallet's indexed activity. The account panel's Recent activity
 * reads the same rows, so its rows are the rail's first ones. One transaction is one row: a session row and the engine's
 * row for the same receipt keep the session's.
 */
export function useSessionActivityRows(): { walletId: string; rows: PortfolioActivityRow[]; loading: boolean } {
  const avana = useAvanaSessions()
  const sandbox = useIsSandbox()
  const { rows: sandboxRows, loading } = useSandboxActivity(sandbox)
  const rows = useMemo(() => {
    const combined = [
      ...mapTransactionHistoryToActivityRows(avana.borrow.transactionHistory, avana.borrow.state.markets),
      ...buildLendActivityHistory(avana.lend.walletId, avana.lend.transactionHistory, avana.lend.state),
      ...mapSwapTransactionHistoryToActivityRows(avana.swap.transactionHistory),
    ]
    const hashes = new Set(combined.map((row) => row.txHash.toLowerCase()).filter(Boolean))
    combined.push(...sandboxRows.filter((row) => !hashes.has(row.txHash.toLowerCase())))
    const seen = new Set<string>()
    return combined.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)))
  }, [
    avana.borrow.state.markets,
    avana.borrow.transactionHistory,
    avana.lend.state,
    avana.lend.transactionHistory,
    avana.lend.walletId,
    avana.swap.transactionHistory,
    sandboxRows,
  ])
  return { walletId: avana.walletId, rows, loading }
}

"use client"

import { useMemo } from "react"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { mapSwapTransactionHistoryToActivityRows } from "@/app/dashboard/swap-activity"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { mapTransactionHistoryToActivityRows } from "@/app/lib/borrow-system/read-model"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { buildLendActivityHistory } from "@/app/lib/lend-system/read-model"

/** The current Portfolio's Activity feed (pending rows included) in a square, shadowless rail card. */
export function ActivityRail() {
  const { t } = useTranslation()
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

  return (
    <section className="border border-border bg-background" aria-labelledby="portfolio2-activity-title">
      <div className="border-b border-border px-5 py-4">
        <h2 id="portfolio2-activity-title" className="text-[16px] font-medium text-foreground">
          {t("Activity")}
        </h2>
      </div>
      <div className="p-3 [&_[role=region]]:!rounded-none [&_[role=region]]:!border-0">
        <RecentActivity rows={rows} walletId={avana.walletId} pageSize={6} />
      </div>
    </section>
  )
}

"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { ArrowLeft } from "@/app/components/icons"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio/types"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

/** The full page's rows a page. */
export const ACTIVITY_PAGE_ROWS = 20

export type ActivityFilterId = "all" | "swap" | "lend" | "borrow" | "loop" | "rewards"

/** Loop actions are Borrow-product rows named by their kind. */
const LOOP_KINDS: ReadonlySet<string> = new Set(["loop", "deleverage", "closeLoop", "close"])

/** Whether a row belongs under a filter: its product, with a pool's rows under Borrow and a loop's under Loop. */
export function activityRowMatches(filter: ActivityFilterId, row: Pick<PortfolioActivityRow, "product" | "kind">): boolean {
  if (filter === "all") return true
  const loop = LOOP_KINDS.has(row.kind)
  if (filter === "loop") return loop
  if (filter === "borrow") return !loop && (row.product === "borrow" || row.product === "pool")
  return row.product === filter
}

/**
 * The wallet's whole Activity: the Portfolio rail's rows (same feed, same receipts), twenty a page under the numbered
 * pager, filtered by product.
 */
export function ActivityPageClient() {
  const { t } = useTranslation()
  const { rows, walletId } = useSessionActivityRows()
  const [filter, setFilter] = useState<ActivityFilterId>("all")
  const rowFilter = useMemo(
    () => (filter === "all" ? undefined : (row: PortfolioActivityRow) => activityRowMatches(filter, row)),
    [filter],
  )
  const filters: { id: ActivityFilterId; label: string }[] = [
    { id: "all", label: t("All") },
    { id: "swap", label: t("Swap") },
    { id: "lend", label: t("Earn") },
    { id: "borrow", label: t("Borrow") },
    { id: "loop", label: t("Loop") },
    { id: "rewards", label: t("Rewards") },
  ]

  return (
    <section aria-labelledby="activity-page-title" data-testid="activity-page">
      <Link
        href="/portfolio"
        className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t("Portfolio")}
      </Link>
      <h1 id="activity-page-title" className={SECTION_TITLE_CLASS}>
        {t("Activity")}
      </h1>
      <UnderlineTabStrip
        items={filters}
        value={filter}
        onChange={setFilter}
        ariaLabel={t("Activity filters")}
        className="mt-4"
        listClassName="w-max gap-6"
      />
      <div className="mt-2">
        <RecentActivity rows={rows} walletId={walletId} pageSize={ACTIVITY_PAGE_ROWS} filter={rowFilter} />
      </div>
    </section>
  )
}

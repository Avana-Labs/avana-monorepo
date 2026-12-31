"use client"

import { useCallback, useState } from "react"
import { PANEL_LIST_CLASS } from "@/app/components/hot-markets/hot-markets-card"
import { ArrowRight, ArrowRightLong } from "@/app/components/icons"
import Link from "next/link"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { RAIL_TITLE_CLASS, SECTION_COUNT_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { ACTIVITY_HREF } from "@/app/lib/activity/activity-href"

const RAIL_PAGE_ROWS = 6

/** The current Portfolio's Activity feed (pending rows included) as a flat rail section. Under lg: its title and More
    (the full Activity page), then six rows in a gray panel with a pager. From lg: the title over the feed's count, five
    flat rows that lead with what happened, then View all activity. */
export function ActivityRail() {
  const { t } = useTranslation()
  const avana = useAvanaSessions()
  const { rows, loading } = useSessionActivityRows()
  const [feed, setFeed] = useState<{ count: number; more: boolean } | null>(null)
  const onFeedRows = useCallback(
    (feedRows: readonly PortfolioActivityRow[], more: boolean) => setFeed({ count: feedRows.length, more }),
    [],
  )
  const count = feed && feed.count > 0 ? feed : null
  const countLabel = count
    ? count.count === 1 && !count.more
      ? t("1 transaction")
      : t("{count} transactions").replace("{count}", `${count.count}${count.more ? "+" : ""}`)
    : null

  return (
    <section aria-labelledby="portfolio2-activity-title">
      {/* The same title row as For you above it. */}
      <div className="flex h-10 items-center justify-between gap-3 pl-3 pr-3 lg:mb-2 lg:h-auto">
        <div className="min-w-0">
          <h2 id="portfolio2-activity-title" className={cn(RAIL_TITLE_CLASS, "mb-0")}>
            <span className="lg:hidden">{t("Recent activities")}</span>
            <span className="hidden lg:inline">{t("Recent activity")}</span>
          </h2>
          {countLabel ? (
            <p className={cn(SECTION_COUNT_CLASS, "hidden lg:block")} data-testid="activity-rail-count">
              {countLabel}
            </p>
          ) : null}
        </div>
        {/* No "⋯" menu to open first: it goes straight to the Activity page. */}
        <Link
          href={ACTIVITY_HREF}
          className="tap-area-y group relative inline-flex items-center gap-1.5 text-[14px] text-brand [--tap-min:32px] lg:hidden"
        >
          {t("More")}
          <span className="sr-only">: {t("Recent activities")}</span>
          <ArrowRightLong
            aria-hidden
            strokeWidth={1.5}
            className="size-[22px] transition-transform group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5"
          />
        </Link>
      </div>
      {/* Under lg the rows sit in the same gray panel as the markets' above; from lg both lists are flat. */}
      <RecentActivity
        rows={rows}
        loading={loading}
        walletId={avana.walletId}
        pageSize={RAIL_PAGE_ROWS}
        pager="plain"
        panelClassName={PANEL_LIST_CLASS}
        onFeedRows={onFeedRows}
        leadWithAction
      />
      {count ? (
        <Link
          href={ACTIVITY_HREF}
          className="group mx-3 mt-3 hidden items-center gap-1 rounded-full border border-border px-3.5 py-1.5 text-[13px] text-foreground transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex"
        >
          {t("View all activity")}
          <ArrowRight
            aria-hidden
            strokeWidth={2}
            className="size-3.5 transition-transform group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5"
          />
        </Link>
      ) : null}
    </section>
  )
}

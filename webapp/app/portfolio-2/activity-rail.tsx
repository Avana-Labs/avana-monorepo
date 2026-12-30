"use client"

import { PANEL_LIST_CLASS } from "@/app/components/hot-markets/hot-markets-card"
import { ArrowRightLong } from "@/app/components/icons"
import Link from "next/link"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { RAIL_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

const RAIL_PAGE_ROWS = 6

/** The current Portfolio's Activity feed (pending rows included) as a flat rail section: its title and More (the full Activity page), then the newest six rows split by hairlines, with no card around it. */
export function ActivityRail() {
  const { t } = useTranslation()
  const avana = useAvanaSessions()
  const { rows, loading } = useSessionActivityRows()

  return (
    <section aria-labelledby="portfolio2-activity-title">
      {/* The same title row as For you above it. */}
      <div className="flex h-10 items-center justify-between gap-3 pl-3 pr-3">
        <h2 id="portfolio2-activity-title" className={cn(RAIL_TITLE_CLASS, "mb-0")}>
          {t("Recent activities")}
        </h2>
        {/* No "⋯" menu to open first: it goes straight to the Activity page. */}
        <Link
          href="/activity"
          className="tap-area-y group relative inline-flex items-center gap-1.5 text-[14px] text-brand [--tap-min:32px]"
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
      {/* The rows sit in the same gray panel as the markets' above; the title and the pager stay outside it. */}
      <RecentActivity
        rows={rows}
        loading={loading}
        walletId={avana.walletId}
        pageSize={RAIL_PAGE_ROWS}
        pager="plain"
        panelClassName={PANEL_LIST_CLASS}
        splitNarrow
      />
    </section>
  )
}

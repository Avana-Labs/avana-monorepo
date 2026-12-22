"use client"

import { PANEL_LIST_CLASS } from "@/app/components/hot-markets/hot-markets-card"
import Link from "next/link"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { RAIL_TITLE_CLASS } from "@/app/lib/ui/type-scale"

/** The rail's rows a page: six, the newest first. */
const RAIL_PAGE_ROWS = 6

/**
 * The current Portfolio's Activity feed (pending rows included) as a flat rail section (V27): its title and Show more
 * (the full Activity page), then the newest six rows split by hairlines, with no card around it. A row reads its
 * action's icon, "Supply WBTC" over its age, and the amount; it opens its receipt. Older rows are on further pages,
 * under the detail pages' transaction table pager (UX6): reaching the last page reads the feed's next one, so the rail
 * never grows past six rows.
 */
export function ActivityRail() {
  const { t } = useTranslation()
  const avana = useAvanaSessions()
  // The account panel's Recent activity reads the same rows (AN-11), so both name every action alike.
  const { rows, loading } = useSessionActivityRows()

  return (
    <section aria-labelledby="portfolio2-activity-title">
      {/* The same title row and gray title as Hot markets above it. */}
      <div className="flex h-10 items-center justify-between gap-3 pl-3 pr-3">
        <h2 id="portfolio2-activity-title" className={RAIL_TITLE_CLASS}>
          {t("Activity")}
        </h2>
        {/* 21 Dec (Josue): no "⋯" menu to open first; Show more goes straight to the Activity page, as For you's did. */}
        <Link href="/activity" className="tap-area-y relative text-[13px] text-brand [--tap-min:32px] hover:underline">
          {t("Show more")}
        </Link>
      </div>
      {/* In the same gray panel as Hot markets' rows above (Josue, 22 Dec); the title row stays outside. */}
      <div className={PANEL_LIST_CLASS} data-testid="portfolio2-activity-panel">
        <RecentActivity rows={rows} loading={loading} walletId={avana.walletId} pageSize={RAIL_PAGE_ROWS} pager="plain" />
      </div>
    </section>
  )
}

"use client"

import { useCallback, useState } from "react"
import { ArrowUpRight, Eye, EyeOff, MoreHorizontal } from "@/app/components/icons"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { HEADER_ICON_BUTTON_CLASS } from "@/app/components/site-chrome/chrome-styles"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { useActiveChainExplorerBase } from "@/app/lib/activity/receipt-links"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { RAIL_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

/** The rail's rows until "View all": the newest six. */
const RAIL_ROWS = 6

/** "View all": every row the feed holds (it reads older pages up to its 200-row cap). */
const ALL_ROWS = 200

const WALLET_ADDRESS = /^0x[0-9a-fA-F]{40}$/

/**
 * The current Portfolio's Activity feed (pending rows included) as a flat rail section (V27): its title, then the newest
 * six rows split by hairlines, with no card around it. A row reads its action's icon, "Supply WBTC" over its age, and
 * the amount; it opens its receipt. "View all", at the title's right, shows every row.
 */
export function ActivityRail() {
  const { t } = useTranslation()
  const avana = useAvanaSessions()
  // The account panel's Recent activity reads the same rows (AN-11), so both name every action alike.
  const { rows } = useSessionActivityRows()
  const [showAll, setShowAll] = useState(false)
  const [feed, setFeed] = useState({ count: 0, hasMore: false })
  const onFeedSize = useCallback((count: number, hasMore: boolean) => setFeed({ count, hasMore }), [])
  const more = feed.count > RAIL_ROWS || feed.hasMore

  return (
    <section aria-labelledby="portfolio2-activity-title">
      {/* The same title row and gray title as Hot markets above it. */}
      <div className="flex h-10 items-center justify-between gap-3 pl-3">
        <h2 id="portfolio2-activity-title" className={RAIL_TITLE_CLASS}>
          {t("Activity")}
        </h2>
        <div className="flex items-center gap-1">
          {showAll || more ? (
            <button
              type="button"
              onClick={() => setShowAll((value) => !value)}
              aria-expanded={showAll}
              className="px-1 text-[13px] text-brand hover:underline"
            >
              {showAll ? t("Show less") : t("View all")}
            </button>
          ) : null}
          <ActivityMenu walletId={avana.walletId} />
        </div>
      </div>
      <RecentActivity
        rows={rows}
        walletId={avana.walletId}
        maxRows={showAll ? ALL_ROWS : RAIL_ROWS}
        onFeedSize={onFeedSize}
      />
    </section>
  )
}

/**
 * The card's "⋯" menu: hide or show amounts (the same setting as the settings panel), and the wallet's page on the
 * network's block explorer, which lists every transfer, including the ones the feed does not index (tokens received,
 * LP minted). No explorer link in Sandbox or on a network without a public explorer.
 */
function ActivityMenu({ walletId }: { walletId: string }) {
  const { t } = useTranslation()
  const { showDollarAmounts, toggleShowDollarAmounts } = useAmountDisplayPreferences()
  const sandbox = useIsSandbox()
  const explorerBase = useActiveChainExplorerBase()
  const explorerHref =
    !sandbox && explorerBase && WALLET_ADDRESS.test(walletId)
      ? `${explorerBase.replace(/\/+$/, "")}/address/${walletId}`
      : null

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={t("Activity options")} className={HEADER_ICON_BUTTON_CLASS}>
          <MoreHorizontal aria-hidden className="size-[18px]" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onSelect={toggleShowDollarAmounts}>
          {showDollarAmounts ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          {showDollarAmounts ? t("Hide balances") : t("Show balances")}
        </DropdownMenuItem>
        {explorerHref ? (
          <DropdownMenuItem asChild>
            <a href={explorerHref} target="_blank" rel="noopener noreferrer">
              <span className="flex-1">{t("View on explorer")}</span>
              <ArrowUpRight aria-hidden className="text-muted-foreground" />
            </a>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

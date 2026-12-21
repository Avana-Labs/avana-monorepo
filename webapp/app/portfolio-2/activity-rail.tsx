"use client"

import Link from "next/link"
import { PANEL_SURFACE_CLASS } from "@/app/components/card-surface-tokens"
import { ArrowUpRight, MoreHorizontal } from "@/app/components/icons"
import { HEADER_ICON_BUTTON_CLASS } from "@/app/components/site-chrome/chrome-styles"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { useActiveChainExplorerBase } from "@/app/lib/activity/receipt-links"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { RAIL_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

/** The rail's rows a page: six, the newest first. */
const RAIL_PAGE_ROWS = 6

const WALLET_ADDRESS = /^0x[0-9a-fA-F]{40}$/

/**
 * The current Portfolio's Activity feed (pending rows included) in its own gray panel (21 Dec, Josue): its title, then
 * the newest six rows, each a white rounded tile. A row reads its action's icon, "Supply WBTC" over its age, and
 * the amount; it opens its receipt. Older rows are on further pages, under the detail pages' transaction table pager
 * (UX6): reaching the last page reads the feed's next one, so the rail never grows past six rows.
 */
export function ActivityRail() {
  const { t } = useTranslation()
  const avana = useAvanaSessions()
  // The account panel's Recent activity reads the same rows (AN-11), so both name every action alike.
  const { rows, loading } = useSessionActivityRows()

  return (
    <section aria-labelledby="portfolio2-activity-title" className={PANEL_SURFACE_CLASS}>
      {/* The same title row as Hot markets above it, inside the panel. */}
      <div className="mb-2 flex h-7 items-center justify-between gap-3 pl-1">
        <h2 id="portfolio2-activity-title" className={RAIL_TITLE_CLASS}>
          {t("Activity")}
        </h2>
        <ActivityMenu walletId={avana.walletId} />
      </div>
      <RecentActivity
        rows={rows}
        loading={loading}
        walletId={avana.walletId}
        variant="tiles"
        pageSize={RAIL_PAGE_ROWS} pager="plain"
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
  const sandbox = useIsSandbox()
  const explorerBase = useActiveChainExplorerBase()
  const explorerHref =
    !sandbox && explorerBase && WALLET_ADDRESS.test(walletId)
      ? `${explorerBase.replace(/\/+$/, "")}/address/${walletId}`
      : null
  // UX29 (Josue, 5 Dec): hiding amounts is the header settings' job. Josue, 17 Dec ("this thing is useless"): the menu
  // opens the full Activity page first; the explorer link follows where the network has an explorer.

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={t("Activity options")} className={HEADER_ICON_BUTTON_CLASS}>
          <MoreHorizontal aria-hidden className="size-[18px]" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem asChild>
          <Link href="/transactions">
            <span className="flex-1">{t("View all")}</span>
          </Link>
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

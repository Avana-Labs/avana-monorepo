"use client"

import { useMemo } from "react"
import { ArrowUpRight, Eye, EyeOff, MoreHorizontal } from "@/app/components/icons"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { HEADER_ICON_BUTTON_CLASS } from "@/app/components/site-chrome/chrome-styles"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { mapSwapTransactionHistoryToActivityRows } from "@/app/dashboard/swap-activity"
import { useActiveChainExplorerBase } from "@/app/lib/activity/receipt-links"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { mapTransactionHistoryToActivityRows } from "@/app/lib/borrow-system/read-model"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { buildLendActivityHistory } from "@/app/lib/lend-system/read-model"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

/** Rows per page of the rail, as on the approved mockup (v4): "1–6 of 24". */
const RAIL_PAGE_SIZE = 6

const WALLET_ADDRESS = /^0x[0-9a-fA-F]{40}$/

/**
 * The current Portfolio's Activity feed (pending rows included) in a square, shadowless rail card, in v4's compact rows
 * (the token, "Supply WBTC", its age, the amount; P27), paged six rows at a time with the shown range ("1–6 of 24")
 * under the rows. A row opens its receipt. Its rows are the feed's large ones (P31): 36px icons in 64px rows, so the
 * rail keeps its weight beside the compact chart.
 */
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
    <section className="overflow-hidden rounded-radius-card border border-border bg-background" aria-labelledby="portfolio2-activity-title">
      {/* The same 48px header and 16px section title (DS1) as Hot markets above it. */}
      <div className="flex h-12 items-center justify-between gap-3 border-b border-border pl-5 pr-3">
        <h2 id="portfolio2-activity-title" className={SECTION_TITLE_CLASS}>
          {t("Activity")}
        </h2>
        <ActivityMenu walletId={avana.walletId} />
      </div>
      {/* v4's rows run edge to edge, each padded 14px 18px (the large rows), over the pager's rule. */}
      <div>
        <RecentActivity rows={rows} walletId={avana.walletId} pageSize={RAIL_PAGE_SIZE} rowSize="large" />
      </div>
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

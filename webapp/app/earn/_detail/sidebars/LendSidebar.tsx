"use client"

import * as React from "react"
import { ActionLoadingSymbolsContext } from "@/app/components/action-page/action-session-loading"
import type { LendMarketDetail } from "@/app/lib/lend-detail"
import { ResponsiveLendAction } from "@/app/components/action-page/responsive-lend-action"
import { LazySidebarSwapAction as SidebarSwapAction } from "@/app/components/action-page/lazy-sidebar-swap-action"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import {
  DetailRailFrame,
  LEND_RAIL_TOP,
  LEND_TAB_ITEMS,
  SIDEBAR_CLASS,
  useDetailRailTab,
} from "@/app/borrow/_detail/sidebars/SidebarShell"

export { LEND_TAB_ITEMS }

type Props = { detail: LendMarketDetail; className?: string }

type SidebarTab = (typeof LEND_TAB_ITEMS)[number]["id"]

const LEND_TAB_IDS: readonly SidebarTab[] = LEND_TAB_ITEMS.map((item) => item.id)

export function LendSidebar({ detail, className }: Props) {
  const { t } = useTranslation()
  return (
    <aside
      className={cn(SIDEBAR_CLASS, className)}
      aria-label={t("Lend {name}").replace("{name}", detail.hero.name)}
    >
      <LendActionRail detail={detail} className={LEND_RAIL_TOP} />
    </aside>
  )
}

/** The rail draws the frame the page's loading shell copies (DetailRailFrame), so the shell's tabs sit where these do. */
function LendActionRail({ detail, className }: Props) {
  const marketId = detail.row.marketId
  const closeHref = `/earn/assets/${marketId}`
  const [tab, setTab] = useDetailRailTab<SidebarTab>("deposit", LEND_TAB_IDS)
  // A row read before its asset is hydrated has no symbol yet: the loading card then shows no token.
  const symbol = (detail.row.asset as { symbol?: string } | undefined)?.symbol
  const loadingSymbols = React.useMemo(() => (symbol ? [symbol] : []), [symbol])

  return (
    <ActionLoadingSymbolsContext.Provider value={loadingSymbols}>
    <DetailRailFrame items={LEND_TAB_ITEMS} tab={tab} onTabChange={setTab} ariaLabel="Lend actions" className={className}>
      {/* Keyed per tab so each form mounts fresh. Unkeyed, React reused one instance: after a
          failed deposit the Withdraw tab inherited the amount and the "error" stage, whose
          in-place retry submitted the withdraw without a review step. */}
      {tab === "deposit" ? (
        <ResponsiveLendAction key="deposit" kind="deposit" market={marketId} closeHref={closeHref} sidebar />
      ) : tab === "withdraw" ? (
        <ResponsiveLendAction key="withdraw" kind="withdraw" market={marketId} closeHref={closeHref} sidebar />
      ) : (
        <SidebarSwapAction key="swap" symbols={[detail.row.asset.symbol]} returnHref={closeHref} />
      )}
    </DetailRailFrame>
    </ActionLoadingSymbolsContext.Provider>
  )
}

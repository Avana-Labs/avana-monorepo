"use client"

import {
  ActionLoadingDebtSymbolContext,
  ActionLoadingSymbolsContext,
} from "@/app/components/action-page/action-session-loading"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import { ResponsiveLoopAction } from "@/app/components/action-page/responsive-loop-action"
import { LazySidebarSwapAction as SidebarSwapAction } from "@/app/components/action-page/lazy-sidebar-swap-action"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import {
  DetailRailFrame,
  LOOP_TAB_ITEMS,
  RAIL_TOP,
  SIDEBAR_CLASS,
  useDetailRailTab,
} from "@/app/borrow/_detail/sidebars/SidebarShell"
import { marketHref } from "@/app/lib/market-address/book"

export { LOOP_TAB_ITEMS }

type Props = { detail: LoopMarketDetail; className?: string; hideActions?: boolean }

type SidebarTab = (typeof LOOP_TAB_ITEMS)[number]["id"]

const LOOP_TAB_IDS: readonly SidebarTab[] = LOOP_TAB_ITEMS.map((item) => item.id)

export function MarketSidebar({ detail, className, hideActions = false }: Props) {
  const { t } = useTranslation()
  return (
    <aside className={cn(SIDEBAR_CLASS, className)} aria-label={`${t("Leverage")} ${detail.hero.name}`}>
      {hideActions ? null : <MarketActionRail detail={detail} className={RAIL_TOP} embedActions />}
    </aside>
  )
}

function MarketActionRail({ detail, className, embedActions = false }: Props & { embedActions?: boolean }) {
  const marketId = detail.id
  const closeHref = marketHref("loop", marketId)
  const [tab, setTab] = useDetailRailTab<SidebarTab>("loop", LOOP_TAB_IDS)

  return (
    <ActionLoadingSymbolsContext.Provider value={[detail.market.token0.symbol, detail.market.token1.symbol]}>
    <ActionLoadingDebtSymbolContext.Provider value={detail.market.debt?.symbol ?? null}>
    <DetailRailFrame
      items={LOOP_TAB_ITEMS}
      tab={tab}
      onTabChange={setTab}
      ariaLabel="Leverage actions"
      className={className}
    >
      {(["loop", "deleverage", "close"] as const).map((kind) =>
        tab === kind ? (
          embedActions ? (
            <ResponsiveLoopAction
              key={kind}
              kind={kind}
              market={marketId}
              initialMarket={detail.market}
              closeHref={closeHref}
              sidebar
              onRequestClose={kind === "deleverage" ? () => setTab("close") : undefined}
            />
          ) : (
            <ActionPageLaunchCta key={kind} product="loop" kind={kind} market={marketId} returnTo={closeHref} />
          )
        ) : null,
      )}
      {tab === "swap" ? (
        <SidebarSwapAction
          key="swap"
          symbols={[detail.market.token0.symbol, detail.market.token1.symbol]}
          returnHref={closeHref}
        />
      ) : null}
    </DetailRailFrame>
    </ActionLoadingDebtSymbolContext.Provider>
    </ActionLoadingSymbolsContext.Provider>
  )
}

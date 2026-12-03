"use client"

import * as React from "react"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import { ResponsiveLoopAction } from "@/app/components/action-page/responsive-loop-action"
import { ActionPanelHeaderSlotProvider } from "@/app/components/action-page/action-settings-popover"
import { LazySidebarSwapAction as SidebarSwapAction } from "@/app/components/action-page/lazy-sidebar-swap-action"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { DetailRailFrame, LOOP_TAB_ITEMS, RAIL_TOP, SIDEBAR_CLASS } from "@/app/borrow/_detail/sidebars/SidebarShell"

export { LOOP_TAB_ITEMS }

type Props = { detail: LoopMarketDetail; className?: string; hideActions?: boolean }

type SidebarTab = (typeof LOOP_TAB_ITEMS)[number]["id"]

export function MarketSidebar({ detail, className, hideActions = false }: Props) {
  const { t } = useTranslation()
  return (
    <aside className={cn(SIDEBAR_CLASS, className)} aria-label={`${t("Loop")} ${detail.hero.name}`}>
      {hideActions ? null : <MarketActionRail detail={detail} className={RAIL_TOP} embedActions />}
    </aside>
  )
}

/** The rail draws the frame the page's loading shell copies (DetailRailFrame), so the shell's tabs sit where these do. */
function MarketActionRail({ detail, className, embedActions = false }: Props & { embedActions?: boolean }) {
  const marketId = detail.id
  const closeHref = `/loop/markets/${marketId}`
  const [tab, setTab] = React.useState<SidebarTab>("loop")
  // The action's own header controls (the settings gear) render on the tabs' line.
  const [headerSlot, setHeaderSlot] = React.useState<HTMLDivElement | null>(null)

  React.useEffect(() => {
    setTab("loop")
  }, [detail.id])

  return (
    <ActionPanelHeaderSlotProvider node={headerSlot}>
      <DetailRailFrame
        items={LOOP_TAB_ITEMS}
        tab={tab}
        onTabChange={setTab}
        ariaLabel="Loop actions"
        headerSlotRef={setHeaderSlot}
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
    </ActionPanelHeaderSlotProvider>
  )
}

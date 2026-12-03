"use client"

import * as React from "react"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import { ResponsiveLoopAction } from "@/app/components/action-page/responsive-loop-action"
import { ActionPanelHeaderSlotProvider } from "@/app/components/action-page/action-settings-popover"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"
import { LazySidebarSwapAction as SidebarSwapAction } from "@/app/components/action-page/lazy-sidebar-swap-action"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { ActionTabPanel } from "@/app/components/action-page/action-page-tabs"

type Props = { detail: LoopMarketDetail; className?: string; hideActions?: boolean }

type SidebarTab = "loop" | "deleverage" | "close" | "swap"

// The action stays alone in its panel: getting the pair's tokens is the Swap tab, never a link under the card.
export const LOOP_TAB_ITEMS = [
  { id: "loop", label: "Loop" },
  { id: "deleverage", label: "Deleverage" },
  { id: "close", label: "Close" },
  { id: "swap", label: "Swap" },
] as const

export function MarketSidebar({ detail, className, hideActions = false }: Props) {
  const { t } = useTranslation()
  return (
    <aside className={cn("flex w-full flex-col gap-12", className)} aria-label={`${t("Loop")} ${detail.hero.name}`}>
      {hideActions ? null : <MarketActionRail detail={detail} className="mt-6" embedActions />}
    </aside>
  )
}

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
    <div className={cn("flex w-full flex-col", className)}>
      <div className="flex items-center justify-between gap-2">
        <DetailActionTabs items={LOOP_TAB_ITEMS} value={tab} onChange={setTab} ariaLabel="Loop actions" />
        <div ref={setHeaderSlot} className="flex shrink-0 items-center" />
      </div>

      <ActionPanelHeaderSlotProvider node={headerSlot}>
        <ActionTabPanel items={LOOP_TAB_ITEMS} onSwitch={setTab}>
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
        </ActionTabPanel>
      </ActionPanelHeaderSlotProvider>
    </div>
  )
}

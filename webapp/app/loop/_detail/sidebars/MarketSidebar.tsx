"use client"

import * as React from "react"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import { ResponsiveLoopAction } from "@/app/components/action-page/responsive-loop-action"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

type Props = { detail: LoopMarketDetail; className?: string; hideActions?: boolean }

type SidebarTab = "loop" | "deleverage" | "close"

const LOOP_TAB_ITEMS = [
  { id: "loop", label: "Loop" },
  { id: "deleverage", label: "Deleverage" },
  { id: "close", label: "Close" },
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

  React.useEffect(() => {
    setTab("loop")
  }, [detail.id])

  return (
    <div className={cn("flex w-full flex-col", className)}>
      <DetailActionTabs items={LOOP_TAB_ITEMS} value={tab} onChange={setTab} ariaLabel="Loop actions" />

      <div className="mt-3">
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
      </div>
    </div>
  )
}

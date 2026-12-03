"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import type { AssetDetail } from "@/app/lib/borrow-detail"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import { ResponsiveBorrowAction } from "@/app/components/action-page/responsive-borrow-action"
import { ActionLoadingPanel, ActionSessionUnavailable } from "@/app/components/action-page/action-session-loading"
import { DetailSidebarActionCard } from "@/app/components/action-page/detail-sidebar-action-card"
import { PendingAmountScopeContext } from "@/app/components/action-page/pending-amount"
import { useMarketsLoadState } from "@/app/lib/avana-session/use-markets-load-state"
import { LazySidebarSwapAction as SidebarSwapAction } from "@/app/components/action-page/lazy-sidebar-swap-action"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import type { HomeAssetVisual, HomeCollateralPool } from "@/app/lib/borrow-system/home-contracts"
import type { BorrowPoolRow } from "@/app/lib/data/borrow-domain"
import { ASSET_TAB_ITEMS, DetailRailFrame, RAIL_TOP, SIDEBAR_CLASS, useDetailRailTab } from "./SidebarShell"

type Props = { detail: AssetDetail; className?: string }

type SidebarTab = (typeof ASSET_TAB_ITEMS)[number]["id"]

const ASSET_TAB_IDS: readonly SidebarTab[] = ASSET_TAB_ITEMS.map((item) => item.id)

export function AssetTokenSidebar({ detail, className }: Props) {
  return (
    <div className={cn(SIDEBAR_CLASS, className)}>
      <TokenRail detail={detail} className={RAIL_TOP} embedActions />
    </div>
  )
}

/** The rail draws the frame the page's loading shell copies (DetailRailFrame), so the shell's tabs sit where these do. */
function AssetRailFrame({
  tab,
  onTabChange,
  className,
  children,
}: {
  tab: SidebarTab
  onTabChange: (tab: SidebarTab) => void
  className?: string
  children: React.ReactNode
}) {
  return (
    <DetailRailFrame
      items={ASSET_TAB_ITEMS}
      tab={tab}
      onTabChange={onTabChange}
      ariaLabel="Asset actions"
      className={className}
    >
      {children}
    </DetailRailFrame>
  )
}

export function AssetTokenActions({ detail, className }: Props) {
  return <TokenRail detail={detail} className={className} />
}

function TokenRail({
  detail,
  className,
  embedActions = false,
}: {
  detail: AssetDetail
  className?: string
  embedActions?: boolean
}) {
  // Borrow-section asset detail: always show the normal Borrow/Repay action card.
  // Missing collateral is handled inline on the card via ActionOutcomeBanner.
  const [tab, setTab] = useDetailRailTab<SidebarTab>("borrow", ASSET_TAB_IDS)
  const closeHref = `/borrow/assets/${detail.row.id}`
  const session = useBorrowSessionContextOptional()
  const sessionLoad = useMarketsLoadState(!embedActions || !!session, 0)
  const fallbackMarket = React.useMemo(
    () => session?.marketSummaries.find((market) => detail.row.marketIds.includes(market.id)) ?? null,
    [detail.row.marketIds, session?.marketSummaries],
  )
  const borrowContext = React.useMemo<HomeCollateralPool | null>(() => {
    const suppliedPool = session?.collateralPools.find((pool) => detail.row.marketIds.includes(pool.id))
    if (suppliedPool) return suppliedPool
    return fallbackMarket ? toHomeCollateralPool(fallbackMarket) : null
  }, [detail.row.marketIds, fallbackMarket, session?.collateralPools])

  if (!session && embedActions) {
    // In the sidebar's card, as the loaded action and the loading shell draw it, so the card keeps its boxes (T3).
    return (
      <AssetRailFrame tab={tab} onTabChange={setTab} className={className}>
        {tab === "swap" ? (
          <SidebarSwapAction key="swap" symbols={[detail.hero.symbol]} returnHref={closeHref} />
        ) : (
          // Under the action the real form keys its amount by (ResponsiveDetailAction), so what is typed carries over.
          <PendingAmountScopeContext.Provider value={`borrow:${tab}:${detail.row.id}`}>
            <DetailSidebarActionCard>
              {sessionLoad === "failed" ? (
                <ActionSessionUnavailable />
              ) : (
                <ActionLoadingPanel label={tab === "borrow" ? "Borrow" : "Repay"} />
              )}
            </DetailSidebarActionCard>
          </PendingAmountScopeContext.Provider>
        )}
      </AssetRailFrame>
    )
  }

  return (
    <AssetRailFrame tab={tab} onTabChange={setTab} className={className}>
        {tab === "borrow" ? (
          embedActions ? (
            <ResponsiveBorrowAction
              kind="borrow"
              market={borrowContext?.id}
              asset={detail.row.id}
              closeHref={closeHref}
              sidebar
            />
          ) : (
            <ActionPageLaunchCta
              product="borrow"
              kind="borrow"
              market={borrowContext?.id}
              asset={detail.row.id}
              returnTo={closeHref}
            />
          )
        ) : null}

        {tab === "repay" ? (
          embedActions ? (
            <ResponsiveBorrowAction
              kind="repay"
              market={borrowContext?.id}
              asset={detail.row.id}
              closeHref={closeHref}
              sidebar
            />
          ) : (
            <ActionPageLaunchCta
              product="borrow"
              kind="repay"
              market={borrowContext?.id}
              asset={detail.row.id}
              returnTo={closeHref}
            />
          )
        ) : null}

        {tab === "swap" ? <SidebarSwapAction key="swap" symbols={[detail.hero.symbol]} returnHref={closeHref} /> : null}
    </AssetRailFrame>
  )
}

function toHomeCollateralPool(row: BorrowPoolRow): HomeCollateralPool {
  return {
    id: row.id,
    name: row.name,
    venue: row.venue,
    category: row.feeTier,
    collateralUsd: row.collateralExampleUsd,
    maxLtv: row.ltv,
    borrowPowerUsd: Math.round(row.collateralExampleUsd * (row.ltv / 100)),
    liquidationUsd: Math.round(row.collateralExampleUsd * ((row.ltv + 10) / 100)),
    pairApr: (row.aprMin + row.aprMax) / 2,
    visuals: row.visuals.map((visual) => ({
      symbol: visual.symbol,
      shortLabel: visual.shortLabel,
      bgClassName: visual.bgClass,
      textClassName: visual.textClass,
    })) as [HomeAssetVisual, HomeAssetVisual],
  }
}

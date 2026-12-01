"use client"

import * as React from "react"
import dynamic from "next/dynamic"
import type { PoolDetail } from "@/app/lib/borrow-detail"
import { ResponsiveBorrowAction } from "@/app/components/action-page/responsive-borrow-action"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"
import type { HomeAssetVisual, HomeCollateralPool } from "@/app/lib/borrow-system/home-contracts"
import { cn } from "@/lib/utils"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"

const PledgedLiquidityIncrease = dynamic(() =>
  import("./PledgedLiquidityIncrease").then((mod) => mod.PledgedLiquidityIncrease),
)

type Props = {
  detail: PoolDetail
  className?: string
}

type SidebarTab = "pledge" | "remove" | "claim" | "increase"

const POOL_TAB_ITEMS = [
  { id: "pledge", label: "Pledge" },
  { id: "remove", label: "Remove" },
  { id: "claim", label: "Claim" },
] as const

export function PoolBorrowSidebar({ detail, className }: Props) {
  return (
    <div className={cn("flex w-full flex-col gap-12", className)}>
      <PoolActionRail detail={detail} className="mt-6" embedActions />
    </div>
  )
}

export function PoolBorrowActions({ detail, className }: Props) {
  const { t } = useTranslation()
  return (
    <div
      className={cn("flex w-full flex-col gap-4", className)}
      aria-label={t("Manage {name}").replace("{name}", detail.hero.name)}
    >
      <PoolActionRail detail={detail} />
    </div>
  )
}

export function useIncreasePositions(detail: PoolDetail) {
  const session = useBorrowSessionContextOptional()
  const { authedWallet } = useSiweAuth()
  const pledgedPositions = authedWallet
    ? (session?.state.accounts[authedWallet]?.collateralPositions ?? []).filter((position) => position.marketId === detail.id && position.positionKey)
    : []
  return { authedWallet, pledgedPositions }
}

function PoolActionRail({ detail, className, embedActions = false }: Props & { embedActions?: boolean }) {
  const [tab, setTab] = React.useState<SidebarTab>("pledge")
  const session = useBorrowSessionContextOptional()
  const { authedWallet, pledgedPositions } = useIncreasePositions(detail)
  const tabs: readonly { id: SidebarTab; label: string }[] = pledgedPositions.length || tab === "increase"
    ? [...POOL_TAB_ITEMS, { id: "increase", label: "Increase" }]
    : POOL_TAB_ITEMS
  const closeHref = `/borrow/markets/${detail.id}`

  const pool = React.useMemo(
    () => session?.collateralPools.find((entry) => entry.id === detail.id) ?? resolvePool(detail),
    [detail, session?.collateralPools],
  )

  React.useEffect(() => {
    setTab("pledge")
  }, [detail.id])

  return (
    <div className={cn("flex w-full flex-col", className)}>
      <DetailActionTabs items={tabs} value={tab} onChange={setTab} ariaLabel="Pool actions" />

      <div className="mt-3">
        {tab === "pledge" ? (
          embedActions ? (
            <ResponsiveBorrowAction kind="supply" market={pool.id} closeHref={closeHref} sidebar />
          ) : (
            <ActionPageLaunchCta product="borrow" kind="supply" market={pool.id} returnTo={closeHref} />
          )
        ) : null}

        {tab === "remove" ? (
          embedActions ? (
            <ResponsiveBorrowAction kind="remove" market={pool.id} closeHref={closeHref} sidebar />
          ) : (
            <ActionPageLaunchCta product="borrow" kind="remove" market={pool.id} returnTo={closeHref} />
          )
        ) : null}

        {tab === "claim" ? (
          embedActions ? (
            <ResponsiveBorrowAction kind="claim" market={pool.id} closeHref={closeHref} sidebar />
          ) : (
            <ActionPageLaunchCta product="borrow" kind="claim" market={pool.id} returnTo={closeHref} />
          )
        ) : null}
        {tab === "increase" && authedWallet ? (
          <PledgedLiquidityIncrease key={`${authedWallet}:${pool.id}`} wallet={authedWallet} marketId={pool.id} positions={pledgedPositions} />
        ) : null}
      </div>
    </div>
  )
}

function resolvePool(detail: PoolDetail): HomeCollateralPool {
  // No wallet position is read yet, so the pool carries no collateral or borrow power.
  return {
    id: detail.id,
    name: detail.hero.name,
    venue: detail.hero.venue,
    category: detail.hero.feeTier ?? detail.hero.venue,
    collateralUsd: 0,
    maxLtv: detail.row.ltv,
    borrowPowerUsd: 0,
    liquidationUsd: 0,
    pairApr: (detail.row.aprMin + detail.row.aprMax) / 2,
    visuals: [toHomeVisual(detail.hero.visuals[0]), toHomeVisual(detail.hero.visuals[1])],
  }
}

function toHomeVisual(v: PoolDetail["hero"]["visuals"][number]): HomeAssetVisual {
  return {
    symbol: v.symbol,
    shortLabel: v.shortLabel,
    bgClassName: v.bgClass,
    textClassName: v.textClass,
  }
}

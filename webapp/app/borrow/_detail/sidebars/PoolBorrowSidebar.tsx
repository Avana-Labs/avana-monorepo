"use client"

import { ActionLoadingSymbolsContext } from "@/app/components/action-page/action-session-loading"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import * as React from "react"
import { preloadedComponent } from "@/app/components/preloaded-component"
import type { PoolDetail } from "@/app/lib/borrow-detail"
import { ResponsiveBorrowAction } from "@/app/components/action-page/responsive-borrow-action"
import { ActionPageLaunchCta } from "@/app/components/action-page/action-page-launch-cta"
import type { HomeAssetVisual, HomeCollateralPool } from "@/app/lib/borrow-system/home-contracts"
import { cn } from "@/lib/utils"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { bandForAction, poolNftOptions, type PoolNftOption } from "@/app/lib/borrow-system/pool-groups"
import {
  DetailRailFrame,
  poolTabItems,
  RAIL_TOP,
  SIDEBAR_CLASS,
  useDetailRailTab,
} from "./SidebarShell"

// Drawn in place once downloaded: never suspends the sidebar to the page's loading stand-in.
const PledgedLiquidityIncrease = preloadedComponent(
  () => import("./PledgedLiquidityIncrease").then((mod) => mod.PledgedLiquidityIncrease),
  () => null,
)

type Props = {
  detail: PoolDetail
  /** The pool's band market slugs, canonical first; the page's market alone when not given. */
  bandSlugs?: readonly string[]
  className?: string
}

type SidebarTab = "pledge" | "remove" | "increase" | "claim"

const POOL_TAB_IDS: readonly SidebarTab[] = ["pledge", "remove", "increase", "claim"]

export function PoolBorrowSidebar({ detail, bandSlugs, className }: Props) {
  return (
    <div className={cn(SIDEBAR_CLASS, className)}>
      <PoolActionRail detail={detail} bandSlugs={bandSlugs} className={RAIL_TOP} embedActions />
    </div>
  )
}

export function PoolBorrowActions({ detail, bandSlugs, className }: Props) {
  const { t } = useTranslation()
  return (
    <div
      className={cn("flex w-full flex-col gap-4", className)}
      aria-label={t("Manage {name}").replace("{name}", detail.hero.name)}
    >
      <PoolActionRail detail={detail} bandSlugs={bandSlugs} />
    </div>
  )
}

/** The wallet's pledged NFTs in any band of the pool, the largest first (C15), with each one's value in USD. */
export function useIncreasePositions(detail: PoolDetail, bandSlugs?: readonly string[]) {
  const session = useBorrowSessionContextOptional()
  const { authedWallet } = useSiweAuth()
  const bands = bandSlugs?.length ? bandSlugs : [detail.id]
  const markets = session?.state.markets
  const options = authedWallet ? poolNftOptions(session?.state.accounts[authedWallet], bands, markets) : []
  const positions = authedWallet ? (session?.state.accounts[authedWallet]?.collateralPositions ?? []) : []
  const pledgedPositions = options.flatMap((option) =>
    option.source === "pledged" ? positions.filter((position) => position.positionKey === option.positionKey) : [],
  )
  const pledgedValuesUsd = Object.fromEntries(
    options.flatMap((option) => {
      const position = positions.find((entry) => entry.positionKey === option.positionKey)
      return option.source === "pledged" && position && option.valueUsd6 != null
        ? [[position.id, Number(option.valueUsd6) / 1e6] as const]
        : []
    }),
  )
  return { authedWallet, pledgedPositions, pledgedValuesUsd }
}

/**
 * The band an action on the pool page runs in, from the NFT it acts on: a pledged NFT's recorded market, or the band
 * routeOf gives the wallet's unpledged LP. The user picks an NFT, never a band.
 */
export function usePoolBand(detail: PoolDetail, bandSlugs?: readonly string[]) {
  const session = useBorrowSessionContextOptional()
  const { authedWallet } = useSiweAuth()
  const bands = React.useMemo(() => (bandSlugs?.length ? [...bandSlugs] : [detail.id]), [bandSlugs, detail.id])
  const account = authedWallet ? session?.state.accounts[authedWallet] : null
  const markets = session?.state.markets
  const options = React.useMemo(() => poolNftOptions(account, bands, markets), [account, bands, markets])
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const bandFor = React.useCallback(
    (kind: "supply" | "remove" | "claim" | "increase") => bandForAction(kind, options, bands, selectedId),
    [bands, options, selectedId],
  )
  return { bands, options, selectedId, setSelectedId, bandFor }
}

/** The NFT picker of the pool sidebar, shown when the wallet's NFTs sit in more than one band. */
function PoolNftPicker({
  options,
  selectedId,
  onSelect,
}: {
  options: readonly PoolNftOption[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  // A pledged NFT shows its value too, as every position picker does (C15).
  const label = (option: PoolNftOption) =>
    option.source === "pledged"
      ? `${t("Pledged NFT {id}").replace("{id}", `${option.positionKey?.slice(0, 6)}…${option.positionKey?.slice(-4)}`)}${
          option.valueUsd6 != null ? ` · ${compact(Number(option.valueUsd6) / 1e6)}` : ""
        }`
      : t("Unpledged LP · {value}").replace("{value}", compact(Number(option.walletUsd6 ?? 0n) / 1e6))
  return (
    <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label={t("Choose a position")}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={selectedId === option.id}
          onClick={() => onSelect(option.id)}
          className={cn(
            "whitespace-nowrap rounded-full border px-3 py-1 text-[12px] transition-colors",
            selectedId === option.id
              ? "border-foreground text-foreground"
              : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          {label(option)}
        </button>
      ))}
    </div>
  )
}

function PoolActionRail({ detail, bandSlugs, className, embedActions = false }: Props & { embedActions?: boolean }) {
  const [tab, setTab] = useDetailRailTab<SidebarTab>("pledge", POOL_TAB_IDS)
  const session = useBorrowSessionContextOptional()
  const { authedWallet, pledgedPositions, pledgedValuesUsd } = useIncreasePositions(detail, bandSlugs)
  const band = usePoolBand(detail, bandSlugs)
  const actionKind = tab === "pledge" ? "supply" : tab
  const bandId = band.bandFor(actionKind)
  // Only the NFTs this tab acts on: unpledged LP to pledge, pledged NFTs otherwise.
  const tabOptions = band.options.filter((option) => (actionKind === "supply") === (option.source === "wallet"))
  // Increase picks its pledged NFT by value on its own card.
  const showPicker =
    tab !== "increase" && band.bands.length > 1 && new Set(tabOptions.map((option) => option.marketId)).size > 1
  // Increase adds tokens to a pledged Uniswap NFT on chain; Sandbox pledges have no NFT, so it showed "Pledge LP" with
  // an LP pledged (S13). Sandbox adds collateral through Pledge.
  const sandbox = useIsSandbox()
  const tabs: readonly { id: SidebarTab; label: string }[] = poolTabItems(sandbox)
  const closeHref = `/borrow/collateral/${detail.id}`

  const pool = React.useMemo(
    () =>
      session?.collateralPools.find((entry) => entry.id === bandId) ?? {
        ...resolvePool(detail),
        id: bandId || detail.id,
      },
    [bandId, detail, session?.collateralPools],
  )

  const lpPairSymbols = React.useMemo(() => {
    const [token0, token1] = pool.visuals ?? []
    return token0?.symbol && token1?.symbol ? ([token0.symbol, token1.symbol] as const) : undefined
  }, [pool.visuals])

  // The rail draws the frame the page's loading shell copies (DetailRailFrame), so the shell's tabs sit where these do.
  return (
    <ActionLoadingSymbolsContext.Provider value={lpPairSymbols ?? null}>
    <DetailRailFrame items={tabs} tab={tab} onTabChange={setTab} ariaLabel="Pool actions" className={className}>
        {showPicker ? (
          <PoolNftPicker options={tabOptions} selectedId={band.selectedId} onSelect={band.setSelectedId} />
        ) : null}
        {tab === "pledge" ? (
          embedActions ? (
            <ResponsiveBorrowAction key={pool.id} kind="supply" market={pool.id} closeHref={closeHref} sidebar lpPairSymbols={lpPairSymbols} />
          ) : (
            <ActionPageLaunchCta product="borrow" kind="supply" market={pool.id} returnTo={closeHref} />
          )
        ) : null}

        {/* With nothing pledged, Remove, Increase and Collect still show their card (spec decision 3): Increase's and
            Collect's button pledges, Remove's reads "No LP pledged", disabled. */}
        {tab === "remove" ? (
          embedActions ? (
            <ResponsiveBorrowAction key={pool.id} kind="remove" market={pool.id} closeHref={closeHref} sidebar lpPairSymbols={lpPairSymbols} />
          ) : (
            <ActionPageLaunchCta product="borrow" kind="remove" market={pool.id} returnTo={closeHref} />
          )
        ) : null}

        {tab === "claim" ? (
          embedActions ? (
            <ResponsiveBorrowAction key={pool.id} kind="claim" market={pool.id} closeHref={closeHref} sidebar />
          ) : (
            <ActionPageLaunchCta product="borrow" kind="claim" market={pool.id} returnTo={closeHref} />
          )
        ) : null}
        {tab === "increase" && !sandbox ? (
          <PledgedLiquidityIncrease
            key={`${authedWallet ?? "guest"}:${detail.id}`}
            wallet={authedWallet ?? ""}
            marketId={pool.id}
            positions={pledgedPositions}
            valuesUsd={pledgedValuesUsd}
            closeHref={closeHref}
            onPledge={() => setTab("pledge")}
            pairSymbols={lpPairSymbols}
          />
        ) : null}
    </DetailRailFrame>
    </ActionLoadingSymbolsContext.Provider>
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

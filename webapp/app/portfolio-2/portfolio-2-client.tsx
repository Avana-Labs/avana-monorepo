"use client"

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { formatChartPointLabel } from "@/app/components/charts/format"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { DashboardAccessNotice } from "@/app/dashboard/dashboard-access-notice"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { BelowFirstScreen, useAfterFirstFrame } from "@/app/lib/navigation/first-screen"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { TAB_CLASS, TAB_FILL_LIST_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { usePortfolioHistory } from "./chart/use-portfolio-history"
import { learnReservePx, railIsBelowFirstScreen, STACKED_RAIL_RESERVE_PX } from "./first-screen-layout"
import { LearnSection } from "./learn-section"
import { PortfolioPhoneBar, PortfolioPhoneBarSpace } from "./phone-bar"
import { FitFigureCompactFirst } from "@/app/lib/ui/fit-figure"
import { PortfolioGreeting, PortfolioHero } from "./portfolio-hero"
import { PortfolioRail } from "./portfolio-rail"
import { BorrowTab, borrowTabTotals } from "./tabs/borrow-tab"
import { depositMarketId, EarnTab, openDeposits } from "./tabs/earn-tab"
import { LoopTab } from "./tabs/loop-tab"
import { WalletTab } from "./tabs/wallet-tab"
import { usePortfolioFigures } from "./use-portfolio-figures"

type TabId = "wallet" | "lend" | "borrow" | "loop"

function resolveTab(tab: string | null): TabId {
  if (tab === "earn") return "lend"
  if (tab === "lend" || tab === "borrow" || tab === "loop") return tab
  if (tab === "multiply") return "loop"
  return "wallet"
}

const historyLabel = (time: number) => formatChartPointLabel(new Date(time).toISOString(), "1M")

function RailSlot({ className, children }: { className?: string; children: ReactNode }) {
  const drawn = useAfterFirstFrame({ keepWhileAway: true })
  if (drawn || !railIsBelowFirstScreen()) return <>{children}</>
  return <div aria-hidden className={className} style={{ height: STACKED_RAIL_RESERVE_PX }} />
}

export function Portfolio2Client() {
  const { t } = useTranslation()
  const searchParams = useSearchParams()
  const searchTab = searchParams.get("tab")
  const [tab, setTab] = useState<TabId>(() => resolveTab(searchTab))
  useEffect(() => setTab(resolveTab(searchTab)), [searchTab])
  // The tab lives in the address only, so it changes with `history.replaceState`, which Next folds into `useSearchParams` with no server round trip (`router.replace` re-rendered the page on the server, ~700 ms a click).
  const handleTab = useCallback((next: TabId) => {
    setTab(next)
    const params = new URLSearchParams(window.location.search)
    params.set("tab", next)
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`)
  }, [])

  const { walletId } = useAvanaIdentity()
  const sandbox = useIsSandbox()
  const pageDrawn = useAfterFirstFrame()
  const {
    lend,
    borrow,
    loops,
    wallet,
    unpledged,
    figures: liveFigures,
    heroFigures: figures,
    figuresPending,
    figuresSettled,
  } = usePortfolioFigures(walletId)

  const { history, pending: historyPending } = usePortfolioHistory(
    walletId,
    {
      netValueUsd: figures.netValueUsd,
      suppliedUsd: figures.suppliedUsd,
      borrowedUsd: figures.borrowedUsd,
      lowestHealthFactor: figures.lowestHealthFactor,
      pledgedUsd: figures.pledgedUsd,
      stakedUsd: figures.stakedUsd,
    },
    historyLabel,
    figuresSettled,
  )

  const pledgeable = useMemo(() => unpledged.pools.map((pool) => pool.marketId), [unpledged.pools])
  const loopable = useMemo(() => loops.available.map((row) => row.market.id), [loops.available])
  const depositable = useMemo(() => wallet.tokens.map((token) => token.marketId), [wallet.tokens])
  const lendMarkets = lend.lendSession.state.markets
  const deposits = useMemo(
    () => openDeposits(lend.data.investments).map((inv) => depositMarketId(inv, lendMarkets)),
    [lend.data.investments, lendMarkets],
  )

  const tabs: { id: TabId; label: string }[] = [
    { id: "wallet", label: t("Wallet") },
    { id: "lend", label: t("Earn") },
    { id: "borrow", label: t("Borrow") },
    { id: "loop", label: t("Leverage") },
  ]

  return (
    // Every figure on the page keeps its column's size: compact ("$25.00M") before smaller.
    <FitFigureCompactFirst.Provider value>
      {/* Its line shows in the notice place under the header. */}
      <DashboardAccessNotice />
      {/*
        v4's layout inside /dashboard's 1120px container: the main column, a 48px gap and the 340px rail. Below lg the
        page is one column that reads the hero, the tabs, then the rail, then Learn; from lg Learn
        stays under the tabs and the rail spans both rows on the right, from the top, beside the chart, as a detail
        page's sidebar sits beside its hero chart. As there (`lg:grid-rows-[auto_1fr]`), a rail taller than the main
        column leaves its extra height under Learn, never between the tabs and Learn.
      */}
      {/* The greeting has the first line to itself, to the page's right edge; the net value, the chart and the rail all
          start on the next one. */}
      <PortfolioGreeting className="mb-6 md:mb-10" />
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_268px] lg:grid-rows-[auto_1fr] lg:gap-x-6 xl:grid-cols-[minmax(0,1fr)_340px] xl:gap-x-12">
        <div className="min-w-0 space-y-14 lg:col-start-1 lg:row-start-1">
          <PortfolioHero figures={figures} history={history} historyPending={historyPending} figuresPending={figuresPending} />

          {/* Room between the hero and the tabs. */}
          <section className="pt-8">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-border/90">
              <UnderlineTabStrip
                items={tabs}
                value={tab}
                onChange={handleTab}
                ariaLabel={t("Portfolio tabs")}
                className="border-b-0 max-sm:w-full"
                // On a phone each tab keeps its word's width, the first at the page's left edge and the last at its
                // right, so the four sit evenly over the figures below and each underline is its word's width.
                listClassName={cn("w-max gap-6 sm:gap-7", TAB_FILL_LIST_CLASS, "max-sm:justify-between")}
                tabClassName={cn(TAB_CLASS, "max-sm:flex-none")}
              />
            </div>
            <div className="mt-[18px] min-w-0">
              {tab === "wallet" ? (
                <WalletTab walletId={walletId} pending={figuresPending} pageOpening={!pageDrawn} />
              ) : tab === "lend" ? (
                <EarnTab lend={lend} />
              ) : tab === "borrow" ? (
                <BorrowTab
                  groups={borrow.tabGroups}
                  loaded={borrow.tabLoaded || !walletId}
                  loopDebtUsd={Math.max(0, (borrow.loaded ? liveFigures : figures).borrowedUsd - borrowTabTotals(borrow.tabGroups).borrowedUsd)}
                  onOpenLoops={() => handleTab("loop")}
                />
              ) : (
                <LoopTab loops={loops.tab} />
              )}
            </div>
          </section>
        </div>

        {/* The rail spans both rows on the right, so Learn stays under the tabs. */}
        <RailSlot className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <PortfolioRail className="lg:col-start-2 lg:row-span-2 lg:row-start-1" />
        </RailSlot>

        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          {/* Under every list: drawn right after a click's first frame. Its cards keep what a phone opened in them. */}
          <BelowFirstScreen reserve={learnReservePx()} keepWhileAway>
            <LearnSection />
          </BelowFirstScreen>
        </div>
      </div>
      {/* A phone's one bar: the open tab's main action and Manage, pinned as on the detail pages; no row has a button. */}
      <PortfolioPhoneBarSpace />
      <PortfolioPhoneBar
        tab={tab}
        borrowGroups={borrow.groups}
        pledgeable={pledgeable}
        loops={loops.rows}
        loopable={loopable}
        deposits={deposits}
        depositable={depositable}
        holdSecond={figuresPending && sandbox}
      />
    </FitFigureCompactFirst.Provider>
  )
}

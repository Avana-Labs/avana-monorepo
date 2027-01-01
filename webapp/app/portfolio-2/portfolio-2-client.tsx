"use client"

import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { formatChartPointLabel } from "@/app/components/charts/format"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { DashboardAccessNotice } from "@/app/dashboard/dashboard-access-notice"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useAfterFirstFrame } from "@/app/lib/navigation/first-screen"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { PORTFOLIO_TAB_CLASS, TAB_FILL_LIST_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { usePortfolioHistory } from "./chart/use-portfolio-history"
import { railIsBelowFirstScreen, STACKED_RAIL_RESERVE_PX } from "./first-screen-layout"
import { PortfolioPhoneBar, PortfolioPhoneBarSpace } from "./phone-bar"
import { PortfolioGreeting, PortfolioHero } from "./portfolio-hero"
import { PortfolioActionPills, PortfolioOverview } from "./portfolio-overview"
import { PortfolioRail } from "./portfolio-rail"
import { BorrowTab } from "./tabs/borrow-tab"
import { depositMarketId, EarnTab, openDeposits } from "./tabs/earn-tab"
import { LoopTab } from "./tabs/loop-tab"
import { WalletTab } from "./tabs/wallet-tab"
import { usePortfolioFigures } from "./use-portfolio-figures"

type TabId = "wallet" | "lend" | "borrow" | "loop" | "activity"

function resolveTab(tab: string | null): TabId {
  if (tab === "earn") return "lend"
  if (tab === "lend" || tab === "borrow" || tab === "loop" || tab === "activity") return tab
  if (tab === "multiply") return "loop"
  return "wallet"
}

// The Activity tab's code loads only once it opens: its filters and lists are not on the first screen.
const ActivityTab = lazy(() => import("./tabs/activity-tab").then((module) => ({ default: module.ActivityTab })))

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

  // A language whose "Borrow" is a long verb ("Prendi in prestito") names the tab with a short noun under its own key,
  // so the five tabs fit a phone; every other language shows its usual "Borrow".
  const borrowTab = t("Borrow (portfolio tab)")
  const tabs: { id: TabId; label: string }[] = [
    { id: "wallet", label: t("Wallet") },
    { id: "lend", label: t("Earn") },
    { id: "borrow", label: borrowTab === "Borrow (portfolio tab)" ? t("Borrow") : borrowTab },
    { id: "loop", label: t("Leverage") },
    { id: "activity", label: t("Activity") },
  ]
  // Wallet is the page's overview: it alone holds the balance, the chart and the rail; every other tab is its list.
  const walletOpen = tab === "wallet"
  // Once shown, Wallet's balance, chart, list and rail stay built while another tab is open, unseen: leaving and
  // coming back redrew all of them, the page's slowest press on a phone. A page opened on another tab builds none.
  const [walletKept, setWalletKept] = useState(walletOpen)
  if (walletOpen && !walletKept) setWalletKept(true)

  return (
    // Every figure on the page keeps its column's size: compact ("$25.00M") before smaller.
    <>
      {/* Its line shows in the notice place under the header. */}
      <DashboardAccessNotice />
      {/*
        Inside /dashboard's 1120px container: the main column, a 48px gap and the 340px rail. The greeting carries the
        actions on its line. From lg the tabs run across the top. On Wallet the balance and the Overview sit under
        them beside the chart's card, across both columns; a line, then the wallet list beside the rail. Every other
        tab is its list alone across the whole width. Below lg the page is one column: on Wallet the balance, the
        chart, the Overview, the tabs over their list, then the rail; elsewhere the tabs over their list.
      */}
      <div className="mb-6 flex items-center justify-between gap-4 md:mb-14">
        <PortfolioGreeting className="min-w-0 flex-1" />
        <PortfolioActionPills className="shrink-0" />
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_268px] lg:gap-x-6 lg:gap-y-0 xl:grid-cols-[minmax(0,1fr)_340px] xl:gap-x-12">
        {walletKept ? (
          <>
            <div hidden={!walletOpen} className="min-w-0 lg:col-span-2 lg:row-start-2">
              <PortfolioHero
                figures={figures}
                history={history}
                historyPending={historyPending}
                figuresPending={figuresPending}
                overview={<PortfolioOverview walletId={walletId} figures={figures} lend={lend} pending={figuresPending} />}
              />
            </div>
            {walletOpen ? (
              <div aria-hidden className="hidden h-px bg-border lg:col-span-2 lg:row-start-3 lg:mb-8 lg:mt-10 lg:block" />
            ) : null}
          </>
        ) : null}

        {/* Below lg the tabs sit over their list; from lg the two are apart, the tabs on the top row. */}
        <section className="min-w-0 lg:contents">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-border/90 lg:col-span-2 lg:row-start-1 lg:mb-7">
            <UnderlineTabStrip
              items={tabs}
              value={tab}
              onChange={handleTab}
              ariaLabel={t("Portfolio tabs")}
              className="border-b-0 max-sm:w-full"
              // On a phone each tab keeps its word's width, the first at the page's left edge and the last at its
              // right, so they sit evenly over the figures below and each underline is its word's width. Words too
              // long for the five to fit (Spanish, Portuguese) keep 10px apart and the strip scrolls.
              listClassName={cn("w-max gap-6 sm:gap-7", TAB_FILL_LIST_CLASS, "max-sm:justify-between max-sm:gap-2.5")}
              tabClassName={cn(PORTFOLIO_TAB_CLASS, "max-sm:flex-none")}
            />
          </div>
          {walletKept ? (
            <div hidden={!walletOpen} className="mt-[18px] min-w-0 lg:col-start-1 lg:row-start-4 lg:mt-0">
              <WalletTab walletId={walletId} pending={figuresPending} pageOpening={!pageDrawn} />
            </div>
          ) : null}
          {walletOpen ? null : (
            <div className="mt-[18px] min-w-0 lg:col-span-2 lg:row-start-4 lg:mt-0">
              {tab === "lend" ? (
                <EarnTab lend={lend} />
              ) : tab === "borrow" ? (
                <BorrowTab groups={borrow.tabGroups} loaded={borrow.tabLoaded || !walletId} />
              ) : tab === "loop" ? (
                <LoopTab loops={loops.tab} />
              ) : (
                <Suspense fallback={null}>
                  <ActivityTab />
                </Suspense>
              )}
            </div>
          )}
        </section>

        {walletKept ? (
          <RailSlot className={cn("lg:col-start-2 lg:row-start-4", !walletOpen && "hidden")}>
            <PortfolioRail className={cn("lg:col-start-2 lg:row-start-4", !walletOpen && "hidden")} />
          </RailSlot>
        ) : null}
      </div>
      {/* A phone's one bar: the open tab's main action and Manage, pinned as on the detail pages; no row has a button. */}
      {/* Activity has no action of its own, as its page had none. */}
      {tab === "activity" ? null : (
        <>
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
        </>
      )}
    </>
  )
}

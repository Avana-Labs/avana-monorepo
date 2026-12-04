"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { formatChartPointLabel } from "@/app/components/charts/format"
import { TestnetFundingNotice } from "@/app/components/onboarding/testnet-funding-toast"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { DashboardAccessNotice } from "@/app/dashboard/dashboard-access-notice"
import { buildLendBalanceMetrics } from "@/app/dashboard/dashboard-tab-metrics"
import { useDashboardPortfolioSummary } from "@/app/dashboard/use-dashboard-portfolio-summary"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { TAB_CLASS } from "@/app/lib/ui/type-scale"
import { weakestAccount } from "./borrow-groups"
import { usePortfolioHistory } from "./chart/use-portfolio-history"
import { ForYouSection } from "./for-you"
import { LearnSection } from "./learn-section"
import { loopKindLabel, loopsOutsideBorrow } from "./loop-groups"
import { PortfolioHero, type PortfolioFigures } from "./portfolio-hero"
import { PortfolioRail } from "./portfolio-rail"
import { BorrowTab } from "./tabs/borrow-tab"
import { EarnTab, usePortfolioLendData } from "./tabs/earn-tab"
import { LoopTab, usePortfolioLoops } from "./tabs/loop-tab"
import { WalletTab } from "./tabs/wallet-tab"
import { useDepositableTokens } from "./use-depositable-tokens"
import { usePortfolioBorrow } from "./use-portfolio-borrow"

type TabId = "wallet" | "lend" | "borrow" | "loop"

/** Same ids as the current Portfolio, so ?tab= links work on both pages. */
function resolveTab(tab: string | null): TabId {
  if (tab === "lend" || tab === "borrow" || tab === "loop") return tab
  if (tab === "multiply") return "loop"
  return "wallet"
}

const historyLabel = (time: number) => formatChartPointLabel(new Date(time).toISOString(), "1M")

export function Portfolio2Client() {
  const { t } = useTranslation()
  const router = useRouter()
  const searchParams = useSearchParams()
  const searchTab = searchParams.get("tab")
  const [tab, setTab] = useState<TabId>(() => resolveTab(searchTab))
  useEffect(() => setTab(resolveTab(searchTab)), [searchTab])
  const handleTab = useCallback(
    (next: TabId) => {
      setTab(next)
      router.replace(`/portfolio?tab=${next}`, { scroll: false })
    },
    [router],
  )

  const { walletId } = useAvanaIdentity()
  const summary = useDashboardPortfolioSummary(walletId)
  const lend = usePortfolioLendData()
  const lendMetrics = buildLendBalanceMetrics(lend.data)
  const borrow = usePortfolioBorrow()
  const loops = usePortfolioLoops()
  const wallet = useDepositableTokens(walletId)

  // Loop debt and collateral the Borrow accounts do not already hold (the Sandbox's loops), so Borrowed and the Borrow
  // tab's Debt count every loan.
  const loopsOutside = useMemo(() => {
    const accountsWithDebt = new Set(
      borrow.groups.flatMap((group) => group.accounts.filter((block) => block.borrowedUsd > 0).map((block) => block.accountId)),
    )
    return loopsOutsideBorrow(loops.rows, accountsWithDebt)
  }, [borrow.groups, loops.rows])

  const figures = useMemo<PortfolioFigures>(() => {
    const debts = [
      ...borrow.groups.flatMap((group) =>
        group.accounts.flatMap((block) =>
          block.debts.map((debt) => ({ symbol: debt.debtAssetSymbol, usd: debt.borrowedUsd, aprPct: debt.borrowApr })),
        ),
      ),
      ...loopsOutside.debts,
    ].filter((debt) => debt.usd > 0)
    const borrowedUsd = debts.reduce((sum, debt) => sum + debt.usd, 0)
    const symbols = [...new Set(debts.map((debt) => debt.symbol))]
    const weightedApr = borrowedUsd > 0 ? debts.reduce((sum, debt) => sum + debt.aprPct * debt.usd, 0) / borrowedUsd : 0
    const weakest = weakestAccount(borrow.groups)
    const riskyLoop = [...loops.rows]
      .filter((row) => row.position.healthFactor != null && row.position.debtValueUsd > 0)
      .sort((a, b) => (a.position.healthFactor as number) - (b.position.healthFactor as number))[0]
    const borrowHf = weakest?.block.healthFactor ?? null
    const loopHf = riskyLoop?.position.healthFactor ?? null
    const loopIsLowest = loopHf != null && (borrowHf == null || loopHf < borrowHf)
    return {
      netValueUsd: summary.netValueUsd,
      netApyPct: summary.hasNetApy ? summary.netApyPct : null,
      suppliedUsd: lendMetrics.totalSuppliedUsd,
      suppliedApyPct: lendMetrics.totalSuppliedUsd > 0 ? lendMetrics.netApyPct : null,
      borrowedUsd,
      borrowedCaption:
        symbols.length > 0 ? `${symbols.slice(0, 2).join(", ")} · ${formatApy(weightedApr)} APR` : null,
      lowestHealthFactor: loopIsLowest ? loopHf : borrowHf,
      lowestHealthWhere: loopIsLowest
        ? `${loopKindLabel(riskyLoop!.market)} · ${riskyLoop!.market.pairLabel}`
        : (weakest?.group.venue ?? null),
      availableToBorrowUsd: borrow.groups.reduce((sum, group) => sum + group.availableUsd, 0),
      spokeCount: borrow.groups.length,
    }
  }, [borrow.groups, lendMetrics.netApyPct, lendMetrics.totalSuppliedUsd, loops.rows, loopsOutside.debts, summary])

  // Every line's past: the wallet's daily snapshots on a chain (Borrowed from its accounts' daily debt), a seeded year
  // in Sandbox. The hero ends each line on today's figure.
  const { history, pending: historyPending } = usePortfolioHistory(
    walletId,
    {
      netValueUsd: figures.netValueUsd,
      suppliedUsd: figures.suppliedUsd,
      borrowedUsd: figures.borrowedUsd,
      lowestHealthFactor: figures.lowestHealthFactor,
    },
    historyLabel,
  )

  // The tabs' names alone: no count badges beside them, and no summary line after them (each tab opens on its own
  // four figures).
  const tabs: { id: TabId; label: string }[] = [
    { id: "wallet", label: t("Wallet") },
    { id: "lend", label: t("Earn") },
    { id: "borrow", label: t("Borrow") },
    { id: "loop", label: t("Loop") },
  ]

  return (
    <>
      <DashboardAccessNotice />
      {/* The test-funds status in the page's flow: the floating toast covered the right rail. */}
      <TestnetFundingNotice className="mb-8" />
      {/*
        v4's layout inside /dashboard's 1120px container: the main column, a 48px gap and the 340px rail. Below lg the
        page is one column that reads For you, the tabs, then Hot markets and Activity, then Learn (M4); from lg Learn
        stays under the tabs and the rail spans both rows on the right, from the top, beside the chart, as a detail
        page's sidebar sits beside its hero chart. As there (`lg:grid-rows-[auto_1fr]`), a rail taller than the main
        column leaves its extra height under Learn, never between the tabs and Learn.
      */}
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:gap-x-12">
        {/*
          P31: the detail page's vertical rhythm. The hero draws the detail heroes' chart, shorter (160px, the balance
          over it, the ranges and line tabs under it); For you (P26: in the slot the four figures had) and the tabs each
          start 48px after the section before, the gap a detail page leaves between its hero and About (`mb-12`).
        */}
        <div className="min-w-0 space-y-12 lg:col-start-1 lg:row-start-1">
          <PortfolioHero figures={figures} history={history} historyPending={historyPending} />
          <ForYouSection />

          <section>
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-border/90">
              <UnderlineTabStrip
                items={tabs}
                value={tab}
                onChange={handleTab}
                ariaLabel={t("Portfolio tabs")}
                className="border-b-0"
                listClassName="w-max gap-6 sm:gap-7"
                // 14px medium, muted until chosen (P28): under the section titles and the balance.
                tabClassName={TAB_CLASS}
              />
            </div>
            <div className="mt-[18px] min-w-0">
              {tab === "wallet" ? (
                <WalletTab walletId={walletId} />
              ) : tab === "lend" ? (
                <EarnTab lend={lend} depositable={wallet.tokens} />
              ) : tab === "borrow" ? (
                <BorrowTab groups={borrow.groups} loaded={borrow.loaded || !walletId} />
              ) : (
                <LoopTab loops={loops} />
              )}
            </div>
          </section>
        </div>

        {/* The grid stretches the rail over both rows, so its sticky part can follow the whole page. */}
        <PortfolioRail className="lg:col-start-2 lg:row-span-2 lg:row-start-1" />

        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <LearnSection />
        </div>
      </div>
    </>
  )
}

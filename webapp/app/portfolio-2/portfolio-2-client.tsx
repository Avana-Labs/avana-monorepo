"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { formatChartPointLabel } from "@/app/components/charts/format"
import { HotMarketsCard } from "@/app/components/hot-markets/hot-markets-card"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { DashboardAccessNotice } from "@/app/dashboard/dashboard-access-notice"
import { buildLendBalanceMetrics } from "@/app/dashboard/dashboard-tab-metrics"
import { DashboardWalletTab } from "@/app/dashboard/dashboard-wallet-tab"
import { useDashboardPortfolioSummary } from "@/app/dashboard/use-dashboard-portfolio-summary"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { ActivityRail } from "./activity-rail"
import { weakestAccount } from "./borrow-groups"
import { usePortfolioHistory } from "./chart/use-portfolio-history"
import { ForYouSection } from "./for-you"
import { LearnSection } from "./learn-section"
import { loopEquityUsd, loopKindLabel, loopsNetApyPct } from "./loop-groups"
import { PortfolioHero, type PortfolioFigures } from "./portfolio-hero"
import { PortfolioSwitchLink } from "./portfolio-switch-link"
import { BorrowTab } from "./tabs/borrow-tab"
import { EarnTab, usePortfolioLendData } from "./tabs/earn-tab"
import { LoopTab, usePortfolioLoops } from "./tabs/loop-tab"
import { useDepositableTokens } from "./use-depositable-tokens"
import { usePortfolioBorrow } from "./use-portfolio-borrow"

type TabId = "wallet" | "lend" | "borrow" | "loop"

/** Same ids as the current Portfolio, so ?tab= links work on both pages. */
function resolveTab(tab: string | null): TabId {
  if (tab === "lend" || tab === "borrow" || tab === "loop") return tab
  if (tab === "multiply") return "loop"
  return "wallet"
}

const MASK = "••••"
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
      router.replace(`/portfolio-2?tab=${next}`, { scroll: false })
    },
    [router],
  )

  const { walletId } = useAvanaIdentity()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const summary = useDashboardPortfolioSummary(walletId)
  const lend = usePortfolioLendData()
  const lendMetrics = buildLendBalanceMetrics(lend.data)
  const borrow = usePortfolioBorrow()
  const loops = usePortfolioLoops()
  const wallet = useDepositableTokens(walletId)
  const rewards = useWalletRewards(walletId)

  const figures = useMemo<PortfolioFigures>(() => {
    const borrowedUsd = borrow.groups.reduce((sum, group) => sum + group.borrowedUsd, 0)
    const debts = borrow.groups.flatMap((group) => group.accounts.flatMap((block) => block.debts))
    const symbols = [...new Set(debts.map((debt) => debt.debtAssetSymbol))]
    const weightedApr = borrowedUsd > 0 ? debts.reduce((sum, debt) => sum + debt.borrowApr * debt.borrowedUsd, 0) / borrowedUsd : 0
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
  }, [borrow.groups, lendMetrics.netApyPct, lendMetrics.totalSuppliedUsd, loops.rows, summary])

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

  const accountCount = borrow.groups.reduce((sum, group) => sum + group.accounts.length, 0)
  const depositCount = lend.data.investments.filter((inv) => inv.status !== "closed" && inv.suppliedUsd > 0).length
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const collateralUsd = borrow.groups.reduce((sum, group) => sum + group.collateralUsd, 0)
  const loopEquity = loops.rows.reduce((sum, row) => sum + loopEquityUsd(row), 0)
  const loopApy = loopsNetApyPct(loops.rows)

  const tabSummary: Record<TabId, string> = {
    wallet: `${t("Wallet")} ${m(exact(wallet.walletValueUsd))}`,
    lend: `${t("Supplied")} ${m(exact(lendMetrics.totalSuppliedUsd))} · ${t("Net APY")} ${formatApy(lendMetrics.netApyPct)}`,
    borrow: `${t("Collateral")} ${m(exact(collateralUsd))} · ${t("Debt")} ${m(exact(figures.borrowedUsd))}`,
    loop: `${t("Equity")} ${m(exact(loopEquity))}${loopApy != null ? ` · ${t("Net APR")} ${formatApy(loopApy)}` : ""}`,
  }
  const tabs: { id: TabId; label: string; count: number }[] = [
    { id: "wallet", label: t("Wallet"), count: wallet.walletRowCount },
    { id: "lend", label: t("Earn"), count: depositCount },
    { id: "borrow", label: t("Borrow"), count: accountCount },
    { id: "loop", label: t("Loop"), count: loops.rows.length },
  ]

  return (
    <>
      <DashboardAccessNotice />
      <div className="mb-4 flex justify-end">
        <PortfolioSwitchLink to="current" />
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
        <div className="min-w-0 space-y-12">
          <PortfolioHero figures={figures} history={history} historyPending={historyPending} />

          <section>
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-border/90">
              <UnderlineTabStrip
                items={tabs.map((entry) => ({
                  id: entry.id,
                  label: (
                    <span className="inline-flex items-center gap-2">
                      {entry.label}
                      <span className="grid min-w-5 place-items-center rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground">
                        {entry.count}
                      </span>
                    </span>
                  ),
                }))}
                value={tab}
                onChange={handleTab}
                ariaLabel={t("Portfolio tabs")}
                className="border-b-0"
                listClassName="w-max gap-6 sm:gap-9"
                tabClassName="text-[18px] font-medium tracking-[-0.01em] md:text-[18px]"
              />
              <span className="pb-3 text-[13px] text-muted-foreground sm:pb-4">{tabSummary[tab]}</span>
            </div>
            <div className="mt-6 min-w-0">
              {tab === "wallet" ? (
                <DashboardWalletTab walletId={walletId} />
              ) : tab === "lend" ? (
                <EarnTab lend={lend} depositable={wallet.tokens} />
              ) : tab === "borrow" ? (
                <BorrowTab groups={borrow.groups} loaded={borrow.loaded || !walletId} />
              ) : (
                <LoopTab loops={loops} />
              )}
            </div>
          </section>

          <ForYouSection
            borrowGroups={borrow.groups}
            loopRows={loops.rows}
            loopAvailable={loops.available}
            depositable={wallet.tokens}
            rewards={rewards}
          />

          <LearnSection />
        </div>

        <aside className="min-w-0 space-y-6 lg:self-start">
          <HotMarketsCard />
          <ActivityRail />
        </aside>
      </div>
    </>
  )
}

"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import type { RewardsPromoTabId } from "@/app/lib/data/rewards/catalog"
import { questsByTab as buildQuestsByTab } from "@/app/lib/data/rewards/quests"
import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { useHistoryBackfill } from "@/app/lib/rewards/use-history-backfill"
import { SignOutEverywhereButton } from "./sign-out-everywhere-button"
import { PendingTransactions } from "./pending-transactions"
import { recordClientQuest } from "@/app/lib/rewards/record-client-quest"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { PortfolioStatCards } from "@/app/dashboard/portfolio-stat-cards"
import { DashboardQuickActions } from "@/app/dashboard/dashboard-quick-actions"
import { DashboardWalletTab } from "./dashboard-wallet-tab"
import { DashboardLoopTab } from "./dashboard-loop-tab"
import { LearnSection } from "@/app/dashboard/_rewards-components/learn-section"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { mapSwapTransactionHistoryToActivityRows } from "@/app/dashboard/swap-activity"
import { mapTransactionHistoryToActivityRows } from "@/app/lib/borrow-system/read-model"
import { buildLendActivityHistory } from "@/app/lib/lend-system/read-model"
import { detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { RewardsPromoContent } from "@/app/dashboard/_rewards-components/quests-tab"
import { useTransactAccess } from "@/app/lib/transact-access"
import { useReportDashboardReady } from "@/app/lib/network-mode/dashboard-ready"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { isNetworkModeDeployed } from "@/app/lib/network-mode/modes"
import { DashboardAccessNotice } from "./dashboard-access-notice"

type DashboardAccountTabId = Extract<RewardsPromoTabId, "lend" | "borrow">
type DashboardTabId = "wallet" | DashboardAccountTabId | "loop"

const DASHBOARD_TABS: readonly { id: DashboardTabId; label: string }[] = [
  { id: "wallet", label: "Wallet" },
  { id: "lend", label: "Lend" },
  { id: "borrow", label: "Borrow" },
  { id: "loop", label: "Loop" },
]

/** Rewards moved to its own page: the former Dashboard tabs open it. */
const REWARDS_PAGE_FOR_TAB: Record<string, string> = {
  rewards: "/rewards",
  referrals: "/rewards?tab=referral",
}

function resolveDashboardTab(tab: string | null): DashboardTabId {
  switch (tab) {
    case "wallet":
    case "lend":
    case "borrow":
    case "loop":
      return tab
    // The Sandbox's former Multiply tab.
    case "multiply":
      return "loop"
    // Former All Transactions tab / activity aliases → default wallet tab.
    // Activity now lives in the sidebar feed.
    case "transactions":
    case "activity":
    default:
      return "wallet"
  }
}

export function DashboardPageClient() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const searchTab = searchParams.get("tab")
  const { t } = useTranslation()
  const avana = useAvanaSessions()
  const walletId = avana.walletId
  const [activeDashboardTab, setActiveDashboardTab] = useState<DashboardTabId>(() => resolveDashboardTab(searchTab))
  // A network switch waits on this Dashboard: ready once the wallet's positions are in, or at once
  // when there is no wallet to read (a guest, or a network this build has no deployment of).
  const networkMode = useNetworkMode()
  const access = useTransactAccess()
  useReportDashboardReady(
    (avana.borrow.positionsLoaded && avana.lend.positionsLoaded) ||
      access === "guest" ||
      (networkMode !== null && !isNetworkModeDeployed(networkMode)),
  )

  useEffect(() => {
    const rewardsPage = searchTab ? REWARDS_PAGE_FOR_TAB[searchTab] : undefined
    if (rewardsPage) {
      router.replace(rewardsPage)
      return
    }
    setActiveDashboardTab(resolveDashboardTab(searchTab))
  }, [router, searchTab])

  const rewards = useWalletRewards(walletId)
  useHistoryBackfill(walletId, rewards)
  const questsByTab = useMemo(
    () => buildQuestsByTab({ earned: t("Earned") }, rewards?.completedQuests ?? new Set()),
    [t, rewards],
  )
  // Being signed in on the dashboard completes the first quest; Convex awards it once.
  const connectDone = rewards?.completedQuests.has("connect-wallet")
  useEffect(() => {
    if (rewards && !connectDone) void recordClientQuest("connect-wallet")
  }, [rewards, connectDone])
  // The account tabs show positions only; their quests live on the Rewards page.
  const noQuestAction = useCallback(async () => undefined, [])

  const handleDashboardTabChange = useCallback(
    (tab: DashboardTabId) => {
      setActiveDashboardTab(tab)
      // Keep scroll position when swapping portfolio tabs — default App Router
      // navigation resets to the top of the page.
      router.push(`/dashboard?tab=${tab}`, { scroll: false })
    },
    [router],
  )

  const combinedActivityRows = [
    ...mapTransactionHistoryToActivityRows(avana.borrow.transactionHistory, avana.borrow.state.markets),
    ...buildLendActivityHistory(avana.lend.walletId, avana.lend.transactionHistory, avana.lend.state),
    ...mapSwapTransactionHistoryToActivityRows(avana.swap.transactionHistory),
  ]
  const seenIds = new Set<string>()
  const allActivityRows = combinedActivityRows.filter((row) => {
    if (seenIds.has(row.id)) return false
    seenIds.add(row.id)
    return true
  })

  return (
    <>
      <DashboardAccessNotice />
      <div className={detailSectionStackClass}>
        <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-20">
          <div className="min-w-0 pb-8 lg:col-span-2">
            <PortfolioStatCards activeTab={activeDashboardTab} />
          </div>

          <aside className="min-w-0 lg:col-start-2 lg:row-start-2 lg:pt-8">
            {/* Mobile only: the desktop rail lives in the portfolio header. */}
            <div className="mb-6 lg:hidden">
              <DashboardQuickActions activeTab={activeDashboardTab} />
            </div>
            <SignOutEverywhereButton />
            <PendingTransactions walletId={walletId} />
            {/* Desktop sidebar: Activity beside the positions. */}
            <section
              id="dashboard-activity"
              className="mt-10 hidden scroll-mt-24 border-t border-border pt-10 lg:block"
            >
              <h2 className="mb-5 text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
                {t("Activity")}
              </h2>
              <RecentActivity rows={allActivityRows} walletId={walletId} />
            </section>
          </aside>

          <div className="min-w-0 lg:col-start-1 lg:row-start-2 lg:pt-8">
            <section>
              <div className="mb-6 mt-10 border-t border-border pt-10 md:mt-12 md:pt-12 lg:hidden">
                <h2 className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground">
                  {t("Dashboard Positions")}
                </h2>
              </div>
              <UnderlineTabStrip
                items={DASHBOARD_TABS.map((tab) => ({ id: tab.id, label: t(tab.label) }))}
                value={activeDashboardTab}
                onChange={handleDashboardTabChange}
                ariaLabel={t("Dashboard tabs")}
                className="mb-6"
                listClassName="w-max min-w-full gap-6 px-2 sm:gap-9 sm:px-0"
                tabClassName="text-[18px] font-medium tracking-[-0.01em] md:text-[18px]"
              />

              <div className="min-w-0">
                {activeDashboardTab === "wallet" ? (
                  <DashboardWalletTab walletId={walletId} />
                ) : activeDashboardTab === "loop" ? (
                  <DashboardLoopTab returnHref="/dashboard?tab=loop" />
                ) : (
                  <RewardsPromoContent
                    activePromoTab={activeDashboardTab}
                    questsByTab={questsByTab}
                    onTaskAction={noQuestAction}
                    returnHref={`/dashboard?tab=${activeDashboardTab}`}
                    showRewards={false}
                  />
                )}
              </div>

              {/* Mobile — Activity sits above Learn Avana. */}
              <section className="mt-10 border-t border-border pt-10 md:mt-12 md:pt-12 lg:hidden">
                <h2 className="mb-5 text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground">
                  {t("Activity")}
                </h2>
                <RecentActivity rows={allActivityRows} walletId={walletId} />
              </section>

              <div className="mt-10 border-t border-border pt-10 pb-24 md:mt-12 md:pt-12 lg:pb-0">
                <LearnSection />
              </div>
            </section>
          </div>
        </div>
      </div>

    </>
  )
}

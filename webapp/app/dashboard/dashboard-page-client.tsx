"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import type { RewardsPromoTabId, RewardsQuest } from "@/app/lib/data/rewards/catalog"
import {
  questDialog,
  questHref,
  questsByTab as buildQuestsByTab,
  type QuestDialog,
} from "@/app/lib/data/rewards/quests"
import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { useHistoryBackfill } from "@/app/lib/rewards/use-history-backfill"
import { SignOutEverywhereButton } from "./sign-out-everywhere-button"
import { PendingTransactions } from "./pending-transactions"
import { pinMarket, recordClientQuest } from "@/app/lib/rewards/record-client-quest"
import {
  RewardsEducationDialog,
  RewardsPinMarketDialog,
  RewardsReferralDialog,
} from "@/app/dashboard/_rewards-components/rewards-task-dialogs"
import { useReferralDialogData } from "@/app/lib/rewards/use-referral-dialog-data"
import { maxRedeemSteps } from "@/app/lib/rewards/redeem-points"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { PortfolioStatCards } from "@/app/dashboard/portfolio-stat-cards"
import { PortfolioRewardsCards } from "@/app/dashboard/_rewards-components/rewards-balance-hero"
import { DashboardWalletTab } from "./dashboard-wallet-tab"
import { DashboardLoopTab } from "./dashboard-loop-tab"
import { LearnSection } from "@/app/dashboard/_rewards-components/learn-section"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import { mapSwapTransactionHistoryToActivityRows } from "@/app/dashboard/swap-activity"
import { mapTransactionHistoryToActivityRows } from "@/app/lib/borrow-system/read-model"
import { buildLendActivityHistory } from "@/app/lib/lend-system/read-model"
import { detailSectionStackClass, MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { RewardsPromoContent, RewardsQuestSection } from "@/app/dashboard/_rewards-components/quests-tab"
import { MerklRewardsSection } from "@/app/dashboard/_rewards-components/merkl-rewards-section"
import { useTransactAccess } from "@/app/lib/transact-access"
import { useReportDashboardReady } from "@/app/lib/network-mode/dashboard-ready"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { isNetworkModeDeployed } from "@/app/lib/network-mode/modes"
import { DashboardAccessNotice } from "./dashboard-access-notice"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"

/** The Sandbox wallet's onboarding record (answered by the Sandbox engine in Sandbox mode only). */
const SANDBOX_ONBOARDING_STATE = makeFunctionReference<"query">("sandbox/onboarding:getWalletOnboardingState")

type DashboardPromoTabId = Extract<RewardsPromoTabId, "getting-started" | "lend" | "borrow" | "referrals">
type DashboardAccountTabId = Extract<RewardsPromoTabId, "lend" | "borrow">
type DashboardTabId = "wallet" | DashboardAccountTabId | "loop" | "rewards"

const DASHBOARD_TABS: readonly { id: DashboardTabId; label: string }[] = [
  { id: "wallet", label: "Wallet" },
  { id: "lend", label: "Lend" },
  { id: "borrow", label: "Borrow" },
  { id: "loop", label: "Loop" },
  { id: "rewards", label: "Rewards" },
]

function resolveDashboardTab(tab: string | null): DashboardTabId {
  switch (tab) {
    case "wallet":
    case "lend":
    case "borrow":
    case "loop":
    case "rewards":
      return tab
    // The Sandbox's former Multiply tab.
    case "multiply":
      return "loop"
    case "referrals":
      return "rewards"
    // Former All Transactions tab / activity aliases → default wallet tab.
    // Activity now lives in the sidebar feed.
    case "transactions":
    case "activity":
    default:
      return "wallet"
  }
}

function DashboardRewardsTab({
  questsByTab,
  onTaskAction,
}: {
  questsByTab: Record<RewardsPromoTabId, RewardsQuest[]>
  onTaskAction: (questId: string) => Promise<unknown>
}) {
  const sections: Array<{ id: DashboardPromoTabId; title: string }> = [
    { id: "getting-started", title: "Getting Started" },
    { id: "lend", title: "Lend Rewards" },
    { id: "borrow", title: "Borrow Rewards" },
    { id: "referrals", title: "Referral Rewards" },
  ]

  return (
    <div className={detailSectionStackClass}>
      {sections.map(({ id, title }) => {
        const quests = questsByTab[id] ?? []
        if (quests.length === 0) return null
        return <RewardsQuestSection key={id} title={title} quests={quests} onTaskAction={onTaskAction} />
      })}
      <MerklRewardsSection />
    </div>
  )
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
  const sandboxOnboarding = useQuery(
    SANDBOX_ONBOARDING_STATE,
    networkMode === "sandbox" && walletId ? { wallet: walletId } : "skip",
  ) as { profile?: { onboardedAt?: number } } | null | undefined
  // The starter grant and demo positions finish within a moment of the claim.
  const sandboxOnboardedAt = sandboxOnboarding?.profile?.onboardedAt
  const sandboxStarterCutoffMs = sandboxOnboardedAt ? sandboxOnboardedAt + 10_000 : 0
  const access = useTransactAccess()
  useReportDashboardReady(
    (avana.borrow.positionsLoaded && avana.lend.positionsLoaded) ||
      access === "guest" ||
      (networkMode !== null && !isNetworkModeDeployed(networkMode)),
  )

  useEffect(() => {
    setActiveDashboardTab(resolveDashboardTab(searchTab))
  }, [searchTab])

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
  // A quest's button opens the page or the dialog where it is done; quests that are not live have no action.
  const [dialog, setDialog] = useState<QuestDialog | null>(null)
  const heldBps = rewards?.activeRedemptions.reduce((sum, r) => sum + r.bps, 0) ?? 0
  const canRedeem = rewards ? maxRedeemSteps(rewards.availablePoints, heldBps, rewards.redemption) > 0 : false
  // Redeeming is its own action page, like every other action; it comes back to this tab.
  const redeemHref = canRedeem
    ? actionPagePath("rewards", "claim", { return: `/dashboard?tab=${activeDashboardTab}` })
    : undefined
  const openQuest = useCallback(
    async (questId: string) => {
      const target = questDialog(questId)
      if (target) {
        setDialog(target)
        return
      }
      const href = questHref(questId)
      if (href) router.push(href)
    },
    [router],
  )
  const referral = useReferralDialogData(dialog === "referral")
  const pinOptions = useMemo(
    () =>
      dialog === "pin-pool"
        ? Object.values(avana.borrow.state.markets).map((market) => ({ id: market.id, label: market.display.name }))
        : dialog === "pin-lend"
          ? Object.values(avana.lend.state.markets).map((market) => ({
              id: market.marketId,
              label: market.asset.symbol,
            }))
          : [],
    [dialog, avana.borrow.state.markets, avana.lend.state.markets],
  )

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
    // Sandbox: the starter portfolio is written when the session opens; the feed starts after it,
    // as in the standalone Sandbox.
    if (sandboxStarterCutoffMs && Date.parse(row.at) <= sandboxStarterCutoffMs) return false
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
            <PortfolioRewardsCards
              earnedAmount={rewards?.earnedPoints ?? 0}
              claimableAmount={rewards?.availablePoints ?? 0}
              claimHref={redeemHref}
              activeTab={activeDashboardTab}
              showQuickActions
            />
            <SignOutEverywhereButton />
            <PendingTransactions walletId={walletId} />
            {/* Desktop sidebar — Activity stays beside rewards. */}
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
                ) : activeDashboardTab === "rewards" ? (
                  <DashboardRewardsTab questsByTab={questsByTab} onTaskAction={openQuest} />
                ) : activeDashboardTab === "loop" ? (
                  <DashboardLoopTab returnHref="/dashboard?tab=loop" />
                ) : (
                  <RewardsPromoContent
                    activePromoTab={activeDashboardTab}
                    questsByTab={questsByTab}
                    onTaskAction={openQuest}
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

      <RewardsEducationDialog
        open={dialog === "primer"}
        onOpenChange={(open) => !open && setDialog(null)}
        onComplete={() => recordClientQuest("review-risk-basics")}
      />
      <RewardsReferralDialog
        open={dialog === "referral"}
        onOpenChange={(open) => !open && setDialog(null)}
        link={referral.link}
        invited={referral.invited}
        active={referral.active}
        onCopy={() => recordClientQuest("share-referral-link")}
      />
      <RewardsPinMarketDialog
        open={dialog === "pin-pool" || dialog === "pin-lend"}
        onOpenChange={(open) => !open && setDialog(null)}
        markets={pinOptions}
        onPin={(slug) => pinMarket(dialog === "pin-lend" ? "lend" : "pool", slug).then(() => undefined)}
      />

      {activeDashboardTab === "rewards" ? (
        <MobileDetailActionBar>
          {redeemHref ? (
            <Link href={redeemHref} className={primaryCtaClass({ size: "compact", className: "w-full" })}>
              {t("Claim Rewards")}
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className={primaryCtaClass({ size: "compact", disabled: true, className: "w-full" })}
            >
              {t("No rewards ready")}
            </button>
          )}
        </MobileDetailActionBar>
      ) : null}
    </>
  )
}

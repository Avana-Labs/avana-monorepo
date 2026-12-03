"use client"

import type { ReactNode } from "react"
import Image from "next/image"
import Link from "next/link"
import { CircleDollarSign } from "@/app/components/icons"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { Button } from "@/components/ui/button"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import { cn } from "@/lib/utils"
import { formatPointsValue } from "@/app/lib/format"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { DashboardQuickActions, type DashboardQuickActionsTab } from "@/app/dashboard/dashboard-quick-actions"

/**
 * Reward balances are points (not USD, and not a token): format the earned and claimable totals as whole points.
 */
function formatPoints(amount: number, template: string): string {
  return template.replace("{points}", formatPointsValue(amount))
}

const CLAIM_BUTTON_CLASS = "w-auto shrink-0 gap-2 font-normal [&_svg]:size-4"

/** The rewards illustration of stacked coins that stands for points. */
function PointsIcon() {
  return (
    <Image
      src="/asset-rewards/7.png"
      alt=""
      width={32}
      height={32}
      sizes="32px"
      className="h-8 w-8 shrink-0 object-contain"
      priority
      aria-hidden
    />
  )
}

function FeeCard({
  label,
  value,
  hidden,
  help,
  action,
}: {
  label: string
  value: string
  hidden: boolean
  help: string
  action?: ReactNode
}) {
  return (
    <div className="rounded-radius-md border-0 bg-card px-4 py-4 dark:bg-white/[0.04]">
      <div className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
        {label}
        <ActionMetricHelp text={help} topic={label} />
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <PointsIcon />
          <span className={cn("truncate text-foreground", STAT_VALUE_CLASS, statValueSizeClass(value))}>
            {hidden ? "••••" : value}
          </span>
        </div>
        {action}
      </div>
    </div>
  )
}

/**
 * The rewards cards (Total Rewards Earned / Claimable Rewards + Claim Rewards).
 * Rendered as the Rewards page's right column on desktop and under its title,
 * before the tabs, below lg, so the balance and Claim open a phone's page.
 */
export function PortfolioRewardsCards({
  claimHref,
  redeemMinPoints,
  earnedAmount = 0,
  claimableAmount = 0,
  activeTab,
  showQuickActions = false,
}: {
  claimHref?: string
  /** Points one redemption step needs: the disabled button says how many unlock it. */
  redeemMinPoints?: number
  /** Total points earned: tenure, quests and fees. */
  earnedAmount?: number
  /** Points available to redeem for a fee discount. */
  claimableAmount?: number
  activeTab?: DashboardQuickActionsTab
  /** When true, render the compact quick-action icon rail under the claim cards. */
  showQuickActions?: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  return (
    // No section-level space-y: on desktop only the fee cards render (the rail is
    // lg:hidden), so the rail's own mb-3 owns the mobile gap and desktop stays flush.
    <section className="min-w-0">
      {/* Mobile only — the desktop rail lives in the "Your Dashboard" header. */}
      {showQuickActions ? (
        <div className="mb-6 lg:hidden">
          <DashboardQuickActions activeTab={activeTab} />
        </div>
      ) : null}
      <div className="space-y-3">
        <FeeCard
          label={t("Total Rewards Earned")}
          value={formatPoints(earnedAmount, t("{points} pts"))}
          hidden={!showDollarAmounts}
          help={t("Total points you've earned from quests, membership time and fees paid.")}
        />
        <FeeCard
          label={t("Claimable Rewards")}
          value={formatPoints(claimableAmount, t("{points} pts"))}
          hidden={!showDollarAmounts}
          help={t("Points you can redeem for a temporary fee discount.")}
          action={
            // The page's one Claim button at every width (no sticky phone bar repeats it): Avana cyan, white text.
            claimHref ? (
              <Button asChild variant="brand" size="sm" className={CLAIM_BUTTON_CLASS}>
                <Link href={claimHref}>
                  <CircleDollarSign className="size-4" />
                  {t("Claim Rewards")}
                </Link>
              </Button>
            ) : (
              <Button type="button" variant="brand" size="sm" disabled className={CLAIM_BUTTON_CLASS}>
                <CircleDollarSign className="size-4" />
                {redeemMinPoints && claimableAmount < redeemMinPoints
                  ? formatPoints(redeemMinPoints, t("Redeem at {points} pts"))
                  : t("Claim Rewards")}
              </Button>
            )
          }
        />
      </div>
    </section>
  )
}

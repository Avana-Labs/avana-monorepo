"use client"

import type { ReactNode } from "react"
import Image from "next/image"
import Link from "next/link"
import { CircleDollarSign } from "@/app/components/icons"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { Button } from "@/components/ui/button"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import { HERO_FIGURE_CLASS, HERO_LABEL_CLASS, STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { formatPointsValue } from "@/app/lib/format"
import { getLocalAssetIcon } from "@/app/lib/local-asset-icons"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { DashboardQuickActions, type DashboardQuickActionsTab } from "@/app/dashboard/dashboard-quick-actions"
import { MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { PhoneActionPair } from "@/app/components/phone-action-pair"

/**
 * Reward balances are points (not USD, and not a token): format the earned and claimable totals as whole points.
 */
function formatPoints(amount: number, template: string): string {
  return template.replace("{points}", formatPointsValue(amount))
}

const CLAIM_BUTTON_CLASS = "w-auto shrink-0 gap-2 font-normal [&_svg]:size-4"

/**
 * A card's type. "default" is the cards' own look: a 13px label over a stat figure, the action beside it. On the
 * Rewards page (the shared type scale): "hero" is the page's one large figure under its 14px muted label, with the
 * action under the figure so a long figure keeps the card's width, and "stat" a 12px muted stat label over the figure.
 */
type FeeCardSize = "default" | "stat" | "hero"

const FEE_CARD_LABEL_CLASS: Record<FeeCardSize, string> = {
  default: "text-[13px] text-muted-foreground",
  stat: STAT_LABEL_CLASS,
  hero: HERO_LABEL_CLASS,
}

/** The Avana logo: reward points are AVA. */
function PointsIcon() {
  return (
    <Image
      src={getLocalAssetIcon("AVA")}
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
  note,
  size = "default",
  loading = false,
  actionFromMd = false,
}: {
  /** The action shows from md only: a phone has it in the page's pinned bar (no buttons inside cards). */
  actionFromMd?: boolean
  /** A line under the card's figure and action: what the action gives. */
  note?: string
  label: string
  value: string
  hidden: boolean
  /** While the wallet's rewards load: a skeleton, never a false 0. */
  loading?: boolean
  help: string
  action?: ReactNode
  size?: FeeCardSize
}) {
  const hero = size === "hero"
  return (
    <div className="rounded-radius-md border-0 bg-card px-4 py-4 dark:bg-white/[0.04]">
      <div className={cn("flex items-center gap-1.5", FEE_CARD_LABEL_CLASS[size])}>
        {label}
        <ActionMetricHelp text={help} topic={label} />
      </div>
      <div className={cn("flex items-center justify-between gap-3", hero ? "mt-1.5" : "mt-3")}>
        <div className="flex min-w-0 items-center gap-2.5">
          <PointsIcon />
          <span
            className={cn(
              "truncate text-foreground",
              hero ? cn("leading-none tabular-nums", HERO_FIGURE_CLASS) : cn(STAT_VALUE_CLASS, statValueSizeClass(value)),
            )}
          >
            {loading ? (
              <span aria-hidden className="inline-block h-[0.8em] w-20 animate-pulse rounded bg-muted align-middle" />
            ) : hidden ? (
              "••••"
            ) : (
              value
            )}
          </span>
        </div>
        {hero ? null : actionFromMd ? <div className="max-md:hidden">{action}</div> : action}
      </div>
      {hero && action ? <div className={cn("mt-4 flex", actionFromMd && "max-md:hidden")}>{action}</div> : null}
      {note ? <p className="mt-2 text-[12px] leading-4 text-muted-foreground">{note}</p> : null}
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
  redeemNote,
  earnedAmount = 0,
  claimableAmount = 0,
  activeTab,
  showQuickActions = false,
  variant = "default",
  loading = false,
  phoneBar = false,
}: {
  /** True until the wallet's rewards arrive: the figures show a skeleton instead of 0. */
  loading?: boolean
  /** The page pins Redeem AVA in a phone bar (`RewardsPhoneBar`): the card's own button shows from md only. */
  phoneBar?: boolean
  claimHref?: string
  /** Points one redemption step needs: the disabled button says how many unlock it. */
  redeemMinPoints?: number
  /** What a redemption gives ("1,000 AVA: 2 bps off fees for 30 days"), under Redeem AVA. */
  redeemNote?: string
  /** Total points earned: tenure, quests and fees. */
  earnedAmount?: number
  /** Points available to redeem for a fee discount. */
  claimableAmount?: number
  activeTab?: DashboardQuickActionsTab
  /** When true, render the compact quick-action icon rail under the claim cards. */
  showQuickActions?: boolean
  /**
   * "hero" (the Rewards page, on the shared type scale): the claimable points, the balance a redemption spends, come
   * first as the page's one large figure with Claim under them, then the earned total as a stat. The default keeps
   * the cards' own look: earned, then claimable with Claim beside it.
   */
  variant?: "default" | "hero"
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const hero = variant === "hero"
  // The Claim keeps its brand style (Avana cyan, white text) on the scale's 13px.
  const claimClassName = cn(CLAIM_BUTTON_CLASS, hero && "text-[13px]")
  const earnedCard = (
    <FeeCard
      label={t("Total earned")}
      value={formatPoints(earnedAmount, t("{points} AVA"))}
      hidden={!showDollarAmounts}
      help={t("Total AVA you've earned from quests, membership time and fees paid.")}
      size={hero ? "stat" : "default"}
      loading={loading}
    />
  )
  const claimableCard = (
    <FeeCard
      label={t("Claimable rewards")}
      value={formatPoints(claimableAmount, t("{points} AVA"))}
      hidden={!showDollarAmounts}
      help={t("AVA you can redeem for a temporary fee discount.")}
      size={hero ? "hero" : "default"}
      loading={loading}
      note={redeemNote}
      actionFromMd={phoneBar}
      action={
        // The page's one Claim button (Avana cyan, white text); on a phone the page's pinned bar has it instead.
        claimHref ? (
          <Button asChild variant="brand" size="sm" className={claimClassName}>
            <Link href={claimHref}>
              <CircleDollarSign className="size-4" />
              {t("Redeem AVA")}
            </Link>
          </Button>
        ) : (
          <Button type="button" variant="brand" size="sm" disabled className={claimClassName}>
            <CircleDollarSign className="size-4" />
            {redeemMinPoints && claimableAmount < redeemMinPoints
              ? formatPoints(redeemMinPoints, t("Redeem at {points} AVA"))
              : t("Redeem AVA")}
          </Button>
        )
      }
    />
  )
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
        {hero ? claimableCard : earnedCard}
        {hero ? earnedCard : claimableCard}
      </div>
    </section>
  )
}

/**
 * The Rewards page's phone bar: Redeem AVA pinned at the foot (the detail pages' MobileDetailActionBar and its one
 * button), as every phone page acts, never from inside a card. Below md only; disabled until a redemption step is held.
 */
export function RewardsPhoneBar({
  redeemHref,
  redeemMinPoints,
  claimableAmount = 0,
}: {
  redeemHref?: string
  redeemMinPoints?: number
  claimableAmount?: number
}) {
  const { t } = useTranslation()
  const label =
    !redeemHref && redeemMinPoints && claimableAmount < redeemMinPoints
      ? formatPoints(redeemMinPoints, t("Redeem at {points} AVA"))
      : "Redeem AVA"
  return (
    <div className="md:hidden" data-testid="rewards-phone-bar">
      <MobileDetailActionBar className="grid grid-cols-1">
        <PhoneActionPair main={{ key: "redeem", label, ...(redeemHref ? { href: redeemHref } : { disabled: true }) }} more={[]} />
      </MobileDetailActionBar>
      <div aria-hidden className="h-[calc(4.5rem+env(safe-area-inset-bottom))]" />
    </div>
  )
}

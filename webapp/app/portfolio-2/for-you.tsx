"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useState } from "react"
import { CarouselArrowButtons, useOverflowCarousel } from "@/app/components/carousel-arrow-buttons"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { Bell, Gift, Sparkles, X } from "@/app/components/icons"
import { TokenIcon } from "@/app/components/token-icon"
import type { NotificationRow } from "@/app/components/site-chrome/notifications-panel"
import { buildLoopAvailableMarketRows } from "@/app/dashboard/_rewards-components/account-sections-shared"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { questHref, questsByTab } from "@/app/lib/data/rewards/quests"
import { formatApy } from "@/app/lib/format"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { loopMarketHref } from "@/app/lib/loop-system/read-model"
import type { WalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { api } from "@/convex/_generated/api"
import { cn } from "@/lib/utils"
import { weakestAccount, type BorrowSpokeGroup } from "./borrow-groups"
import {
  FOR_YOU_KIND_LABEL,
  REPAY_NUDGE_BELOW_HF,
  orderForYouCards,
  repayToReachHealthFactor,
  yearlyEarningsUsd,
  type ForYouCard,
} from "./for-you-model"
import { loopKindLabel } from "./loop-groups"
import type { DepositableToken } from "./use-depositable-tokens"

const DISMISSED_KEY = "avana.portfolio2.forYou.dismissed"
const NOTIFICATION_WINDOW_MS = 7 * 86_400_000
/** Alerts about health are covered by the live repay nudge, which goes away once the account is safe. */
const LIVE_COVERED_KINDS = new Set(["health", "liquidation-risk"])
const MAX_CARDS = 9

/** Notification highlights: the latest few from the last week (signed-in wallets only). */
function useNotificationHighlights(): NotificationRow[] {
  if (!hasConvexClient) return []
  return useNotificationHighlightsWithConvex()
}

function useNotificationHighlightsWithConvex(): NotificationRow[] {
  const { authedWallet, isSignedIn } = useSiweAuth()
  const wallet = isSignedIn && authedWallet ? authedWallet : null
  const rows = useSharedQuery(api.wallet.notifications.list, wallet ? { wallet, limit: 20 } : "skip") as
    | NotificationRow[]
    | null
    | undefined
  const [nowMs] = useState(() => Date.now())
  return useMemo(
    () =>
      (rows ?? [])
        .filter((row) => !LIVE_COVERED_KINDS.has(row.kind) && nowMs - row.createdAt < NOTIFICATION_WINDOW_MS)
        .slice(0, 2),
    [nowMs, rows],
  )
}

/** Dismissed card ids, kept in this browser only (a convenience; the cards come back if storage is cleared). */
function useDismissed() {
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DISMISSED_KEY)
      if (raw) setDismissed(new Set(JSON.parse(raw) as string[]))
    } catch {
      // Storage unavailable: nothing was dismissed.
    }
  }, [])
  const dismiss = useCallback((id: string) => {
    setDismissed((current) => {
      const next = new Set(current).add(id)
      try {
        window.localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next].slice(-100)))
      } catch {
        // Kept for this visit only.
      }
      return next
    })
  }, [])
  return { dismissed, dismiss }
}

/** Opens the header's notifications panel through its trigger, as the Settings panel is opened elsewhere. */
function openNotificationsPanel() {
  const trigger = document.querySelector<HTMLElement>('[data-header-trigger="notifications"]')
  trigger?.click()
}

export function ForYouSection({
  borrowGroups,
  loopRows,
  loopAvailable,
  depositable,
  rewards,
}: {
  borrowGroups: readonly BorrowSpokeGroup[]
  loopRows: readonly DashboardLoopRow[]
  loopAvailable: ReturnType<typeof buildLoopAvailableMarketRows>
  depositable: readonly DepositableToken[]
  rewards: WalletRewards | undefined
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { compact } = useCurrency()
  const notifications = useNotificationHighlights()
  const { dismissed, dismiss } = useDismissed()
  const { scrollerRef, canPrev, canNext, scrollByCard } = useOverflowCarousel()

  const cards = useMemo(() => {
    const out: ForYouCard[] = []
    const money = (usd: number) => (showDollarAmounts ? compact(usd) : "••••")

    // Health: the weakest borrow account below the Watch line, and how much repaying lifts it.
    const weakest = weakestAccount(borrowGroups)
    if (weakest && (weakest.block.healthFactor as number) < REPAY_NUDGE_BELOW_HF && weakest.block.debts[0]) {
      const debt = weakest.block.debts[0]
      const liquidationValueUsd = weakest.block.supply?.liquidationThresholdUsd ?? debt.liquidationThresholdUsd
      const plan = repayToReachHealthFactor(liquidationValueUsd, weakest.block.borrowedUsd)
      const hf = weakest.block.healthFactor as number
      if (plan) {
        out.push({
          id: `health:${weakest.block.accountId}:${Math.round(plan.repayUsd)}`,
          kind: "health",
          iconSymbol: debt.debtAssetSymbol,
          title: t("Repay {amount} of {symbol}")
            .replace("{amount}", money(plan.repayUsd))
            .replace("{symbol}", debt.debtAssetSymbol),
          reason: t("{venue} health is {hf} ({band})")
            .replace("{venue}", weakest.group.venue)
            .replace("{hf}", formatHealthFactor(hf))
            .replace("{band}", t(healthFactorBand(hf).label)),
          figure: formatHealthFactor(hf),
          figureAfter: formatHealthFactor(plan.healthFactorAfter),
          figureTone: hf < 1.2 ? "danger" : "warning",
          caption: t("Health factor after repaying"),
          href: actionPagePath("borrow", "repay", {
            market: debt.pool.id,
            ...(debt.id ? { debt: debt.id } : {}),
            return: "/portfolio-2",
          }),
        })
      }
    }
    // The riskiest loop below the Watch line.
    const riskyLoop = [...loopRows]
      .filter((row) => row.position.healthFactor != null && row.position.healthFactor < REPAY_NUDGE_BELOW_HF)
      .sort((a, b) => (a.position.healthFactor as number) - (b.position.healthFactor as number))[0]
    if (riskyLoop) {
      const hf = riskyLoop.position.healthFactor as number
      out.push({
        id: `health:loop:${riskyLoop.position.id}`,
        kind: "health",
        title: t("Deleverage {name}").replace("{name}", riskyLoop.market.pairLabel),
        reason: t("{name} health is {hf} ({band})")
          .replace("{name}", loopKindLabel(riskyLoop.market))
          .replace("{hf}", formatHealthFactor(hf))
          .replace("{band}", t(healthFactorBand(hf).label)),
        figure: formatHealthFactor(hf),
        figureTone: hf < 1.2 ? "danger" : "warning",
        caption: t("Health factor now"),
        href: actionPagePath("loop", "deleverage", {
          market: riskyLoop.market.id,
          position: riskyLoop.position.id,
          return: "/portfolio-2",
        }),
      })
    }

    for (const row of notifications) {
      out.push({
        id: `notification:${row.id}`,
        kind: "notification",
        title: row.title,
        reason: row.body,
        figure: "",
        caption: new Date(row.createdAt).toLocaleDateString(),
        href: row.href ?? "/portfolio-2",
      })
    }

    if (rewards && rewards.availablePoints >= rewards.redemption.pointsPerStep && rewards.availablePoints > 0) {
      const points = Math.floor(rewards.availablePoints).toLocaleString()
      out.push({
        id: `rewards:${Math.floor(rewards.availablePoints)}`,
        kind: "rewards",
        title: t("{points} points ready").replace("{points}", points),
        reason: t("From your Lend, Borrow and Loop activity"),
        figure: `${points} pts`,
        caption: t("Redeem on Rewards"),
        href: "/rewards",
      })
    }

    for (const token of depositable.slice(0, 2)) {
      out.push({
        id: `suggestion:lend:${token.marketId}`,
        kind: "suggestion",
        iconSymbol: token.symbol,
        title: t("{symbol} Lend").replace("{symbol}", token.symbol),
        reason: t("You hold {amount} {symbol}")
          .replace("{amount}", showDollarAmounts ? Math.floor(token.balance).toLocaleString() : "••••")
          .replace("{symbol}", token.symbol),
        figure: formatApy(token.apyPct),
        figureTone: "positive",
        caption: t("APY · about {amount} a year").replace(
          "{amount}",
          money(yearlyEarningsUsd(token.valueUsd, token.apyPct)),
        ),
        href: actionPagePath("lend", "deposit", { market: token.marketId, return: "/portfolio-2" }),
      })
    }

    for (const row of loopAvailable.slice(0, 1)) {
      out.push({
        id: `suggestion:loop:${row.market.id}`,
        kind: "suggestion",
        title: `${loopKindLabel(row.market)} · ${row.market.pairLabel}`,
        reason: t("Your unpledged LP qualifies, up to {max}×").replace("{max}", row.market.maxLeverage.toFixed(1)),
        figure: formatApy(row.market.netApyAtMax * 100),
        figureTone: "positive",
        caption: t("Net APR at target leverage"),
        href: loopMarketHref(row.market),
      })
    }

    if (rewards) {
      const quests = Object.values(questsByTab({ earned: t("Earned") }, rewards.completedQuests))
        .flat()
        .filter((quest) => quest.status === "available" && questHref(quest.id))
      for (const quest of quests.slice(0, 2)) {
        const points = Number.parseInt(quest.reward, 10)
        out.push({
          id: `quest:${quest.id}`,
          kind: "quest",
          ...(Number.isFinite(points) ? { points } : {}),
          title: t(quest.title),
          reason: t(quest.description),
          figure: `+${quest.reward}`,
          figureTone: "positive",
          caption: t(quest.cta),
          href: questHref(quest.id) as string,
        })
      }
    }
    return out
  }, [borrowGroups, compact, depositable, loopAvailable, loopRows, notifications, rewards, showDollarAmounts, t])

  const shown = orderForYouCards(cards, dismissed).slice(0, MAX_CARDS)
  if (shown.length === 0) return null

  return (
    <section aria-labelledby="for-you-title">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 id="for-you-title" className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground">
          {t("For you")}
        </h2>
        <div className="flex items-center gap-3">
          {canPrev || canNext ? (
            <CarouselArrowButtons
              canPrev={canPrev}
              canNext={canNext}
              onPrev={() => scrollByCard(-1)}
              onNext={() => scrollByCard(1)}
              prevLabel={t("Previous")}
              nextLabel={t("Next")}
            />
          ) : null}
          <button type="button" onClick={openNotificationsPanel} className="text-[14px] text-brand hover:underline">
            {t("Show more")}
          </button>
        </div>
      </div>
      <div
        ref={scrollerRef}
        className="overflow-x-auto pb-1 [scrollbar-width:none] snap-x snap-mandatory [&::-webkit-scrollbar]:hidden"
      >
        <ul className="flex gap-3">
          {shown.map((card) => (
            <li
              key={card.id}
              data-carousel-card
              className="w-[min(300px,85%)] shrink-0 snap-start sm:w-[calc((100%-0.75rem)/2)] lg:w-[calc((100%-1.5rem)/3)]"
            >
              <ForYouCardView card={card} onDismiss={() => dismiss(card.id)} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

const KIND_TONE: Record<ForYouCard["kind"], string> = {
  health: "bg-amber-500/10 text-amber-600",
  notification: "bg-muted text-foreground",
  rewards: "bg-brand/10 text-brand",
  suggestion: "bg-muted text-muted-foreground",
  quest: "bg-brand/10 text-brand",
}

const FIGURE_TONE = {
  positive: "text-success",
  warning: "text-amber-600",
  danger: "text-rose-600",
  default: "text-foreground",
} as const

function ForYouCardView({ card, onDismiss }: { card: ForYouCard; onDismiss: () => void }) {
  const { t } = useTranslation()
  return (
    <article className="relative flex h-full min-h-[196px] flex-col rounded-radius-md border border-border bg-background p-4">
      <div className="flex items-start justify-between gap-2 pr-6">
        {card.iconSymbol ? (
          <TokenIcon symbol={card.iconSymbol} size="md" />
        ) : (
          <span className="grid size-8 place-items-center rounded-full bg-muted text-brand">
            {card.kind === "notification" ? <Bell className="size-4" /> : <Gift className="size-4" />}
          </span>
        )}
        <span className={cn("rounded-full px-2 py-0.5 text-[11px]", KIND_TONE[card.kind])}>
          {t(FOR_YOU_KIND_LABEL[card.kind])}
          {card.points ? <span className="text-brand"> · +{card.points} pts</span> : null}
        </span>
      </div>
      <button
        type="button"
        aria-label={t("Dismiss")}
        onClick={onDismiss}
        className="absolute right-3 top-3 grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
      <Link href={card.href} className="mt-4 flex flex-1 flex-col">
        <h3 className="text-[15px] text-foreground">{card.title}</h3>
        <p className="mt-1 flex items-start gap-1.5 text-[13px] text-muted-foreground">
          <Sparkles className="mt-0.5 size-3 shrink-0 text-foreground" aria-hidden />
          <span className="line-clamp-2">{card.reason}</span>
        </p>
        {card.figure ? (
          <div className={cn("mt-3 font-data text-[26px] leading-none", FIGURE_TONE[card.figureTone ?? "default"])}>
            {card.figure}
            {card.figureAfter ? (
              <>
                <span className="mx-1.5 text-[18px] text-muted-foreground">→</span>
                <span className="text-success">{card.figureAfter}</span>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="mt-auto pt-3 text-[12px] text-muted-foreground">{card.caption}</div>
      </Link>
    </article>
  )
}

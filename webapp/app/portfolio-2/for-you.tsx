"use client"

import Link from "next/link"
import { useMemo, useState, useSyncExternalStore } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { ChevronLeft, ChevronRight, Sparkles, X } from "@/app/components/icons"
import { TokenIcon } from "@/app/components/token-icon"
import {
  categoryLabel,
  notificationIcon,
  translateNotificationText,
} from "@/app/components/site-chrome/notification-feed"
import { useNotificationFeed } from "@/app/components/site-chrome/use-notification-feed"
import type { buildLoopAvailableMarketRows } from "@/app/dashboard/_rewards-components/account-sections-shared"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { WalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { cn } from "@/lib/utils"
import { weakestAccount, type BorrowSpokeGroup } from "./borrow-groups"
import {
  buildForYouCards,
  forYouPage,
  REPAY_NUDGE_BELOW_HF,
  repayToReachHealthFactor,
  type ForYouCard,
  type ForYouLive,
} from "./for-you-model"
import { loopKindLabel } from "./loop-groups"
import type { DepositableToken } from "./use-depositable-tokens"

/** Opens the header's notifications panel through its trigger, as the drawer's gear opens Settings; an open panel stays open. */
function openNotificationsPanel() {
  const trigger = document.querySelector<HTMLElement>('[data-header-trigger="notifications"]')
  if (trigger && trigger.getAttribute("aria-expanded") !== "true") trigger.click()
}

/*
 * Whole cards per page, matching the grid's columns: three on wide screens as in the design, two on tablets and one
 * on phones, so no card is ever cut off at an edge.
 */
const WIDE = "(min-width: 1024px)"
const MEDIUM = "(min-width: 640px)"

function subscribeToWidth(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => undefined
  const queries = [window.matchMedia(WIDE), window.matchMedia(MEDIUM)]
  for (const query of queries) query.addEventListener("change", onChange)
  return () => {
    for (const query of queries) query.removeEventListener("change", onChange)
  }
}

function cardsPerPage(): number {
  if (typeof window.matchMedia !== "function") return 3
  return window.matchMedia(WIDE).matches ? 3 : window.matchMedia(MEDIUM).matches ? 2 : 1
}

export function ForYouSection({
  borrowGroups,
  loopRows,
  rewards,
}: {
  borrowGroups: readonly BorrowSpokeGroup[]
  loopRows: readonly DashboardLoopRow[]
  rewards: WalletRewards | undefined
  /** No longer read: the cards come from the notifications. The page can stop passing them. */
  loopAvailable?: ReturnType<typeof buildLoopAvailableMarketRows>
  depositable?: readonly DepositableToken[]
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { compact } = useCurrency()
  const feed = useNotificationFeed()
  const perPage = useSyncExternalStore(subscribeToWidth, cardsPerPage, () => 3)
  const [page, setPage] = useState(0)

  // What the health and rewards cards say when the wallet's live state allows.
  const live = useMemo(() => {
    const money = (usd: number) => (showDollarAmounts ? compact(usd) : "••••")
    let health: ForYouLive | null = null
    // The weakest borrow account below the Watch line, and how much repaying lifts it.
    const weakest = weakestAccount(borrowGroups)
    if (weakest && (weakest.block.healthFactor as number) < REPAY_NUDGE_BELOW_HF && weakest.block.debts[0]) {
      const debt = weakest.block.debts[0]
      const liquidationValueUsd = weakest.block.supply?.liquidationThresholdUsd ?? debt.liquidationThresholdUsd
      const plan = repayToReachHealthFactor(liquidationValueUsd, weakest.block.borrowedUsd)
      const hf = weakest.block.healthFactor as number
      if (plan) {
        health = {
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
        }
      }
    }
    // Otherwise the riskiest loop below the Watch line.
    const riskyLoop = [...loopRows]
      .filter((row) => row.position.healthFactor != null && row.position.healthFactor < REPAY_NUDGE_BELOW_HF)
      .sort((a, b) => (a.position.healthFactor as number) - (b.position.healthFactor as number))[0]
    if (!health && riskyLoop) {
      const hf = riskyLoop.position.healthFactor as number
      health = {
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
      }
    }
    let ready: ForYouLive | null = null
    if (rewards && rewards.availablePoints >= rewards.redemption.pointsPerStep && rewards.availablePoints > 0) {
      const points = Math.floor(rewards.availablePoints).toLocaleString()
      ready = {
        title: t("{points} points ready").replace("{points}", points),
        reason: t("From your Lend, Borrow and Loop activity"),
        figure: `${points} pts`,
        caption: t("Redeem on Rewards"),
        href: "/rewards",
      }
    }
    return { health, rewards: ready }
  }, [borrowGroups, compact, loopRows, rewards, showDollarAmounts, t])

  const cards = useMemo(
    () =>
      feed.rows
        ? buildForYouCards(feed.rows, live, (row) => ({
            title: translateNotificationText(row.title, t),
            reason: translateNotificationText(row.body, t),
            caption: new Date(row.createdAt).toLocaleDateString(),
            href: row.href ?? "/portfolio-2",
          }))
        : [],
    [feed.rows, live, t],
  )

  if (cards.length === 0) return null
  const view = forYouPage(cards, page, perPage)

  return (
    <section aria-labelledby="for-you-title">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h2 id="for-you-title" className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground">
          {t("For you")}
        </h2>
        <button type="button" onClick={openNotificationsPanel} className="text-[14px] text-brand hover:underline">
          {t("Show more")}
        </button>
      </div>
      <div className="relative">
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {view.cards.map((card) => (
            <li key={card.id} className="min-w-0">
              <ForYouCardView card={card} onDismiss={() => feed.markRead(card.notificationIds)} />
            </li>
          ))}
        </ul>
        {view.page > 0 ? <EdgeArrow side="previous" label={t("Previous")} onClick={() => setPage(view.page - 1)} /> : null}
        {view.page < view.pageCount - 1 ? (
          <EdgeArrow side="next" label={t("Next")} onClick={() => setPage(view.page + 1)} />
        ) : null}
      </div>
    </section>
  )
}

/**
 * The round arrow on the row's edge (the design's "next"), centred on the cards. It overhangs the row into the page
 * gutter, by less than the gutter is wide, so the page never scrolls sideways.
 */
function EdgeArrow({ side, label, onClick }: { side: "previous" | "next"; label: string; onClick: () => void }) {
  const Icon = side === "next" ? ChevronRight : ChevronLeft
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        "absolute top-1/2 z-10 grid size-9 -translate-y-1/2 place-items-center rounded-full border border-border bg-background text-foreground shadow-md transition-colors hover:bg-hover",
        side === "next" ? "right-1 sm:-right-3 lg:-right-[18px]" : "left-1 sm:-left-3 lg:-left-4",
      )}
    >
      <Icon className="size-4" />
    </button>
  )
}

const KIND_TONE: Record<ForYouCard["kind"], string> = {
  health: "bg-amber-500/10 text-amber-600",
  rewards: "bg-brand/10 text-brand",
  notification: "bg-muted text-muted-foreground",
}

const FIGURE_TONE = {
  positive: "text-success",
  warning: "text-amber-600",
  danger: "text-rose-600",
  default: "text-foreground",
} as const

function ForYouCardView({ card, onDismiss }: { card: ForYouCard; onDismiss: () => void }) {
  const { t } = useTranslation()
  const { icon: Icon, tone } = notificationIcon({ kind: card.notificationKind, category: card.category })
  const label =
    card.kind === "health" ? t("Health alert") : card.kind === "rewards" ? t("Rewards") : categoryLabel(card.category, t)
  return (
    <article className="relative flex h-full min-h-[196px] flex-col rounded-radius-md border border-border bg-background p-4">
      <div className="flex items-start justify-between gap-2 pr-6">
        {card.iconSymbol ? (
          <TokenIcon symbol={card.iconSymbol} size="md" />
        ) : (
          <span className="grid size-8 place-items-center rounded-full bg-muted">
            <Icon className={cn("size-4", tone)} aria-hidden />
          </span>
        )}
        <span className={cn("rounded-full px-2 py-0.5 text-[11px]", KIND_TONE[card.kind])}>{label}</span>
      </div>
      <button
        type="button"
        aria-label={t("Dismiss")}
        title={t("Dismiss")}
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

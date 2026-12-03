"use client"

import Link from "next/link"
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { ChevronLeft, ChevronRight, Gift, X } from "@/app/components/icons"
import { NotificationIcon } from "@/app/components/notification-icon"
import { categoryLabel, translateNotificationText } from "@/app/components/site-chrome/notification-feed"
import { useNotificationFeed } from "@/app/components/site-chrome/use-notification-feed"
import { TokenIcon } from "@/app/components/token-icon"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { questHref, questsByTab } from "@/app/lib/data/rewards/quests"
import { formatApy, formatTokenAmount } from "@/app/lib/format"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import type { WalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { cn } from "@/lib/utils"
import { weakestAccount, type BorrowSpokeGroup } from "./borrow-groups"
import {
  buildForYouCards,
  forYouPage,
  REPAY_NUDGE_BELOW_HF,
  repayToReachHealthFactor,
  swapFigure,
  type ForYouCard,
  type ForYouFiller,
  type ForYouLive,
} from "./for-you-model"
import { PILL_BUTTON_CLASS } from "./list-primitives"
import { loopKindLabel } from "./loop-groups"
import { useDepositableTokens } from "./use-depositable-tokens"

const RETURN_HREF = "/portfolio-2"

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
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { compact } = useCurrency()
  const { walletId } = useAvanaIdentity()
  const depositable = useDepositableTokens(walletId).tokens
  const feed = useNotificationFeed()
  const priceFor = useCanonicalPriceFor()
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
          action: {
            label: t("Repay"),
            href: actionPagePath("borrow", "repay", {
              market: debt.pool.id,
              ...(debt.id ? { debt: debt.id } : {}),
              return: RETURN_HREF,
            }),
          },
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
        action: {
          label: t("Deleverage"),
          href: actionPagePath("loop", "deleverage", {
            market: riskyLoop.market.id,
            position: riskyLoop.position.id,
            return: RETURN_HREF,
          }),
        },
      }
    }
    let ready: ForYouLive | null = null
    if (rewards && rewards.availablePoints >= rewards.redemption.pointsPerStep && rewards.availablePoints > 0) {
      const points = Math.floor(rewards.availablePoints).toLocaleString()
      ready = {
        title: t("{points} points ready").replace("{points}", points),
        reason: t("From your Lend, Borrow and Loop activity"),
        figure: `${points} pts`,
        action: { label: t("Redeem"), href: "/rewards" },
      }
    }
    return { health, rewards: ready }
  }, [borrowGroups, compact, loopRows, rewards, showDollarAmounts, t])

  // Suggestions (the wallet's tokens a Lend market takes, best yearly earnings first), then open quests: what fills
  // the row when there are fewer than three notifications.
  const fillers = useMemo<ForYouFiller[]>(() => {
    const suggestions = depositable.slice(0, 2).map(
      (token): ForYouFiller => ({
        id: `suggestion:${token.marketId}`,
        kind: "suggestion",
        iconSymbol: token.symbol,
        title: t("{symbol} Lend").replace("{symbol}", token.symbol),
        reason: t("You hold {amount} {symbol}")
          .replace("{amount}", showDollarAmounts ? formatTokenAmount(token.balance) : "••••")
          .replace("{symbol}", token.symbol),
        figure: formatApy(token.apyPct),
        figureTone: "positive",
        action: {
          label: t("Deposit"),
          href: actionPagePath("lend", "deposit", { market: token.marketId, return: RETURN_HREF }),
        },
      }),
    )
    const quests = Object.values(questsByTab({ earned: t("Earned") }, rewards?.completedQuests ?? new Set()))
      .flat()
      .filter((quest) => quest.status === "available")
      .map(
        (quest): ForYouFiller => ({
          id: `quest:${quest.id}`,
          kind: "quest",
          title: t(quest.title),
          reason: t(quest.description),
          figure: `+${quest.reward}`,
          action: { label: t(quest.cta), href: questHref(quest.id) ?? "/rewards" },
        }),
      )
    return [...suggestions, ...quests]
  }, [depositable, rewards?.completedQuests, showDollarAmounts, t])

  const cards = useMemo(
    () =>
      feed.rows
        ? buildForYouCards(
            feed.rows,
            live,
            (row) => {
              // A filled swap's card shows the swap's value, as the other cards show theirs (P20).
              const figure = swapFigure(row.body, priceFor, compact, !showDollarAmounts)
              return {
                title: translateNotificationText(row.title, t),
                reason: translateNotificationText(row.body, t),
                action: { label: t("View"), href: row.href ?? RETURN_HREF },
                ...(figure ? { figure } : {}),
              }
            },
            fillers,
          )
        : [],
    [compact, feed.rows, fillers, live, priceFor, showDollarAmounts, t],
  )

  if (cards.length === 0) return null
  const view = forYouPage(cards, page, perPage)

  return (
    <section aria-labelledby="for-you-title">
      <div className="mb-3.5 flex items-center justify-between gap-3">
        <h2 id="for-you-title" className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground">
          {t("For you")}
        </h2>
        <button type="button" onClick={openNotificationsPanel} className="text-[14px] text-brand hover:underline">
          {t("Show more")}
        </button>
      </div>
      <div className="relative">
        {/* Grid rows stretch every card to the tallest, so the cards and their buttons line up. */}
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {view.cards.map((card) => {
            // Acting on a notification's card, or dismissing it, marks the notification read (P11).
            const markRead = card.notificationIds.length > 0 ? () => feed.markRead(card.notificationIds) : undefined
            return (
              <li key={card.id} className="min-w-0">
                <ForYouCardView card={card} onDismiss={markRead} onAct={markRead} />
              </li>
            )
          })}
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

/** Each kind's icon tile; every kind's label shares one badge (P20). */
const KIND_STYLE: Record<ForYouCard["kind"], { tile: string }> = {
  health: { tile: "bg-amber-500/10" },
  rewards: { tile: "bg-brand/10" },
  notification: { tile: "bg-muted" },
  suggestion: { tile: "bg-emerald-500/10" },
  quest: { tile: "bg-violet-500/10" },
}

/** The one label badge every card wears, whatever its kind. */
const KIND_BADGE_CLASS = "bg-muted text-muted-foreground"

const FIGURE_TONE = {
  positive: "text-success",
  warning: "text-amber-600",
  danger: "text-rose-600",
  default: "text-foreground",
} as const

/**
 * The card's icon, in its kind's tile: a notification's own token or pair (the shared resolver, as the bell's panel
 * draws it), a suggestion's token, or a quest's gift.
 */
function CardIcon({ card }: { card: ForYouCard }): ReactNode {
  const icon = card.iconRow ? (
    <NotificationIcon row={card.iconRow} />
  ) : card.iconSymbol ? (
    <TokenIcon symbol={card.iconSymbol} size="sm" />
  ) : (
    <Gift className="size-4 text-violet-600" aria-hidden />
  )
  return (
    <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", KIND_STYLE[card.kind].tile)} aria-hidden>
      {icon}
    </span>
  )
}

function ForYouCardView({
  card,
  onDismiss,
  onAct,
}: {
  card: ForYouCard
  onDismiss?: () => void
  /** The card's action was taken. */
  onAct?: () => void
}) {
  const { t } = useTranslation()
  const label =
    card.kind === "health"
      ? t("Health alert")
      : card.kind === "rewards"
        ? t("Rewards")
        : card.kind === "suggestion"
          ? t("Earn")
          : card.kind === "quest"
            ? t("Quest")
            : card.category
              ? categoryLabel(card.category, t)
              : ""
  return (
    <article
      className="relative flex h-full min-h-[190px] flex-col rounded-radius-lg border border-border bg-background p-4"
      data-kind={card.kind}
    >
      <div className={cn("flex items-start justify-between gap-2", onDismiss && "pr-7")}>
        <CardIcon card={card} />
        {label ? (
          <span className={cn("rounded-full px-2 py-0.5 text-[11.5px]", KIND_BADGE_CLASS)} data-testid="for-you-badge">
            {label}
          </span>
        ) : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          aria-label={t("Dismiss")}
          title={t("Dismiss")}
          onClick={onDismiss}
          className="absolute right-3 top-3 grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
      <h3 className="mt-2.5 line-clamp-1 text-[15px] font-medium text-foreground">{card.title}</h3>
      <p className="mt-1 line-clamp-2 text-[13px] text-muted-foreground">{card.reason}</p>
      {card.figure ? (
        <div className={cn("mt-3 font-data text-[26px] leading-none", FIGURE_TONE[card.figureTone ?? "default"])}>
          {card.figure}
          {card.figureAfter ? (
            <>
              <span className="mx-1.5 text-[16px] text-muted-foreground">→</span>
              <span className="text-success">{card.figureAfter}</span>
            </>
          ) : null}
        </div>
      ) : null}
      <div className="mt-auto pt-4">
        <Link href={card.action.href} onClick={onAct} className={PILL_BUTTON_CLASS}>
          {card.action.label}
        </Link>
      </div>
    </article>
  )
}

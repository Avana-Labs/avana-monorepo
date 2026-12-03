"use client"

import Link from "next/link"
import { useMemo, type ReactNode } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { Gift, X } from "@/app/components/icons"
import { NotificationIcon } from "@/app/components/notification-icon"
import { translateNotificationText, type NotificationRow } from "@/app/components/site-chrome/notification-feed"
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
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { weakestAccount, type BorrowSpokeGroup } from "./borrow-groups"
import {
  buildForYouCards,
  REPAY_NUDGE_BELOW_HF,
  repayToReachHealthFactor,
  swapFigure,
  type ForYouCard,
  type ForYouFiller,
  type ForYouLive,
} from "./for-you-model"
import { loopKindLabel } from "./loop-groups"
import { useDepositableTokens } from "./use-depositable-tokens"

const RETURN_HREF = "/portfolio-2"

/** Opens the header's notifications panel through its trigger, as the drawer's gear opens Settings; an open panel stays open. */
function openNotificationsPanel() {
  const trigger = document.querySelector<HTMLElement>('[data-header-trigger="notifications"]')
  if (trigger && trigger.getAttribute("aria-expanded") !== "true") trigger.click()
}

/*
 * M16: a strip card is ~190px wide at 1024 and ~236px from ~1150 (three cards in the main column), so a title that
 * carries a count, an amount or a name, or runs past three words, takes a short form of two or three words here and
 * leaves its details to the line under it. The bell's panel and the Rewards page keep the full titles.
 */

/** A notification's title on its card: the points and health cards' short titles, then the feed's own title. */
function notificationCardTitle(row: Pick<NotificationRow, "kind" | "title">, t: (key: string) => string): string {
  switch (row.kind) {
    case "rewards-ready":
      return t("Points ready")
    case "health":
      return t("Low health")
    // "USDC supply rate rose": the token and the rates are in the line under it.
    case "rate-change":
      return t("Rate change")
    default:
      return translateNotificationText(row.title, t)
  }
}

/** A quest's title on its card; a quest whose own title fits keeps it. */
function questCardTitle(quest: { id: string; title: string }, t: (key: string) => string): string {
  switch (quest.id) {
    case "review-risk-basics":
      return t("Risk primer")
    case "favorite-market":
    case "favorite-lend-market":
      return t("Pin a market")
    case "first-lend-deposit":
      return t("First deposit")
    case "first-borrow":
      return t("First loan")
    case "pledge-uniswap-v3-position":
      return t("Pledge LP")
    case "share-referral-link":
      return t("Copy link")
    case "invite-first-wallet":
    case "bring-3-active-users":
      return t("Invite friends")
    default:
      return t(quest.title)
  }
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

  // What the health and rewards cards say when the wallet's live state allows.
  const live = useMemo(() => {
    let health: ForYouLive | null = null
    // The weakest borrow account below the Watch line, and how much repaying lifts it.
    const weakest = weakestAccount(borrowGroups)
    if (weakest && (weakest.block.healthFactor as number) < REPAY_NUDGE_BELOW_HF && weakest.block.debts[0]) {
      const debt = weakest.block.debts[0]
      const liquidationValueUsd = weakest.block.supply?.liquidationThresholdUsd ?? debt.liquidationThresholdUsd
      const plan = repayToReachHealthFactor(liquidationValueUsd, weakest.block.borrowedUsd)
      const hf = weakest.block.healthFactor as number
      if (plan) {
        // A short title (M16): "Repay $2.1K of GHO" ran past the card. The health before → after is the line
        // under it, and Repay opens on this debt.
        health = {
          iconSymbol: debt.debtAssetSymbol,
          title: t("Low health"),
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
        title: t("Low health"),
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
      // The count sits in the line under the title (M16): "1,284 points ready" ran past the card at 1440.
      ready = {
        title: t("Points ready"),
        reason: t("From your Lend, Borrow and Loop activity"),
        figure: `${points} pts`,
        action: { label: t("Redeem"), href: "/rewards" },
      }
    }
    return { health, rewards: ready }
  }, [borrowGroups, loopRows, rewards, t])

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
          title: questCardTitle(quest, t),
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
                title: notificationCardTitle(row, t),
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

  // P26: a compact strip under the chart, in the slot the four figures had: three small cards in a row.
  return (
    <section aria-labelledby="for-you-title" data-testid="portfolio2-for-you">
      <div className="mb-2 flex h-6 items-center justify-between gap-3">
        <h2 id="for-you-title" className={SECTION_TITLE_CLASS}>
          {t("For you")}
        </h2>
        <button type="button" onClick={openNotificationsPanel} className="text-[13px] text-brand hover:underline">
          {t("Show more")}
        </button>
      </div>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {cards.slice(0, FOR_YOU_STRIP_CARDS).map((card) => {
          // Acting on a notification's card, or dismissing it, marks the notification read (P11).
          const markRead = card.notificationIds.length > 0 ? () => feed.markRead(card.notificationIds) : undefined
          return (
            <li key={card.id} className="min-w-0">
              <ForYouCardView card={card} onDismiss={markRead} onAct={markRead} />
            </li>
          )
        })}
      </ul>
    </section>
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

/** The strip's cards: one row of three, the rest behind Show more (the bell's panel). */
const FOR_YOU_STRIP_CARDS = 3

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
    <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", KIND_STYLE[card.kind].tile)} aria-hidden>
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
  // M16: the title has its own line across the whole card, so the action never takes from it (a ~190px card at 1024
  // still gives it ~145px). Under it, the icon beside the card's value with the action at the bottom right. Every line
  // is one line of fixed height, so each card is 86px tall whatever its text and the strip never jumps.
  return (
    <article
      className="relative flex h-full flex-col gap-1.5 rounded-radius-lg border border-border bg-background py-3 pl-3 pr-4"
      data-kind={card.kind}
    >
      <h3 className={cn("mb-0 truncate text-[13px] font-medium leading-[18px] text-foreground", onDismiss && "pr-4")}>
        {card.title}
      </h3>
      <div className="flex h-9 items-center gap-3">
        <CardIcon card={card} />
        <div className="flex min-w-0 flex-1 flex-col">
          {card.figure ? (
            <div className={cn("truncate font-data text-[15px] leading-5", FIGURE_TONE[card.figureTone ?? "default"])}>
              {card.figure}
              {card.figureAfter ? (
                <>
                  <span className="mx-1 text-[12px] text-muted-foreground">→</span>
                  <span className="text-success">{card.figureAfter}</span>
                </>
              ) : null}
            </div>
          ) : (
            <p className="mb-0 truncate text-[12px] leading-5 text-muted-foreground">{card.reason}</p>
          )}
          <Link
            href={card.action.href}
            onClick={onAct}
            className="max-w-full self-end truncate text-[13px] leading-4 text-brand hover:underline"
          >
            {card.action.label}
          </Link>
        </div>
      </div>
      {onDismiss ? (
        <button
          type="button"
          aria-label={t("Dismiss")}
          title={t("Dismiss")}
          onClick={onDismiss}
          className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      ) : null}
    </article>
  )
}

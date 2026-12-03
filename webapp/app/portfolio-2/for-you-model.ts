import {
  isHealthAlert,
  type NotificationCategory,
  type NotificationRow,
} from "@/app/components/site-chrome/notification-feed"

/**
 * "For you": highlights of the wallet's notification feed. Each card stands for unread notifications and carries the
 * newest one's id; dismissing it marks them read, so For you and the bell's panel always agree. Health alerts share
 * one card and rewards notices another, and when the wallet's live state allows, those two say what to do now (the
 * repayment that lifts health, the points ready to redeem) instead of the notification's own text. Fewer than three
 * notifications leave room for suggestions and quests, so the row is always full. Every card ends on one action.
 */

export type ForYouKind = "health" | "rewards" | "notification" | "suggestion" | "quest"

/** The button at the bottom of a card: a two-word verb ("Repay", "Redeem", "View", "Deposit") and where it goes. */
export type ForYouAction = { label: string; href: string }

export type ForYouCard = {
  /** The newest notification the card stands for, or the suggestion's or quest's own id. */
  id: string
  kind: ForYouKind
  /** The newest notification's category, which names a plain notification card. */
  category?: NotificationCategory
  /** The newest notification's kind. */
  notificationKind?: string
  /** Every notification the card stands for: dismissing the card marks them all read. None for a suggestion or quest. */
  notificationIds: string[]
  /** The notification the card's icon is drawn from, with the shared resolver (`NotificationIcon`). */
  iconRow?: Pick<NotificationRow, "kind" | "category" | "body">
  /** A suggestion's token, for its icon. */
  iconSymbol?: string
  title: string
  /** One short line under the title. */
  reason: string
  /** The card's one clear value, such as "1.74", "1,240 pts" or "5.22%"; `figureAfter` draws "before → after". */
  figure: string
  figureAfter?: string
  figureTone?: "positive" | "warning" | "danger" | "default"
  action: ForYouAction
}

/** What a health or rewards card says when the wallet's live state allows. */
export type ForYouLive = Omit<ForYouCard, "id" | "kind" | "category" | "notificationKind" | "notificationIds" | "iconRow">

/** A notification as a plain card shows it; a swap's card also has its value as the figure. */
export type ForYouText = Pick<ForYouCard, "title" | "reason" | "action"> & Partial<Pick<ForYouCard, "figure">>

/** A swap notification's body: "2,500 USDC → 2,497.10 USDT". */
const SWAP_BODY = /^([\d,]+(?:\.\d+)?)\s+(\S+)\s+→\s+([\d,]+(?:\.\d+)?)\s+(\S+)$/

/**
 * The figure of a swap notification's card (P20): the value received at the token's price (else the one paid), else
 * the amount received as written; dots while amounts are hidden; null for any other notification.
 */
export function swapFigure(
  body: string,
  priceFor: (symbol: string) => number | undefined,
  money: (usd: number) => string,
  masked = false,
): string | null {
  const match = SWAP_BODY.exec(body.trim())
  if (!match) return null
  if (masked) return "••••"
  const [, paidAmount, paidSymbol, receivedAmount, receivedSymbol] = match
  const legs = [
    [receivedAmount, receivedSymbol],
    [paidAmount, paidSymbol],
  ] as const
  for (const [amount, symbol] of legs) {
    const price = symbol ? priceFor(symbol) : undefined
    const quantity = Number((amount ?? "").replace(/,/g, ""))
    if (price != null && price > 0 && Number.isFinite(quantity)) return money(quantity * price)
  }
  return `${receivedAmount ?? ""} ${receivedSymbol ?? ""}`.trim()
}

/** A suggestion or quest that fills the row when there are fewer notifications than cards. */
export type ForYouFiller = Omit<ForYouCard, "notificationIds" | "category" | "notificationKind" | "iconRow"> & {
  kind: "suggestion" | "quest"
}

/** The row always holds this many cards, filled from suggestions, then quests, when notifications run short. */
export const FOR_YOU_MIN_CARDS = 3

/** Three pages of three. */
export const MAX_FOR_YOU_CARDS = 9

/** A repay nudge appears below this health factor (the top of the Watch band). */
export const REPAY_NUDGE_BELOW_HF = 1.75
/** The health factor the nudge's repayment lifts the account to. */
export const REPAY_NUDGE_TARGET_HF = 2.25

/**
 * The repayment (USD) that lifts an account from `borrowedUsd` debt to `targetHf`, given its liquidation value.
 * HF = liquidation value ÷ debt, so the debt after is liquidation value ÷ target. Rounded up to two significant
 * figures so the card names a plain amount; null when no repayment is needed or the account has no liquidation value.
 */
export function repayToReachHealthFactor(
  liquidationValueUsd: number,
  borrowedUsd: number,
  targetHf = REPAY_NUDGE_TARGET_HF,
): { repayUsd: number; healthFactorAfter: number } | null {
  if (!(liquidationValueUsd > 0) || !(borrowedUsd > 0) || !(targetHf > 0)) return null
  const exact = borrowedUsd - liquidationValueUsd / targetHf
  if (!(exact > 0)) return null
  const repayUsd = Math.min(borrowedUsd, roundUpSignificant(exact, 2))
  const remaining = borrowedUsd - repayUsd
  return { repayUsd, healthFactorAfter: remaining > 0 ? liquidationValueUsd / remaining : Number.POSITIVE_INFINITY }
}

export function roundUpSignificant(value: number, digits: number): number {
  if (!(value > 0)) return 0
  const magnitude = 10 ** (Math.floor(Math.log10(value)) - digits + 1)
  return Math.ceil(value / magnitude) * magnitude
}

/** Yearly earnings of `amountUsd` at `apyPct`. */
export function yearlyEarningsUsd(amountUsd: number, apyPct: number): number {
  return amountUsd > 0 && apyPct > 0 ? (amountUsd * apyPct) / 100 : 0
}

/**
 * The cards for the feed's unread rows (newest first): the health alerts' card, the rewards card, then one card per
 * other notification, newest first. With fewer than three, the fillers (suggestions, then quests) complete the row.
 */
export function buildForYouCards(
  rows: readonly NotificationRow[],
  live: { health: ForYouLive | null; rewards: ForYouLive | null },
  text: (row: NotificationRow) => ForYouText,
  fillers: readonly ForYouFiller[] = [],
): ForYouCard[] {
  const unread = rows.filter((row) => !row.read)
  const card = (kind: ForYouKind, group: readonly NotificationRow[], content: ForYouLive | ForYouText): ForYouCard => ({
    id: group[0].id,
    kind,
    category: group[0].category,
    notificationKind: group[0].kind,
    notificationIds: group.map((row) => row.id),
    iconRow: { kind: group[0].kind, category: group[0].category, body: group[0].body },
    figure: "",
    ...content,
  })
  const cards: ForYouCard[] = []
  const alerts = unread.filter(isHealthAlert)
  if (alerts.length > 0) cards.push(card("health", alerts, live.health ?? text(alerts[0])))
  const ready = unread.filter((row) => row.kind === "rewards-ready")
  if (ready.length > 0) cards.push(card("rewards", ready, live.rewards ?? text(ready[0])))
  for (const row of unread) {
    if (!isHealthAlert(row) && row.kind !== "rewards-ready") cards.push(card("notification", [row], text(row)))
  }
  for (const filler of fillers) {
    if (cards.length >= FOR_YOU_MIN_CARDS) break
    cards.push({ ...filler, notificationIds: [] })
  }
  return cards.slice(0, MAX_FOR_YOU_CARDS)
}

/** One page of cards, with the page clamped to the cards there are (a dismissal can empty the last page). */
export function forYouPage<T>(cards: readonly T[], page: number, perPage: number) {
  const size = Math.max(1, Math.floor(perPage))
  const pageCount = Math.max(1, Math.ceil(cards.length / size))
  const current = Math.min(Math.max(0, Math.floor(page)), pageCount - 1)
  return { cards: cards.slice(current * size, current * size + size), page: current, pageCount }
}

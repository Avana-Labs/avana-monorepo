import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Gift,
  Repeat,
  TrendingUp,
  type IconComponent,
} from "@/app/components/icons"
import { formatShortUnit, localizeFigureLabel } from "@/app/lib/currency/format"
import { notificationPhrase, renderNotificationText } from "@/convex/lib/notificationText"

/*
 * The wallet's notification feed as the header bell, its panel and Portfolio 2's For you show it: the row shape, the
 * icons, the translated titles and the reads made in this tab. No React here, so each piece is tested directly.
 */

export type NotificationCategory = "earn" | "borrow" | "loop" | "rewards" | "positions"

/** A row of `wallet/notifications:list` (services/convex wallet/notifications.ts, or the Sandbox engine's). */
export type NotificationRow = {
  id: string
  category: NotificationCategory
  kind: string
  title: string
  body: string
  href?: string
  createdAt: number
  read: boolean
}

/** Rows the panel and For you read: the backend's maximum, and the same arguments, so they share one subscription. */
export const NOTIFICATION_FEED_LIMIT = 100

const ALERT_KINDS = new Set(["health", "liquidation-risk", "liquidation"])

/** A health alert: health falling, liquidation risk, or a liquidation that happened. */
export function isHealthAlert(row: Pick<NotificationRow, "kind">): boolean {
  return ALERT_KINDS.has(row.kind)
}

/** "now", "2m", "3h", "1d", "5w" from a timestamp. */
export function relativeTime(at: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - at) / 1000))
  if (seconds < 60) return "now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return formatShortUnit(minutes, "minute")
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return formatShortUnit(hours, "hour")
  const days = Math.floor(hours / 24)
  if (days < 7) return formatShortUnit(days, "day")
  return formatShortUnit(Math.floor(days / 7), "week")
}

const CATEGORY_ICONS: Record<NotificationCategory, { icon: IconComponent; tone: string }> = {
  positions: { icon: Activity, tone: "text-amber-500" },
  borrow: { icon: CheckCircle2, tone: "text-emerald-500" },
  earn: { icon: TrendingUp, tone: "text-muted-foreground" },
  loop: { icon: Repeat, tone: "text-muted-foreground" },
  rewards: { icon: Gift, tone: "text-brand" },
}

const DANGER_KINDS = new Set(["tx-failed", "liquidation", "liquidated", "liquidation-risk"])

/** A row's icon: red for failures and liquidations, otherwise its category's. */
export function notificationIcon(row: Pick<NotificationRow, "kind" | "category">): { icon: IconComponent; tone: string } {
  if (DANGER_KINDS.has(row.kind)) return { icon: AlertCircle, tone: "text-destructive" }
  return CATEGORY_ICONS[row.category] ?? CATEGORY_ICONS.earn
}

const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  earn: "Earn",
  borrow: "Borrow",
  loop: "Loop",
  rewards: "Rewards",
  positions: "Positions",
}

/**
 * A category's name, as the panel's tabs show it. The words are the app's own product names, already translated; the
 * lookup stays dynamic because French writes "Positions" the same way, which the literal-key check reads as missing.
 */
export function categoryLabel(category: NotificationCategory, t: (key: string) => string): string {
  return t(CATEGORY_LABELS[category])
}

/**
 * A notification title or body in the visitor's language. The backend and the Sandbox write English: the backend's
 * fixed sentences are keys (services/convex lib/notificationText.ts; an older row's "Supply is confirmed on chain."
 * reads as today's "Deposit: confirmed on chain."), the phrases below are the Sandbox's, and anything else (sentences
 * with figures in them, names, amounts) shows as written.
 */
export function translateNotificationText(text: string, t: (key: string) => string): string {
  if (notificationPhrase(text)) return renderNotificationText(text, t)
  switch (text) {
    case "Supply confirmed":
    case "Deposit confirmed":
      return t("Deposit confirmed")
    case "Withdrawal confirmed":
      return t("Withdrawal confirmed")
    case "Position pledged":
      return t("Position pledged")
    case "Position withdrawn":
      return t("Position withdrawn")
    case "Borrow confirmed":
      return t("Borrow confirmed")
    case "Repayment confirmed":
      return t("Repayment confirmed")
    case "Transaction confirmed":
      return t("Transaction confirmed")
    case "Transaction failed":
      return t("Transaction failed")
    case "Loop opened":
      return t("Loop opened")
    case "Loop increased":
      return t("Loop increased")
    case "Loop deleveraged":
      return t("Loop deleveraged")
    case "Loop closed":
      return t("Loop closed")
    case "Swap filled":
      return t("Swap filled")
    case "Stake confirmed":
      return t("Stake confirmed")
    case "Unstake confirmed":
      return t("Unstake confirmed")
    case "Rewards claimed":
      return t("Rewards claimed")
    case "Cooldown started":
      return t("Cooldown started")
    case "Cooldown complete":
      return t("Cooldown complete")
    case "Health factor is low":
      return t("Health factor is low")
    case "Liquidation risk":
      return t("Liquidation risk")
    case "Rewards ready to redeem":
      return t("Rewards ready to redeem")
    // A row stored before the product was named Earn reads the same.
    case "From your Lend, Borrow and Loop activity":
    case "From your Earn, Borrow and Loop activity":
      return t("From your Earn, Borrow and Loop activity")
    default:
      return text
  }
}

const USD_AMOUNT = /\$(\d[\d,]*(?:\.\d+)?)/g
/** A number followed by a token symbol ("1,485.01 USDC", "0.5 wstETH"), not by a word ("1.00 it can be"). */
const TOKEN_AMOUNT = /\b\d[\d,]*(?:\.\d+)?(?=\s+(?:[A-Z]|[a-z]+[A-Z])[A-Za-z0-9]*\b)/g
const HIDDEN = "••••"

/**
 * A notification body as Settings asks for it. The Sandbox writes its bodies with dollar figures ("WBTC · $54,543.62")
 * and token amounts ("1 ETH → 1,485.01 USDC"): the dollar figures show in the chosen currency, and with Hide balances
 * on both read as dots. Health factors and percentages are not balances and stay.
 */
export function displayNotificationBody(body: string, options: { exact: (usd: number) => string; hide: boolean }): string {
  // Each dollar figure is held by a private-use mark while the rest of the body (health factors, token amounts,
  // percentages, written in English) takes the viewer's digits: "WBTC · 1,85" beside "2,00", never "1.85" (L7).
  const amounts: string[] = []
  const held = body.replace(USD_AMOUNT, (_match, digits: string) => {
    amounts.push(options.hide ? HIDDEN : options.exact(Number(digits.replace(/,/g, ""))))
    return String.fromCharCode(0xe000 + amounts.length - 1)
  })
  const shown = localizeFigureLabel(options.hide ? held.replace(TOKEN_AMOUNT, HIDDEN) : held)
  return shown.replace(/[\ue000-\uf8ff]/g, (mark) => amounts[mark.charCodeAt(0) - 0xe000] ?? "")
}

/** The rows with the reads made in this tab applied, ahead of the backend's answer (see use-notification-feed.ts). */
export function withLocalReads(rows: readonly NotificationRow[], readIds: ReadonlySet<string>): NotificationRow[] {
  if (readIds.size === 0) return rows as NotificationRow[]
  return rows.map((row) => (row.read || !readIds.has(row.id) ? row : { ...row, read: true }))
}

/** Read ids kept per wallet in this tab; older ones have long left the feed. */
export const MAX_LOCAL_READS = 300

/** `current` plus `ids`, newest last, at most MAX_LOCAL_READS. */
export function addReadIds(current: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> {
  const next = [...current, ...ids.filter((id) => !current.has(id))]
  return new Set(next.slice(-MAX_LOCAL_READS))
}

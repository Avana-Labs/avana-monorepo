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

export type NotificationCategory = "earn" | "borrow" | "loop" | "rewards" | "positions"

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
  rewards: { icon: Gift, tone: "text-[hsl(var(--brand))]" },
}

const DANGER_KINDS = new Set(["tx-failed", "liquidation", "liquidated", "liquidation-risk"])

/** A row's icon: red for failures and liquidations, otherwise its category's. */
export function notificationIcon(row: Pick<NotificationRow, "kind" | "category">): { icon: IconComponent; tone: string } {
  if (DANGER_KINDS.has(row.kind)) return { icon: AlertCircle, tone: "text-destructive" }
  return CATEGORY_ICONS[row.category] ?? CATEGORY_ICONS.earn
}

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
    // A notification saved before Loop was named Leverage keeps its old title.
    case "Loop opened":
    case "Leverage opened":
      return t("Leverage opened")
    case "Loop increased":
    case "Leverage increased":
      return t("Leverage increased")
    case "Loop deleveraged":
    case "Leverage reduced":
      return t("Leverage reduced")
    case "Loop closed":
    case "Leverage closed":
      return t("Leverage closed")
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
    case "From your Lend, Borrow and Loop activity":
    case "From your Earn, Borrow and Loop activity":
    case "From your Earn, Borrow and Leverage activity":
      return t("From your Earn, Borrow and Leverage activity")
    default:
      return text
  }
}

const USD_AMOUNT = /\$(\d[\d,]*(?:\.\d+)?)/g
const TOKEN_AMOUNT = /\b\d[\d,]*(?:\.\d+)?(?=\s+(?:[A-Z]|[a-z]+[A-Z])[A-Za-z0-9]*\b)/g
const HIDDEN = "••••"

/** A notification body as Settings asks for it. Health factors and percentages are not balances and stay. */
export function displayNotificationBody(body: string, options: { exact: (usd: number) => string; hide: boolean }): string {
  // Each dollar figure is held by a private-use mark while the rest of the body (health factors, token amounts, percentages, written in English) takes the viewer's digits: "WBTC · 1,85" beside "2,00", never "1.85".
  const amounts: string[] = []
  const held = body.replace(USD_AMOUNT, (_match, digits: string) => {
    amounts.push(options.hide ? HIDDEN : options.exact(Number(digits.replace(/,/g, ""))))
    return String.fromCharCode(0xe000 + amounts.length - 1)
  })
  const shown = localizeFigureLabel(options.hide ? held.replace(TOKEN_AMOUNT, HIDDEN) : held)
  return shown.replace(/[\ue000-\uf8ff]/g, (mark) => amounts[mark.charCodeAt(0) - 0xe000] ?? "")
}

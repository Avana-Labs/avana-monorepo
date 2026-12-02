"use client"

import Link from "next/link"
import { useEffect, useId, useMemo, useState } from "react"
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Gift,
  Repeat,
  Search,
  Settings,
  TrendingUp,
  X,
  type IconComponent,
} from "@/app/components/icons"
import { api } from "@/convex/_generated/api"
import { sharedMutation, useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { cn } from "@/lib/utils"
import { usePushNotifications } from "./push-notifications"

export const NOTIFICATION_TABS = ["all", "earn", "borrow", "loop", "rewards", "positions"] as const
export type NotificationTab = (typeof NOTIFICATION_TABS)[number]
const TAB_LABELS: Record<NotificationTab, string> = {
  all: "All",
  earn: "Earn",
  borrow: "Borrow",
  loop: "Loop",
  rewards: "Rewards",
  positions: "Positions",
}

export type NotificationRow = {
  id: string
  category: Exclude<NotificationTab, "all">
  kind: string
  title: string
  body: string
  href?: string
  createdAt: number
  read: boolean
}

const CATEGORY_ICONS: Record<NotificationRow["category"], { icon: IconComponent; tone: string }> = {
  positions: { icon: Activity, tone: "text-amber-500" },
  borrow: { icon: CheckCircle2, tone: "text-emerald-500" },
  earn: { icon: TrendingUp, tone: "text-muted-foreground" },
  loop: { icon: Repeat, tone: "text-muted-foreground" },
  rewards: { icon: Gift, tone: "text-brand" },
}

function iconFor(row: NotificationRow) {
  if (row.kind === "tx-failed" || row.kind === "liquidated" || row.kind === "liquidation-risk") {
    return { icon: AlertCircle, tone: "text-destructive" }
  }
  return CATEGORY_ICONS[row.category] ?? CATEGORY_ICONS.earn
}

/** "now", "2m", "3h", "1d", "5w" from a timestamp. */
export function relativeTime(at: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - at) / 1000))
  if (seconds < 60) return "now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`
  return `${Math.floor(days / 7)}w`
}

/**
 * The notifications drawer's content: title, gear and close, search, product tabs, the list, and "Enable Push
 * Notifications" / "Clear All". The desktop drawer and the mobile menu's sheet render it.
 */
export function NotificationsPanel({
  onClose,
  onOpenSettings,
  showHeader = true,
}: {
  onClose: () => void
  onOpenSettings?: () => void
  /** The mobile sheet has its own title and back button. */
  showHeader?: boolean
}) {
  const { t } = useTranslation()
  const { authedWallet, isSignedIn } = useSiweAuth()
  const wallet = isSignedIn && authedWallet ? authedWallet : null
  const [tab, setTab] = useState<NotificationTab>("all")
  const [query, setQuery] = useState("")
  const searchId = useId()
  const rows = useSharedQuery(api.wallet.notifications.list, wallet ? { wallet, limit: 100 } : "skip") as
    | NotificationRow[]
    | null
    | undefined
  const push = usePushNotifications(wallet)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  // Opening the drawer reads what it shows: mark everything read once the list has loaded.
  const hasUnread = (rows ?? []).some((row) => !row.read)
  useEffect(() => {
    if (!wallet || !hasUnread) return
    const id = window.setTimeout(() => void sharedMutation(api.wallet.notifications.markAllRead, { wallet }), 1500)
    return () => window.clearTimeout(id)
  }, [hasUnread, wallet])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return (rows ?? []).filter(
      (row) =>
        (tab === "all" || row.category === tab) &&
        (!needle || row.title.toLowerCase().includes(needle) || row.body.toLowerCase().includes(needle)),
    )
  }, [query, rows, tab])

  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex items-center justify-between px-4 pb-2 pt-4", !showHeader && "hidden")}>
        <h2 className="text-[16px] font-medium text-foreground">{t("Notifications")}</h2>
        <div className="flex items-center gap-1">
          {onOpenSettings ? (
            <button
              type="button"
              aria-label={t("Notification settings")}
              title={t("Notification settings")}
              onClick={onOpenSettings}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
            >
              <Settings className="size-4" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label={t("Close")}
            onClick={onClose}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div className="px-4 pb-2">
        <label htmlFor={searchId} className="sr-only">
          {t("Search")}
        </label>
        <div className="flex h-9 items-center gap-2 rounded-md bg-surface-inset px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            id={searchId}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search")}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
      </div>

      <div role="tablist" aria-label={t("Notification categories")} className="flex gap-3 overflow-x-auto border-b border-border px-4">
        {NOTIFICATION_TABS.map((option) => (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={tab === option}
            onClick={() => setTab(option)}
            className={cn(
              "relative shrink-0 pb-2 pt-1 text-[13px] transition-colors",
              tab === option ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t(TAB_LABELS[option])}
            {tab === option ? <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 bg-brand" /> : null}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!wallet ? (
          <p className="mb-0 px-4 py-10 text-center text-[13px] text-muted-foreground">
            {t("Connect a wallet to get notifications.")}
          </p>
        ) : rows === undefined ? (
          <p className="mb-0 px-4 py-10 text-center text-[13px] text-muted-foreground">{t("Loading…")}</p>
        ) : visible.length === 0 ? (
          <p className="mb-0 px-4 py-10 text-center text-[13px] text-muted-foreground">{t("No notifications yet.")}</p>
        ) : (
          <ul>
            {visible.map((row) => {
              const { icon: Icon, tone } = iconFor(row)
              const body = (
                <div className="flex gap-3 px-4 py-3">
                  <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-inset">
                    <Icon className={cn("size-4", tone)} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="mb-0 flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                      <span className="truncate">{row.title}</span>
                      {!row.read ? (
                        <span aria-label={t("Unread")} className="size-1.5 shrink-0 rounded-full bg-brand" />
                      ) : null}
                    </p>
                    <p className="mb-0 mt-0.5 text-[12px] leading-snug text-muted-foreground">{row.body}</p>
                  </div>
                  <time dateTime={new Date(row.createdAt).toISOString()} className="shrink-0 text-[11px] text-muted-foreground">
                    {relativeTime(row.createdAt, now) === "now" ? t("Just now") : relativeTime(row.createdAt, now)}
                  </time>
                </div>
              )
              return (
                <li key={row.id} className="border-b border-border last:border-b-0">
                  {row.href ? (
                    <Link href={row.href} onClick={onClose} className="block hover:bg-hover">
                      {body}
                    </Link>
                  ) : (
                    body
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="flex gap-2 border-t border-border p-3">
        {push.supported ? (
          <button
            type="button"
            disabled={!wallet || push.state === "working" || push.state === "enabled"}
            onClick={() => void push.enable()}
            className="h-9 flex-1 rounded-md border border-border text-[13px] text-foreground hover:bg-hover disabled:opacity-60"
          >
            {push.state === "enabled"
              ? t("Push notifications on")
              : push.state === "denied"
                ? t("Push notifications blocked")
                : t("Enable Push Notifications")}
          </button>
        ) : (
          <span className="flex-1" />
        )}
        <button
          type="button"
          disabled={!wallet || !rows || rows.length === 0}
          onClick={() => wallet && void sharedMutation(api.wallet.notifications.clearAll, { wallet })}
          className="h-9 rounded-md border border-border px-3 text-[13px] text-destructive hover:bg-hover disabled:opacity-60"
        >
          {t("Clear All")}
        </button>
      </div>
    </div>
  )
}

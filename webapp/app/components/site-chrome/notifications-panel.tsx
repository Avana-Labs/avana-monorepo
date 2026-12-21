"use client"

import Link from "next/link"
import { useEffect, useId, useMemo, useState } from "react"
import { Search, Settings, X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { NotificationIcon } from "@/app/components/notification-icon"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { categoryLabel, displayNotificationBody, relativeTime, translateNotificationText } from "./notification-feed"
import { usePushNotifications } from "./push-notifications"
import { useNotificationFeed } from "./use-notification-feed"

export type { NotificationRow } from "./notification-feed"
export { relativeTime } from "./notification-feed"

export const NOTIFICATION_TABS = ["all", "earn", "borrow", "loop", "rewards", "positions"] as const
export type NotificationTab = (typeof NOTIFICATION_TABS)[number]

/**
 * The notifications drawer's content: title, "Mark all read", gear and close, search, product tabs, the list, and
 * "Enable Push Notifications" / "Clear All". The desktop drawer and the mobile menu's sheet render it.
 *
 * Opening it does not mark everything read: Portfolio 2's For you shows the unread notifications and its "Show more"
 * opens this panel, so a look here must not empty For you. A notification is read once it is opened here, dismissed
 * from For you, or covered by "Mark all read".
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
  const feed = useNotificationFeed()
  const { wallet, rows } = feed
  const [tab, setTab] = useState<NotificationTab>("all")
  const [query, setQuery] = useState("")
  const searchId = useId()
  const push = usePushNotifications(wallet)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  const { exact } = useCurrency()
  const hide = !(useOptionalDisplayPreferences()?.showDollarAmounts ?? true)
  // The text as shown, so the search matches what the visitor reads.
  const shown = useMemo(
    () =>
      (rows ?? []).map((row) => ({
        row,
        title: translateNotificationText(row.title, t),
        body: displayNotificationBody(translateNotificationText(row.body, t), { exact, hide }),
      })),
    [exact, hide, rows, t],
  )
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return shown.filter(
      ({ row, title, body }) =>
        (tab === "all" || row.category === tab) &&
        (!needle || title.toLowerCase().includes(needle) || body.toLowerCase().includes(needle)),
    )
  }, [query, shown, tab])
  const hasUnread = shown.some(({ row }) => !row.read)

  const markAllRead = (
    <button
      type="button"
      disabled={!hasUnread}
      onClick={feed.markAllRead}
      className="shrink-0 text-[13px] text-brand hover:underline disabled:pointer-events-none disabled:opacity-50"
    >
      {t("Mark all read")}
    </button>
  )

  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex items-center justify-between gap-3 px-4 pb-2 pt-4", !showHeader && "hidden")}>
        <h2 className="text-[16px] font-medium text-foreground">{t("Notifications")}</h2>
        <div className="flex items-center gap-3">
          {markAllRead}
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
      </div>
      {/* The mobile sheet's own header has no room for it, so it sits above the search there. */}
      {showHeader ? null : <div className="flex justify-end px-4 pb-1 pt-3">{markAllRead}</div>}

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
            {option === "all" ? t("All") : categoryLabel(option, t)}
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
            {visible.map(({ row, title, body }) => {
              const age = relativeTime(row.createdAt, now)
              const content = (
                <div className="flex gap-3 px-4 py-3">
                  {/* The row's token or pair, as its Activity row shows it (the shared notification icon resolver). */}
                  <NotificationIcon row={row} className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="mb-0 flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                      <span className="truncate">{title}</span>
                      {!row.read ? (
                        <span aria-label={t("Unread")} className="size-1.5 shrink-0 rounded-full bg-brand" />
                      ) : null}
                    </p>
                    <p className="mb-0 mt-0.5 text-[12px] leading-snug text-muted-foreground">{body}</p>
                  </div>
                  <time dateTime={new Date(row.createdAt).toISOString()} className="shrink-0 text-[11px] text-muted-foreground">
                    {age === "now" ? t("Just now") : age}
                  </time>
                </div>
              )
              return (
                <li key={row.id} className="border-b border-border last:border-b-0">
                  {row.href ? (
                    <Link
                      href={row.href}
                      onClick={() => {
                        if (!row.read) feed.markRead([row.id])
                        onClose()
                      }}
                      className="block hover:bg-hover"
                    >
                      {content}
                    </Link>
                  ) : (
                    content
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
          onClick={feed.clearAll}
          className="h-9 rounded-md border border-border px-3 text-[13px] text-destructive hover:bg-hover disabled:opacity-60"
        >
          {t("Clear All")}
        </button>
      </div>
    </div>
  )
}

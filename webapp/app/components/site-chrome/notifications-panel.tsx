"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { NotificationIcon } from "@/app/components/notification-icon"
import { useOptionalDisplayPreferences, useOptionalLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"
import { useCurrency } from "@/app/lib/currency/use-currency"
import type { HealthFactorAlert } from "@/app/lib/settings/app-settings"
import {
  briefLines,
  fill,
  greeting,
  healthBarPosition,
  hf,
  iconRowOf,
  itemCopy,
  POSITION_ALERT_PRESETS,
  watchItems,
  type DigestItem,
} from "./notification-digest"
import { usePublishedPortfolioBrief, withPortfolioBrief } from "@/app/portfolio-2/portfolio-brief"
import { usePushNotifications } from "./push-notifications"
import { useNotificationDigest } from "./use-notification-digest"

export type { NotificationRow } from "./notification-feed"
export { relativeTime } from "./notification-feed"

type T = (key: string) => string

/** Formats money in the visitor's currency (hidden as •••• when they hide amounts) and a time as "in 2 days". */
export function useDigestFormatters() {
  const { exact } = useCurrency()
  const hide = !(useOptionalDisplayPreferences()?.showDollarAmounts ?? true)
  const language = useOptionalLocaleDisplayPreferences()?.language ?? "EN"
  return useMemo(() => {
    const relative = new Intl.RelativeTimeFormat(LANGUAGE_HTML_LANG[language] ?? "en", { numeric: "auto" })
    return {
      money: (usd: number) => (hide ? "••••" : exact(usd)),
      when: (at: number) => {
        const minutes = Math.round((at - Date.now()) / 60_000)
        if (Math.abs(minutes) < 60) return relative.format(minutes, "minute")
        const hours = Math.round(minutes / 60)
        if (Math.abs(hours) < 48) return relative.format(hours, "hour")
        return relative.format(Math.round(hours / 24), "day")
      },
    }
  }, [exact, hide, language])
}

const TONE_BAR: Record<string, string> = {
  danger: "bg-destructive",
  warning: "bg-amber-500",
  good: "bg-emerald-500",
  neutral: "bg-brand",
}

/** The health bar: 1.00 (liquidation) at the left edge, the position's alert level marked, its health filled. */
export function HealthBar({ value, alertBelow, t }: { value: number | null; alertBelow: number; t: T }) {
  const at = value === null ? 1 : healthBarPosition(value)
  const tone = value === null ? "bg-emerald-500" : value < 1.1 ? "bg-destructive" : value < alertBelow ? "bg-amber-500" : "bg-emerald-500"
  return (
    <div className="mt-2">
      <div className="relative h-1.5 rounded-full bg-surface-inset" role="img" aria-label={fill(t("Health {hf}"), { hf: value === null ? "2.00+" : hf(value) })}>
        <div className={cn("absolute inset-y-0 left-0 rounded-full", tone)} style={{ width: `${Math.max(4, at * 100)}%` }} />
        <span
          aria-hidden
          className="absolute -top-0.5 h-2.5 w-0.5 rounded-full bg-foreground/60"
          style={{ left: `${healthBarPosition(alertBelow) * 100}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
        <span>{fill(t("Liquidation {hf}"), { hf: "1.00" })}</span>
        <span>
          {t("Your alert")} {hf(alertBelow)}
        </span>
      </div>
    </div>
  )
}

function ItemRow({
  item,
  t,
  formatters,
  onNavigate,
  onSetAlert,
  quiet = false,
  expanded = false,
  onToggle,
}: {
  /** Whether this position's alert-level row is open (one at a time, set by the panel). */
  expanded?: boolean
  onToggle?: () => void
  /** Things to watch: an outlined button, so only Needs you carries the brand fill. */
  quiet?: boolean
  item: DigestItem
  t: T
  formatters: ReturnType<typeof useDigestFormatters>
  onNavigate: () => void
  onSetAlert?: (key: string, below: HealthFactorAlert) => void
}) {
  const copy = itemCopy(item, t, formatters)
  const isPosition = typeof item.healthFactor !== "undefined" && item.positionKey !== undefined
  return (
    <li className="px-4 py-3">
      <div className="flex gap-3">
        <NotificationIcon row={iconRowOf(item)} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="mb-0 flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                {copy.tone !== "neutral" ? <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_BAR[copy.tone])} /> : null}
                <span className="truncate">{copy.title}</span>
              </p>
              <p className="mb-0 mt-0.5 text-[12px] leading-snug text-muted-foreground">{copy.body}</p>
            </div>
            <Link
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[12px] font-medium transition-colors",
                quiet ? "border border-border text-foreground hover:bg-hover" : "bg-brand text-white hover:opacity-90",
              )}
            >
              {copy.button}
            </Link>
          </div>
          {isPosition ? (
            <>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={`alert-level-${item.id}`}
                aria-label={t("Alert me below")}
                onClick={onToggle}
                className="block w-full rounded-md text-start focus-visible:outline-2 focus-visible:outline-brand"
              >
                <HealthBar value={item.healthFactor ?? null} alertBelow={item.alertBelow ?? 2} t={t} />
              </button>
              {expanded && onSetAlert && item.positionKey ? (
                <div id={`alert-level-${item.id}`} className="mt-2 flex items-center justify-between gap-2">
                  <span className="truncate text-[11px] text-muted-foreground">{t("Alert me below")}</span>
                  <div role="radiogroup" aria-label={t("Alert me below")} className="flex gap-1">
                    {POSITION_ALERT_PRESETS.map((preset) => {
                      const on = item.alertBelow === preset.below
                      return (
                        <button
                          key={preset.below}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => onSetAlert(item.positionKey as string, preset.below)}
                          title={t(preset.label)}
                          aria-label={`${t(preset.label)} ${hf(preset.below)}`}
                          className={cn(
                            "h-6 whitespace-nowrap rounded-full border px-2 text-[11px] tabular-nums transition-colors",
                            on ? "border-brand bg-brand text-white" : "border-border text-muted-foreground hover:bg-hover hover:text-foreground",
                          )}
                        >
                          {hf(preset.below)}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </li>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-border">
      <h3 className="mb-0 px-4 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      <ul className="divide-y divide-border">{children}</ul>
    </section>
  )
}

/**
 * The notifications drawer's content, top to bottom: the brief (a greeting and what changed over the last day), Needs
 * you (one action each, most urgent first) and Things to watch (positions with their health and the visitor's own
 * alert level, and opportunities). Transaction receipts stay in Activity. With nothing to say it stays short. The
 * desktop drawer and the mobile menu's sheet render it.
 */
export function NotificationsPanel({
  onClose,
  showHeader = true,
}: {
  onClose: () => void
  /** The mobile sheet has its own title and back button. */
  showHeader?: boolean
}) {
  const { t } = useTranslation()
  const { wallet, digest: readDigest, quota, setPositionAlert, previewCritical } = useNotificationDigest()
  // The brief's earnings and best performer as the Portfolio shows them, where its sessions publish them (the
  // Sandbox): its engine's digest priced loops from another catalog (9.39% beside the Loop tab's 25.59%).
  const portfolioBrief = usePublishedPortfolioBrief()
  const digest = useMemo(() => {
    if (!readDigest || portfolioBrief === null) return readDigest
    return portfolioBrief === "pending" ? undefined : withPortfolioBrief(readDigest, portfolioBrief)
  }, [portfolioBrief, readDigest])
  const push = usePushNotifications(wallet)
  const formatters = useDigestFormatters()
  const [hour, setHour] = useState<number | null>(null)
  // The visitor's own clock, read after hydration so the server's hour never shows.
  useEffect(() => setHour(new Date().getHours()), [])

  const [openAlert, setOpenAlert] = useState<string | null>(null)
  const toggle = (id: string) => setOpenAlert((current) => (current === id ? null : id))
  const lines = digest ? briefLines(digest, t, formatters) : []
  const needs = digest?.needs ?? []
  const watch = watchItems(digest?.watch ?? [])
  const quiet = needs.length === 0

  return (
    <div className="flex h-full flex-col">
      {/* The greeting is the drawer's title (Josue, 22 Dec); the dialog keeps "Notifications" as its name. No gear or
          close icon beside it (Josue, 22 Dec): the drawer closes on Escape or a click outside, and the settings live in
          the header. It sits a little lower so the greeting isn't pressed to the top. */}
      <div className={cn("flex items-center justify-between gap-3 px-4 pb-2 pt-7", !showHeader && "hidden")}>
        <h2 data-testid="notifications-title" className="min-w-0 truncate text-[18px] font-medium leading-tight text-foreground">
          {hour === null ? "\u00a0" : greeting(digest?.name ?? null, hour, t)}
        </h2>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!wallet ? (
          <p className="mb-0 px-4 py-10 text-center text-[13px] text-muted-foreground">{t("Connect a wallet to see what needs you.")}</p>
        ) : digest === undefined ? (
          <p className="mb-0 px-4 py-10 text-center text-[13px] text-muted-foreground">{t("Loading…")}</p>
        ) : digest === null ? (
          // The read failed (S7-69): never "Nothing needs you right now" for a wallet that may be near liquidation.
          <p role="status" data-testid="notifications-failed" className="mb-0 px-4 py-10 text-center text-[13px] text-muted-foreground">
            {t("Notifications did not load. Try again in a moment.")}
          </p>
        ) : (
          <>
            <div data-testid="notifications-brief" className={cn("px-4 pb-4", showHeader ? "pt-0" : "pt-2")}>
              {/* The phone's sheet has its own title, so the greeting leads the brief there. */}
              {showHeader ? null : (
                <p className="mb-1.5 text-[18px] font-medium leading-tight text-foreground">
                  {hour === null ? "\u00a0" : greeting(digest?.name ?? null, hour, t)}
                </p>
              )}
              {lines.map((line, index) => (
                <p key={line} className={cn("mb-0 text-[13px] leading-snug text-muted-foreground", index > 0 && "mt-1.5")}>
                  {line}
                </p>
              ))}
              {quiet ? <p className={cn("mb-0 text-[13px] leading-snug text-foreground", lines.length > 0 && "mt-1.5")}>{t("Nothing needs you right now.")}</p> : null}
              {quota ? (
                <p className="mb-0 mt-3 text-[12px] text-muted-foreground">
                  {fill(t("{left} of {limit} Ask AI questions left today."), {
                    left: String(Math.max(0, quota.limit - quota.used)),
                    limit: String(quota.limit),
                  })}
                </p>
              ) : null}
            </div>
            {needs.length > 0 ? (
              <Section title={t("Needs you")}>
                {needs.map((item) => (
                  <ItemRow key={item.id} item={item} t={t} formatters={formatters} onNavigate={onClose} onSetAlert={setPositionAlert} expanded={openAlert === item.id} onToggle={() => toggle(item.id)} />
                ))}
              </Section>
            ) : null}
            {watch.length > 0 ? (
              <Section title={t("Things to watch")}>
                {watch.map((item) => (
                  <ItemRow key={item.id} quiet item={item} t={t} formatters={formatters} onNavigate={onClose} onSetAlert={setPositionAlert} expanded={openAlert === item.id} onToggle={() => toggle(item.id)} />
                ))}
              </Section>
            ) : null}
          </>
        )}
      </div>

      {push.supported || previewCritical ? (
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
          {previewCritical ? (
            <button
              type="button"
              onClick={() => previewCritical(!digest?.critical?.preview)}
              className="h-9 rounded-md border border-border px-3 text-[13px] text-foreground hover:bg-hover"
            >
              {digest?.critical?.preview ? t("Stop preview") : t("Preview alert")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

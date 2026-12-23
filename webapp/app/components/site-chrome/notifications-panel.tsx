"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { AlertTriangle, Eye, Sparkles, TrendingUp, type IconComponent } from "@/app/components/icons"
import { PANEL_SURFACE_CLASS } from "@/app/components/card-surface-tokens"
import { useOptionalDisplayPreferences, useOptionalLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"
import { useCurrency } from "@/app/lib/currency/use-currency"
import type { HealthFactorAlert } from "@/app/lib/settings/app-settings"
import {
  fill,
  greeting,
  healthBarPosition,
  hf,
  itemCopy,
  lowestHealth,
  pairLabel,
  pct,
  POSITION_ALERT_PRESETS,
  summaryLine,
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
    const narrow = new Intl.RelativeTimeFormat(LANGUAGE_HTML_LANG[language] ?? "en", { numeric: "auto", style: "narrow" })
    return {
      money: (usd: number) => (hide ? "••••" : exact(usd)),
      /** How long ago, short: "now", "2m ago", "3h ago". */
      ago: (at: number, now: number) => {
        const minutes = Math.floor(Math.max(0, now - at) / 60_000)
        if (minutes < 1) return narrow.format(0, "second")
        if (minutes < 60) return narrow.format(-minutes, "minute")
        const hours = Math.floor(minutes / 60)
        return hours < 24 ? narrow.format(-hours, "hour") : narrow.format(-Math.floor(hours / 24), "day")
      },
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

type Tone = "danger" | "warning" | "good"
/** A position's health against liquidation (1.10) and its own alert level. */
const healthTone = (value: number | null, alertBelow: number): Tone =>
  value === null ? "good" : value < 1.1 ? "danger" : value < alertBelow ? "warning" : "good"
const TONE_TEXT: Record<Tone, string> = { danger: "text-destructive", warning: "text-warning", good: "text-foreground" }

/** The small health bar: 1.00 (liquidation) at the left edge, the position's alert level marked, its health filled. */
export function HealthBar({ value, alertBelow, t }: { value: number | null; alertBelow: number; t: T }) {
  const at = value === null ? 1 : healthBarPosition(value)
  return (
    <span className="relative block h-1 w-14 shrink-0 rounded-full bg-foreground/10" role="img" aria-label={fill(t("Health {hf}"), { hf: value === null ? "2.00+" : hf(value) })}>
      <span className={cn("absolute inset-y-0 left-0 rounded-full", TONE_BAR[healthTone(value, alertBelow)])} style={{ width: `${Math.max(4, at * 100)}%` }} />
      <span aria-hidden className="absolute -top-0.5 h-2 w-0.5 rounded-full bg-foreground/60" style={{ left: `${healthBarPosition(alertBelow) * 100}%` }} />
    </span>
  )
}

/** A rounded card with a small icon header, the time (or nothing) on its right. */
function Card({ icon: Icon, title, aside, testId, children }: { icon: IconComponent; title: string; aside?: string | null; testId?: string; children: React.ReactNode }) {
  return (
    <section data-testid={testId} className={PANEL_SURFACE_CLASS}>
      <header className="mb-1 flex items-center gap-1.5 text-muted-foreground">
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <h3 className="mb-0 min-w-0 flex-1 truncate text-[12px] font-medium leading-none text-muted-foreground">{title}</h3>
        {aside ? <span className="shrink-0 text-[12px] leading-none">{aside}</span> : null}
      </header>
      {children}
    </section>
  )
}

/** A Today row: label on the left, value on the right, one line. */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex h-7 items-center justify-between gap-3 text-[13px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="mb-0 flex min-w-0 items-center justify-end gap-1.5 text-foreground">{children}</dd>
    </div>
  )
}

/**
 * One line per item. Needs you: a status dot, the name (a position adds its health and opens its alert level), the
 * action as a text link. Watching: a position's name links to it, its bar and health open its alert level; an offer
 * keeps its action link. The item's sentence is the row's tooltip.
 */
function ItemRow({
  item,
  t,
  formatters,
  onNavigate,
  onSetAlert,
  watching = false,
  expanded = false,
  onToggle,
}: {
  /** Whether this position's alert-level row is open (one at a time, set by the panel). */
  expanded?: boolean
  onToggle?: () => void
  /** A Watching row (no status dot; a position shows its health bar). */
  watching?: boolean
  item: DigestItem
  t: T
  formatters: ReturnType<typeof useDigestFormatters>
  onNavigate: () => void
  onSetAlert?: (key: string, below: HealthFactorAlert) => void
}) {
  const copy = itemCopy(item, t, formatters)
  const isPosition = typeof item.healthFactor !== "undefined" && item.positionKey !== undefined
  const health = typeof item.healthFactor === "number" ? hf(item.healthFactor) : null
  const tone = healthTone(item.healthFactor ?? null, item.alertBelow ?? 2)
  const label = isPosition
    ? pairLabel(item.subject)
    : item.kind === "cooldown-ready" && item.amountUsd !== undefined
      ? `${item.subject} · ${formatters.money(item.amountUsd)}`
      : copy.title
  const action = (
    <Link href={item.href} onClick={onNavigate} className="shrink-0 whitespace-nowrap text-[13px] font-medium text-brand hover:underline">
      {copy.button}
    </Link>
  )
  const toggleProps = {
    type: "button" as const,
    "aria-expanded": expanded,
    "aria-controls": `alert-level-${item.id}`,
    onClick: onToggle,
  }
  return (
    <li className="py-0.5">
      <div className="flex h-8 items-center gap-2 text-[13px]" title={copy.body}>
        {watching && isPosition ? (
          <>
            <Link href={item.href} onClick={onNavigate} className="min-w-0 flex-1 truncate text-foreground hover:underline">
              {label}
            </Link>
            <button {...toggleProps} aria-label={t("Alert me below")} className="flex shrink-0 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-brand">
              <HealthBar value={item.healthFactor ?? null} alertBelow={item.alertBelow ?? 2} t={t} />
              <span className={cn("w-9 text-end tabular-nums", TONE_TEXT[tone])}>{health ?? "2.00+"}</span>
            </button>
          </>
        ) : (
          <>
            {watching ? null : <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_BAR[copy.tone])} />}
            {isPosition ? (
              <button {...toggleProps} title={t("Alert me below")} className="flex min-w-0 flex-1 items-center gap-1 rounded-md text-start text-foreground focus-visible:outline-2 focus-visible:outline-brand">
                <span className="truncate">{label}</span>
                {health ? <span className={cn("shrink-0 tabular-nums", TONE_TEXT[tone])}>· {health}</span> : null}
              </button>
            ) : (
              <span className="min-w-0 flex-1 truncate text-foreground">{label}</span>
            )}
            {action}
          </>
        )}
      </div>
      {isPosition && expanded && onSetAlert && item.positionKey ? (
        <div id={`alert-level-${item.id}`} className="mb-1 flex items-center justify-between gap-2">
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
    </li>
  )
}

/**
 * The notifications drawer's content, one card each, top to bottom (Josue, 22 Dec): Summary (one sentence built from
 * the wallet's numbers), Today (earned, best position, lowest health, rewards), Needs you (one action each, most
 * urgent first) and Watching (positions with their health bar and the visitor's own alert level, and opportunities).
 * Every row is one line. Transaction receipts stay in Activity. The desktop drawer and the mobile menu's sheet render it.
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
  const needs = digest?.needs ?? []
  const watch = watchItems(digest?.watch ?? [])
  // When the numbers last arrived, for the Summary's "2m ago", and a clock that moves it on.
  const [stamp, setStamp] = useState<number | null>(null)
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (digest) setStamp(Date.now())
  }, [digest])
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  // The phone's sheet has no title, so the greeting leads the Summary there; on desktop it is the drawer's title.
  const lead = showHeader || hour === null ? null : greeting(digest?.name ?? null, hour, t)
  const summary = digest ? summaryLine(digest, t, formatters, lead) : ""
  const lowest = digest ? lowestHealth(digest) : null
  const best = digest?.brief.best ?? null
  const earned = digest?.brief.earnedUsd ?? null
  const rewards = needs.some((item) => item.kind === "rewards-ready")
  const hasToday = (earned !== null && earned >= 0.01) || best !== null || lowest !== null || rewards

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
          <div className={cn("flex flex-col gap-2 px-3 pb-3", showHeader ? "pt-1" : "pt-2")}>
            <Card icon={Sparkles} title={t("Summary")} aside={stamp === null ? null : formatters.ago(stamp, Math.max(now, stamp))} testId="notifications-brief">
              <p className="mb-0 text-[13px] leading-snug text-foreground">{summary}</p>
              {quota ? (
                <p className="mb-0 mt-2 text-[12px] text-muted-foreground">
                  {fill(t("{left} of {limit} Ask AI questions left today."), {
                    left: String(Math.max(0, quota.limit - quota.used)),
                    limit: String(quota.limit),
                  })}
                </p>
              ) : null}
            </Card>
            {hasToday ? (
              <Card icon={TrendingUp} title={t("Today")}>
                <dl className="mb-0">
                  {earned !== null && earned >= 0.01 ? (
                    <Fact label={t("Earned, 24h")}>
                      <span className="truncate tabular-nums">{formatters.money(earned)}</span>
                    </Fact>
                  ) : null}
                  {best ? (
                    <Fact label={t("Best position")}>
                      <span className="truncate">{pairLabel(best.subject)}</span>
                      <span className="shrink-0 tabular-nums">{pct(best.apyPct)}</span>
                    </Fact>
                  ) : null}
                  {lowest ? (
                    <Fact label={t("Lowest health")}>
                      <span className="truncate">{pairLabel(lowest.subject)}</span>
                      <span className={cn("shrink-0 tabular-nums", TONE_TEXT[healthTone(lowest.healthFactor ?? null, lowest.alertBelow ?? 2)])}>{hf(lowest.healthFactor as number)}</span>
                    </Fact>
                  ) : null}
                  {rewards ? (
                    <Fact label={t("Rewards ready")}>
                      <span className="truncate">AVA</span>
                    </Fact>
                  ) : null}
                </dl>
              </Card>
            ) : null}
            {needs.length > 0 ? (
              <Card icon={AlertTriangle} title={t("Needs you")}>
                <ul className="mb-0">
                  {needs.map((item) => (
                    <ItemRow key={item.id} item={item} t={t} formatters={formatters} onNavigate={onClose} onSetAlert={setPositionAlert} expanded={openAlert === item.id} onToggle={() => toggle(item.id)} />
                  ))}
                </ul>
              </Card>
            ) : null}
            {watch.length > 0 ? (
              <Card icon={Eye} title={t("Watching")}>
                <ul className="mb-0">
                  {watch.map((item) => (
                    <ItemRow key={item.id} watching item={item} t={t} formatters={formatters} onNavigate={onClose} onSetAlert={setPositionAlert} expanded={openAlert === item.id} onToggle={() => toggle(item.id)} />
                  ))}
                </ul>
              </Card>
            ) : null}
          </div>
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

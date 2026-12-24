"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { AlertTriangle, Sparkles, type IconComponent } from "@/app/components/icons"
import { NotificationIcon } from "@/app/components/notification-icon"
import { PANEL_END_LINK_CLASS, PANEL_SEPARATOR_CLASS, PANEL_SURFACE_CLASS } from "@/app/components/card-surface-tokens"
import { useOptionalDisplayPreferences, useOptionalLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useAppSettings, type HealthFactorAlert } from "@/app/lib/settings/app-settings"
import {
  alertLevelOf,
  fill,
  healthBarPosition,
  hf,
  iconRowOf,
  itemCopy,
  pairLabel,
  POSITION_ALERT_PRESETS,
  summaryLine,
  type DigestItem,
} from "./notification-digest"
import { usePublishedPortfolioBrief, withPortfolioBrief } from "@/app/portfolio-2/portfolio-brief"
import { usePushNotifications } from "./push-notifications"
import { useNotificationDigest } from "./use-notification-digest"
import { useAccountPanelSlotRef } from "./account-panel-slots"
import { Skeleton, SkeletonText } from "@/components/ui/skeleton"

/** Where the page tree draws the health card; empty (no height) until it does. */
function HealthSlot() {
  const ref = useAccountPanelSlotRef("health")
  return <div ref={ref} data-testid="notifications-health" className="empty:hidden" />
}

export type { NotificationRow } from "./notification-feed"
export { relativeTime } from "./notification-feed"

type T = (key: string) => string

/** Formats money in the visitor's currency (hidden as •••• when they hide amounts) and a time as "in 2 days". */
export function useDigestFormatters() {
  const { exact } = useCurrency()
  const hide = !(useOptionalDisplayPreferences()?.showDollarAmounts ?? true)
  const language = useOptionalLocaleDisplayPreferences()?.language ?? "EN"
  // The wallet's own Settings level, for a position the digest names no level for (XM6: never a fixed 2.00).
  const alertBelow = useAppSettings().alerts.healthFactorBelow
  return useMemo(() => {
    const relative = new Intl.RelativeTimeFormat(LANGUAGE_HTML_LANG[language] ?? "en", { numeric: "auto" })
    const narrow = new Intl.RelativeTimeFormat(LANGUAGE_HTML_LANG[language] ?? "en", { numeric: "auto", style: "narrow" })
    return {
      alertBelow,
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
  }, [alertBelow, exact, hide, language])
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

/** The health bar (as on main): 1.00 (liquidation) at the left edge, the position's alert level marked, its health filled. */
export function HealthBar({ value, alertBelow, t }: { value: number | null; alertBelow: number; t: T }) {
  const at = value === null ? 1 : healthBarPosition(value)
  return (
    // Left to right in Arabic too, bar and labels alike; each label keeps its own direction.
    <div dir="ltr" className="mt-2">
      <div className="relative h-1.5 rounded-full bg-surface-inset" role="img" aria-label={fill(t("Health {hf}"), { hf: value === null ? `${hf(2)}+` : hf(value) })}>
        <div className={cn("absolute inset-y-0 left-0 rounded-full", TONE_BAR[healthTone(value, alertBelow)])} style={{ width: `${Math.max(4, at * 100)}%` }} />
        <span aria-hidden className="absolute -top-0.5 h-2.5 w-0.5 rounded-full bg-foreground/60" style={{ left: `${healthBarPosition(alertBelow) * 100}%` }} />
      </div>
      <div className="mt-1 flex justify-between gap-2 text-[11px] text-muted-foreground">
        <span dir="auto" className="truncate">{fill(t("Liquidation {hf}"), { hf: hf(1) })}</span>
        <span dir="auto" className="shrink-0">
          {t("Your alert")} {hf(alertBelow)}
        </span>
      </div>
    </div>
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

/** A position's alert levels, opened from its health (one position at a time). */
function AlertLevels({ item, level, t, onSetAlert }: { item: DigestItem; level: number; t: T; onSetAlert: (key: string, below: HealthFactorAlert) => void }) {
  return (
    <div id={`alert-level-${item.id}`} className="mb-1 mt-2 flex items-center justify-between gap-2">
      <span className="truncate text-[11px] text-muted-foreground">{t("Alert me below")}</span>
      <div role="radiogroup" aria-label={t("Alert me below")} className="flex gap-1">
        {POSITION_ALERT_PRESETS.map((preset) => {
          const on = level === preset.below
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
  )
}

type RowProps = {
  /** Whether this position's alert-level row is open (one at a time, set by the panel). */
  expanded?: boolean
  onToggle?: () => void
  item: DigestItem
  t: T
  formatters: ReturnType<typeof useDigestFormatters>
  onNavigate: () => void
  onSetAlert?: (key: string, below: HealthFactorAlert) => void
}

const isPositionOf = (item: DigestItem) => typeof item.healthFactor !== "undefined" && item.positionKey !== undefined

/**
 * A Needs you row, one line: a status dot, the name (a position adds its health and opens its alert level), the action
 * as a text link. The item's sentence is the row's tooltip.
 */
function NeedRow({ item, t, formatters, onNavigate, onSetAlert, expanded = false, onToggle }: RowProps) {
  const copy = itemCopy(item, t, formatters)
  const isPosition = isPositionOf(item)
  const health = typeof item.healthFactor === "number" ? hf(item.healthFactor) : null
  const level = alertLevelOf(item, formatters.alertBelow)
  const tone = healthTone(item.healthFactor ?? null, level)
  const label = isPosition
    ? pairLabel(item.subject)
    : item.kind === "cooldown-ready" && item.amountUsd !== undefined
      ? `${item.subject} · ${formatters.money(item.amountUsd)}`
      : copy.title
  return (
    <li className="py-0.5">
      <div className="flex h-8 items-center gap-2 text-[13px]" title={copy.body}>
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_BAR[copy.tone])} />
        {isPosition ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={`alert-level-${item.id}`}
            onClick={onToggle}
            title={t("Alert me below")}
            className="flex min-w-0 flex-1 items-center gap-1 rounded-md text-start text-foreground focus-visible:outline-2 focus-visible:outline-brand"
          >
            <span className="truncate">{label}</span>
            {health ? <span className={cn("shrink-0 tabular-nums", TONE_TEXT[tone])}>· {health}</span> : null}
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate text-foreground">{label}</span>
        )}
        <Link href={item.href} onClick={onNavigate} className="shrink-0 whitespace-nowrap text-[13px] font-medium text-brand hover:underline">
          {copy.button}
        </Link>
      </div>
      {isPosition && expanded && onSetAlert && item.positionKey ? <AlertLevels item={item} level={level} t={t} onSetAlert={onSetAlert} /> : null}
    </li>
  )
}

/**
 * A Things to watch row, as on main: the subject's token icons, its name and one line under it, an outlined button
 * (only Needs you carries the brand colour), and for a position its health bar, which opens its alert level.
 */
function WatchRow({ item, t, formatters, onNavigate, onSetAlert, expanded = false, onToggle }: RowProps) {
  const copy = itemCopy(item, t, formatters)
  const isPosition = isPositionOf(item)
  const level = alertLevelOf(item, formatters.alertBelow)
  return (
    <li className="px-1 py-3">
      <div className="flex gap-3">
        <NotificationIcon row={iconRowOf(item)} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          {/* Two lines at most: the name beside its button, then one line under it across the row's width. */}
          <div className="flex items-center justify-between gap-3">
            <p className="mb-0 min-w-0 truncate text-[13px] font-medium text-foreground">{isPosition ? pairLabel(copy.title) : copy.title}</p>
            <Link
              href={item.href}
              onClick={onNavigate}
              className="inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border border-border px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-hover"
            >
              {copy.button}
            </Link>
          </div>
          <p className="mb-0 truncate text-[12px] leading-snug text-muted-foreground" title={copy.body}>
            {copy.body}
          </p>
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
                <HealthBar value={item.healthFactor ?? null} alertBelow={level} t={t} />
              </button>
              {expanded && onSetAlert && item.positionKey ? <AlertLevels item={item} level={level} t={t} onSetAlert={onSetAlert} /> : null}
            </>
          ) : null}
        </div>
      </div>
    </li>
  )
}

/**
 * Things to watch: every position not under its alert (those are in Needs you), lowest health first, then the
 * offers (a loop the wallet already holds the collateral for, idle funds, rate moves) in the digest's order.
 */
function thingsToWatch(watch: readonly DigestItem[]): DigestItem[] {
  const health = (item: DigestItem) => (typeof item.healthFactor === "number" ? item.healthFactor : Number.POSITIVE_INFINITY)
  const positions = watch.filter((item) => item.kind === "position").sort((a, b) => health(a) - health(b))
  return [...positions, ...watch.filter((item) => item.kind !== "position")]
}

/**
 * The notifications drawer's content, top to bottom (the mock Josue approved, 22 Dec): the title, the Summary card (one
 * sentence from the wallet's numbers), the Needs you card (one line and one action each, most urgent first) and Things
 * to watch (every other position with its health bar and the visitor's own alert level, then the offers). Transaction
 * receipts stay in Activity. The desktop drawer and the mobile menu's sheet render it; the digest is read before it
 * opens (use-notification-digest.ts), so it opens on its numbers.
 */
/** The panel's numbers and row state, shared by the desktop drawer and the phone "⋯" sheet's sections. */
function useNotificationsState(onClose: () => void) {
  const { t } = useTranslation()
  const { wallet, digest: readDigest, quota, setPositionAlert } = useNotificationDigest()
  // The brief's earnings and best performer as the Portfolio shows them, where its sessions publish them (the
  // Sandbox): its engine's digest priced loops from another catalog (9.39% beside the Loop tab's 25.59%).
  const portfolioBrief = usePublishedPortfolioBrief()
  const digest = useMemo(() => {
    if (!readDigest || portfolioBrief === null) return readDigest
    return portfolioBrief === "pending" ? undefined : withPortfolioBrief(readDigest, portfolioBrief)
  }, [portfolioBrief, readDigest])
  const push = usePushNotifications(wallet)
  const formatters = useDigestFormatters()

  // The engine's digest while only the Portfolio's brief is still on its way: its Needs you and Things to watch are
  // already the final ones (the brief changes the Summary's earnings alone), so the "⋯" sheet lays them out at once.
  const briefPending = digest === undefined && readDigest ? readDigest : null
  const [openAlert, setOpenAlert] = useState<string | null>(null)
  const toggle = (id: string) => setOpenAlert((current) => (current === id ? null : id))
  const needs = (digest ?? briefPending)?.needs ?? []
  const watch = thingsToWatch((digest ?? briefPending)?.watch ?? [])
  // When the numbers last arrived, for the Summary's "now" or "2m ago", and a clock that moves it on.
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
  const summary = digest ? summaryLine(digest, t, formatters) : ""
  const rowProps = { t, formatters, onNavigate: onClose, onSetAlert: setPositionAlert }
  return { t, wallet, digest, briefPending, quota, push, formatters, openAlert, toggle, needs, watch, stamp, now, summary, rowProps }
}

type NotificationsState = ReturnType<typeof useNotificationsState>

/** The Summary card (one sentence from the wallet's numbers, and the Ask AI questions left today). */
function SummaryCard({ state }: { state: NotificationsState }) {
  const { t, stamp, now, formatters, summary, quota } = state
  return (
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
  )
}

/** The Needs you card: one line and one action each, most urgent first; nothing when nothing needs the visitor. */
function NeedsCard({ state }: { state: NotificationsState }) {
  const { t, needs, rowProps, openAlert, toggle } = state
  if (needs.length === 0) return null
  return (
    <Card icon={AlertTriangle} title={t("Needs you")} testId="notifications-needs">
      <ul className="mb-0">
        {needs.map((item) => (
          <NeedRow key={item.id} item={item} {...rowProps} expanded={openAlert === item.id} onToggle={() => toggle(item.id)} />
        ))}
      </ul>
    </Card>
  )
}

/** Things to watch, `limit` rows at most (the drawer shows them all). */
function WatchList({ state, limit }: { state: NotificationsState; limit?: number }) {
  const { t, watch, rowProps, openAlert, toggle } = state
  const rows = limit === undefined ? watch : watch.slice(0, limit)
  if (rows.length === 0) return null
  return (
    <section data-testid="notifications-watch">
      <h3 className="mb-0 px-1 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Things to watch")}</h3>
      <ul className="mb-0 divide-y divide-border">
        {rows.map((item) => (
          <WatchRow key={item.id} item={item} {...rowProps} expanded={openAlert === item.id} onToggle={() => toggle(item.id)} />
        ))}
      </ul>
    </section>
  )
}

/** The line between the "⋯" sheet's groups. */
const SHEET_SEPARATOR = <div aria-hidden className={PANEL_SEPARATOR_CLASS} />

/**
 * The phone "⋯" sheet's notifications (Josue, 23 Dec), around the sheet's own setting rows (`middle`): with a wallet
 * (the Sandbox always has one), the Summary and Needs you, a line, the setting rows, a line, then the health card and
 * two Things to watch with a link to the Portfolio. Without a wallet, the setting rows alone.
 */
export function NotificationsSheetSections({ onClose, middle }: { onClose: () => void; middle: React.ReactNode }) {
  const state = useNotificationsState(onClose)
  const { t, wallet, digest, briefPending, formatters } = state
  if (!wallet) return <>{middle}</>
  if (digest === null) {
    return (
      <>
        <p role="status" data-testid="notifications-failed" className="mb-0 px-3 py-3 text-[13px] text-muted-foreground">
          {t("Notifications did not load. Try again in a moment.")}
        </p>
        {SHEET_SEPARATOR}
        {middle}
      </>
    )
  }
  // Still on its way (the Sandbox's Portfolio figures load after the page): the same layout, with placeholders of the
  // same size for what is not known yet, so the sheet opens at its full height and nothing grows mid-slide (Josue,
  // 23 Dec). With only the brief missing, Needs you and Things to watch are already the final rows.
  const loading = digest === undefined
  const rowsKnown = !loading || briefPending !== null
  return (
    <>
      <div className="flex flex-col gap-2 px-1" data-sheet-notifications="" aria-busy={loading || undefined}>
        {!loading ? (
          <SummaryCard state={state} />
        ) : briefPending ? (
          <SummaryPlaceholder t={t} sentence={summaryLine(briefPending, t, formatters)} />
        ) : (
          <SummaryPlaceholder t={t} />
        )}
        {rowsKnown ? <NeedsCard state={state} /> : null}
      </div>
      {SHEET_SEPARATOR}
      {middle}
      {SHEET_SEPARATOR}
      <div className="flex flex-col gap-2 px-1" data-sheet-watch="" aria-busy={loading || undefined}>
        <HealthSlot />
        {rowsKnown ? <WatchList state={state} limit={2} /> : <WatchPlaceholder t={t} />}
        <Link href="/portfolio" onClick={onClose} className={cn(PANEL_END_LINK_CLASS, "mt-1")}>
          {t("View portfolio")}
        </Link>
      </div>
    </>
  )
}

/**
 * The Summary card while its sentence is on its way: the card and its title, then bars where the sentence goes. With
 * the engine's own sentence known (only the Portfolio's earnings missing), the bars are its line boxes, so the final
 * sentence lands on as many lines; otherwise two lines' room.
 */
function SummaryPlaceholder({ t, sentence }: { t: T; sentence?: string }) {
  return (
    <Card icon={Sparkles} title={t("Summary")} testId="notifications-brief-placeholder">
      {sentence ? (
        <p className="mb-0 text-[13px] leading-snug">
          <SkeletonText>{sentence}</SkeletonText>
        </p>
      ) : (
        <div className="flex h-11 flex-col justify-center gap-1.5">
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      )}
    </Card>
  )
}

/**
 * Things to watch while on its way: the heading and two position rows' room. A row's body is 82px, as a position
 * row's: the 32px name line, a 16px line under it, and the health bar with its labels.
 */
function WatchPlaceholder({ t }: { t: T }) {
  return (
    <section data-testid="notifications-watch-placeholder">
      <h3 className="mb-0 px-1 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("Things to watch")}</h3>
      <ul className="mb-0 divide-y divide-border">
        {[0, 1].map((row) => (
          <li key={row} className="px-1 py-3">
            <div className="flex gap-3">
              <Skeleton className="mt-0.5 size-7 shrink-0 rounded-full" />
              <div className="h-[82px] min-w-0 flex-1">
                <div className="flex h-8 items-center justify-between gap-3">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-8 w-16 rounded-full" />
                </div>
                <Skeleton className="mt-1 h-3 w-40" />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * Keeps the "⋯" sheet's numbers read while the sheet is closed (it mounts when the page is idle): the digest is one
 * shared read with the bell and the banner, so the first open finds it and shows the full layout at once.
 */
export function useWarmNotificationsSheet(): void {
  useNotificationDigest()
}

export function NotificationsPanel({
  onClose,
  showHeader = true,
}: {
  onClose: () => void
  /** The mobile sheet has its own title and back button. */
  showHeader?: boolean
}) {
  const state = useNotificationsState(onClose)
  const { t, wallet, digest, push } = state

  return (
    <div className="flex h-full flex-col">
      {/* The title only: no gear or close icon (Josue, 22 Dec). The drawer closes on Escape, a click outside and the
          bell; the phone's sheet has its own title and back button. */}
      <div className={cn("px-4 pb-2 pt-5", !showHeader && "hidden")}>
        <h2 data-testid="notifications-title" className="mb-0 truncate text-[16px] font-medium leading-tight text-foreground">
          {t("Notifications")}
        </h2>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!wallet ? (
          <p className="mb-0 px-4 py-10 text-center text-[13px] text-muted-foreground">{t("Connect a wallet to see what needs you.")}</p>
        ) : digest === undefined ? (
          // Read before the drawer opens; in the moment it is still on its way the drawer stays blank, never "Loading…".
          <div aria-busy="true" className="h-full" />
        ) : digest === null ? (
          // The read failed (S7-69): never "Nothing needs you right now" for a wallet that may be near liquidation.
          <p role="status" data-testid="notifications-failed" className="mb-0 px-4 py-10 text-center text-[13px] text-muted-foreground">
            {t("Notifications did not load. Try again in a moment.")}
          </p>
        ) : (
          <div className={cn("flex flex-col gap-2 px-3 pb-3", showHeader ? "pt-1" : "pt-2")}>
            <SummaryCard state={state} />
            <NeedsCard state={state} />
            {/* The wallet's health card, under Needs you (moved from Ask AI, Josue 23 Dec). It reads the page's Portfolio
                figures, which sit below the header, so the page tree draws it into this slot (account-panel-slots.ts). */}
            <HealthSlot />
            <WatchList state={state} />
          </div>
        )}
      </div>

      {push.supported ? (
        <div className="border-t border-border p-3">
          <button
            type="button"
            disabled={!wallet || push.state === "working" || push.state === "enabled"}
            onClick={() => void push.enable()}
            className="h-9 w-full rounded-md border border-border text-[13px] text-foreground hover:bg-hover disabled:opacity-60"
          >
            {push.state === "enabled"
              ? t("Push notifications on")
              : push.state === "denied"
                ? t("Push notifications blocked")
                : t("Enable Push Notifications")}
          </button>
        </div>
      ) : null}
    </div>
  )
}

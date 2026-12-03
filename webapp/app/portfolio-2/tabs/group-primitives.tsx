"use client"

import { useId, useState, type ReactNode } from "react"
import { ChevronDown } from "@/app/components/icons"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke } from "@/app/lib/markets/filters"
import { cn } from "@/lib/utils"

/** The chip's soft fill per health band, in the band's own color, as the app's other tinted status pills use. */
const BAND_FILL: Readonly<Record<string, string>> = {
  safe: "bg-emerald-500/10",
  moderate: "bg-amber-500/10",
  watch: "bg-orange-500/10",
  danger: "bg-rose-500/10",
}

/**
 * "Health 1.74 · Watch" (one account) or "Lowest health 2.11 · Moderate" (several), tinted by its band. A group whose
 * accounts owe nothing has no health factor: it reads "No debt", in the safe band's tint, so every group keeps a pill.
 */
export function HealthChip({
  value,
  lowest = false,
  bandOnly = false,
}: {
  value: number | null
  lowest?: boolean
  /** Only the band ("Moderate"), where the card beside it already shows the figure. */
  bandOnly?: boolean
}) {
  const { t } = useTranslation()
  const band = healthFactorBand(value ?? Number.POSITIVE_INFINITY)
  return (
    <StatusPill
      className={cn(band.status.textClass, BAND_FILL[band.id] ?? "bg-muted")}
      dotClassName={band.status.dotClass}
      testId="health-chip"
    >
      {value == null
        ? t("No debt")
        : bandOnly
          ? t(band.label)
          : `${lowest ? t("Lowest health") : t("Health")} ${formatHealthFactor(value)} · ${t(band.label)}`}
    </StatusPill>
  )
}

/** The page's tinted status pill (a group's health, an account card's status): a dot, then its words. */
export function StatusPill({
  className,
  dotClassName,
  testId,
  children,
}: {
  className: string
  dotClassName: string
  testId?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12.5px]",
        className,
      )}
      data-testid={testId}
    >
      <span className={cn("size-1.5 rounded-full", dotClassName)} />
      {children}
    </span>
  )
}

/** A Spoke group: its header, then either its accounts or, collapsed, one summary line. */
export function SpokeGroupCard({
  header,
  collapsedSummary,
  defaultOpen = true,
  children,
}: {
  header: ReactNode
  collapsedSummary: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(defaultOpen)
  const bodyId = useId()
  return (
    <section className="overflow-hidden rounded-radius-lg border border-border bg-background">
      <div className="flex items-center gap-3 bg-card px-4 py-[13px] md:px-[18px]">
        <div className="min-w-0 flex-1">{header}</div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={open ? t("Collapse") : t("Expand")}
          onClick={() => setOpen((value) => !value)}
          className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ChevronDown className={cn("size-4 transition-transform", open ? "rotate-0" : "-rotate-90")} />
        </button>
      </div>
      <div id={bodyId} className="divide-y divide-border border-t border-border dark:divide-white/6">
        {open ? children : collapsedSummary}
      </div>
    </section>
  )
}

const VENUE_ICON_PX = 22

/**
 * The logo of the DEX a group's positions come from (Uniswap, Aerodrome...), read from its venue label. A venue no
 * DEX matches gets its first letter in a plain circle, so every header keeps the same shape.
 */
export function VenueIcon({ venue }: { venue: string }) {
  const market = borrowMarketForSpoke(venue)
  const src = market ? BORROW_MARKET_OPTIONS.find((option) => option.id === market)?.iconSrc : undefined
  if (!src) {
    return (
      <span
        aria-hidden
        data-testid="portfolio2-venue-icon"
        className="grid size-[22px] shrink-0 place-items-center rounded-full bg-muted text-[10px] text-muted-foreground"
      >
        {venue.trim()[0]?.toUpperCase() ?? "?"}
      </span>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a tiny local logo in a fixed box, as the market filters draw it
    <img
      src={sizedLocalIconSrc(src, VENUE_ICON_PX)}
      alt=""
      aria-hidden
      data-testid="portfolio2-venue-icon"
      width={VENUE_ICON_PX}
      height={VENUE_ICON_PX}
      className="size-[22px] shrink-0 rounded-full object-contain"
    />
  )
}

/**
 * The header's text: the venue's logo and name, then its Hub and the number of accounts. `dex` names the DEX when
 * the venue is a Spoke's own name, so the logo still matches.
 */
export function GroupTitle({ venue, details, dex }: { venue: string; details: string[]; dex?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <VenueIcon venue={dex || venue} />
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-[14px]">
        <span className="font-medium text-foreground">{venue}</span>
        {details.filter(Boolean).map((detail) => (
          <span key={detail} className="text-muted-foreground">
            · {detail}
          </span>
        ))}
      </div>
    </div>
  )
}

/**
 * A row (collateral or debt) that opens a band under it holding the account's card (Credit Health, Borrowing Power).
 * The icon sits in a fixed 44px column, so on wider screens the band starts where the row's text does, and the
 * chevron takes the width of a list row's action, so figures line up with the lists under them. The card keeps the
 * page's own card frame (`account-cards.tsx`).
 */
export function ExpandableRow({
  icon,
  summary,
  detail,
  label,
  defaultOpen = false,
}: {
  icon: ReactNode
  summary: ReactNode
  detail: ReactNode
  label: string
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const detailId = useId()
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailId}
        aria-label={label}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-muted/40 md:px-[18px]"
      >
        <span className="flex w-11 shrink-0 items-center">{icon}</span>
        <div className="min-w-0 flex-1">{summary}</div>
        <span className="flex shrink-0 justify-end md:w-[64px]">
          <ChevronDown
            aria-hidden
            className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180 text-foreground")}
          />
        </span>
      </button>
      {open ? (
        <div
          id={detailId}
          className="border-t border-border bg-card px-4 pb-[18px] pt-4 md:pl-[76px] md:pr-[18px]"
        >
          {detail}
        </div>
      ) : null}
    </div>
  )
}

/** The figure on the right of a row, over its caption. */
export function RowFigure({ value, caption }: { value: ReactNode; caption?: ReactNode }) {
  return (
    <div className="shrink-0 text-right">
      <div className="font-data text-[15px] text-foreground">{value}</div>
      {caption != null ? <div className="mt-0.5 text-[13px] text-muted-foreground">{caption}</div> : null}
    </div>
  )
}

/** The line that closes a group or account: a note on the left, its actions on the right. */
export function GroupFooter({ note, actions }: { note?: ReactNode; actions: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-4 px-4 py-3 md:px-[18px]">
      <div className="min-w-0 flex-1 text-[13px] text-muted-foreground">{note}</div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </div>
  )
}

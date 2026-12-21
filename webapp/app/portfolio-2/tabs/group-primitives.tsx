"use client"

import { useId, useState, type ReactNode } from "react"
import { ChevronDown } from "@/app/components/icons"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke } from "@/app/lib/markets/filters"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/** The chip's soft fill per health band, in the band's own color, as the app's other tinted status pills use. */
export const BAND_FILL: Readonly<Record<string, string>> = {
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

/**
 * A Spoke group: its title row, then either its accounts' table or, collapsed, one summary line. It has no card or
 * border around it: like Earn's "My deposits", the title sits over the table's header strip and rows.
 */
export function SpokeGroupSection({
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
    <section>
      <div className="mb-3 flex items-center gap-3">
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
      <div id={bodyId}>{open ? children : collapsedSummary}</div>
    </section>
  )
}

const VENUE_ICON_PX = { md: 22, sm: 16 } as const

/**
 * The logo of the DEX a group's positions come from (Uniswap, Aerodrome...), read from its venue label. A venue no
 * DEX matches gets its first letter in a plain circle, so every header keeps the same shape. `sm` is the 16px logo an
 * LP row's second line starts with.
 */
export function VenueIcon({ venue, size = "md" }: { venue: string; size?: keyof typeof VENUE_ICON_PX }) {
  const market = borrowMarketForSpoke(venue)
  const src = market ? BORROW_MARKET_OPTIONS.find((option) => option.id === market)?.iconSrc : undefined
  const px = VENUE_ICON_PX[size]
  const box = size === "sm" ? "size-4" : "size-[22px]"
  if (!src) {
    return (
      <span
        aria-hidden
        data-testid="portfolio2-venue-icon"
        className={cn(
          "grid shrink-0 place-items-center rounded-full bg-muted text-muted-foreground",
          box,
          size === "sm" ? "text-[9px]" : "text-[10px]",
        )}
      >
        {venue.trim()[0]?.toUpperCase() ?? "?"}
      </span>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a tiny local logo in a fixed box, as the market filters draw it
    <img
      src={sizedLocalIconSrc(src, px)}
      alt=""
      aria-hidden
      data-testid="portfolio2-venue-icon"
      width={px}
      height={px}
      className={cn("shrink-0 rounded-full object-contain", box)}
    />
  )
}

/**
 * The group's title: the venue's logo and name, in the section title's type (Earn's "My deposits"), then any details.
 * The Borrow groups show the name alone (no Hub or count: the rows under it say what is there). `dex` names the DEX when
 * the venue is a Spoke's own name, so the logo still matches.
 */
export function GroupTitle({ venue, details = [], dex }: { venue: string; details?: string[]; dex?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <VenueIcon venue={dex || venue} />
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-[14px]">
        <span className={SECTION_TITLE_CLASS}>{venue}</span>
        {details.filter(Boolean).map((detail) => (
          <span key={detail} className="text-muted-foreground">
            · {detail}
          </span>
        ))}
      </div>
    </div>
  )
}

/** A folded group's one line under its title: a note on the left, its actions on the right. */
export function GroupFooter({ note, actions }: { note?: ReactNode; actions: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-4 py-1">
      <div className="min-w-0 flex-1 text-[13px] text-muted-foreground">{note}</div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </div>
  )
}

"use client"

import Link from "next/link"
import { useSyncExternalStore, type ReactNode } from "react"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { withFigureCents } from "./figure-cents"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { STAT_LABEL_CLASS, TABLE_CAPTION_CLASS, TABLE_CELL_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { usageLevel, type LpAccountFigures } from "../lp-account-model"
import { BAND_FILL, StatusPill, VenueIcon } from "./group-primitives"
import { shortPct, usageClasses } from "./lp-table"

const PHONE_QUERY = "(max-width: 767.98px)"

function subscribePhone(listener: () => void) {
  if (typeof window.matchMedia !== "function") return () => {}
  const query = window.matchMedia(PHONE_QUERY)
  query.addEventListener("change", listener)
  return () => query.removeEventListener("change", listener)
}

export function useIsPhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches,
    () => false,
  )
}

export function PhoneList({ assetLabel, figureLabel, children }: { assetLabel: string; figureLabel: string; children: ReactNode }) {
  return (
    <div data-testid="portfolio2-phone-list">
      <div className="flex h-[34px] items-center justify-between gap-3 rounded-lg bg-table-header px-3 text-[13px] text-muted-foreground">
        <span>{assetLabel}</span>
        <span>{figureLabel}</span>
      </div>
      <ul className="divide-y divide-border">{children}</ul>
    </div>
  )
}

/** The venue's logo and what the pool is, under a pair's name. It wraps, never cut. */
function VenueLine({ venue, detail }: { venue: string; detail: ReactNode }) {
  return (
    <span className={cn("flex items-start gap-1.5", TABLE_CAPTION_CLASS)}>
      <span className="mt-0.5 flex shrink-0">
        <VenueIcon venue={venue} size="sm" />
      </span>
      {detail ? <span className="min-w-0">{detail}</span> : null}
    </span>
  )
}

export function PhoneListRow({
  icon,
  title,
  venue,
  detail,
  figure,
  figureToneClassName,
  figureCents = false,
  caption,
  href,
  linkLabel,
  testId,
}: {
  icon: ReactNode
  title: ReactNode
  venue: string
  detail: ReactNode
  figure: string
  figureToneClassName?: string
  /** The figure is a currency amount: its cents in grey. */
  figureCents?: boolean
  caption?: ReactNode
  href: string
  linkLabel: string
  testId: string
}) {
  return (
    <li data-testid={testId}>
      <ActionSheetLink
        href={href}
        aria-label={linkLabel}
        className="flex min-h-[66px] items-center gap-3 rounded-radius-sm px-3 py-2.5 transition-colors active:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex shrink-0 items-center">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className={cn("block break-words", TABLE_CELL_CLASS)}>{title}</span>
          <VenueLine venue={venue} detail={detail} />
        </span>
        <span className="max-w-[45%] shrink-0 text-end">
          <span className={cn("block whitespace-nowrap font-data tabular-nums", TABLE_CELL_CLASS)}>
            {figureToneClassName ? (
              <span className={figureToneClassName}>{figure}</span>
            ) : figureCents ? (
              withFigureCents(figure)
            ) : (
              figure
            )}
          </span>
          {/* One line under the figure, cut rather than wrapped. */}
          {caption ? <span className={cn("block truncate", TABLE_CAPTION_CLASS)}>{caption}</span> : null}
        </span>
      </ActionSheetLink>
    </li>
  )
}

/** `cents`: a currency figure, its cents in grey. */
export type PhoneFigure = { label: string; value: ReactNode; toneClassName?: string; caption?: ReactNode; cents?: boolean }

export function PhonePositionCard({
  icon,
  title,
  venue,
  detail,
  healthFactor,
  figures,
  usage,
  liquidationThresholdPct,
  href,
}: {
  icon: ReactNode
  title: ReactNode
  venue: string
  detail: ReactNode
  healthFactor: number | null
  figures: readonly PhoneFigure[]
  usage: LpAccountFigures
  liquidationThresholdPct: number | null
  href: string
}) {
  const { t } = useTranslation()
  const band = healthFactorBand(healthFactor ?? Number.POSITIVE_INFINITY)
  return (
    <li
      // Each position in its own card, as the app's other cards, so it never hangs loose under its group's title.
      className="relative rounded-radius-xl border border-border bg-background p-4 transition-opacity active:opacity-70"
      data-testid="portfolio2-phone-position"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex shrink-0 items-center">{icon}</span>
          <span className="min-w-0">
            <Link
              href={href}
              className={cn(
                "block break-words after:absolute after:inset-0 after:rounded-radius-sm after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring",
                TABLE_CELL_CLASS,
              )}
            >
              {title}
            </Link>
            <VenueLine venue={venue} detail={detail} />
          </span>
        </div>
        <StatusPill
          className={cn(band.status.textClass, BAND_FILL[band.id] ?? "bg-muted")}
          dotClassName={band.status.dotClass}
          testId="portfolio2-phone-health"
        >
          {healthFactor == null ? t("No debt") : `${formatHealthFactor(healthFactor)} · ${t(band.label)}`}
        </StatusPill>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-x-3">
        {figures.map((figure) => (
          <div key={figure.label} className="min-w-0">
            <dt className={STAT_LABEL_CLASS}>{figure.label}</dt>
            <dd className="mt-1 min-w-0 font-data text-[16px] text-foreground">
              {typeof figure.value === "string" ? (
                <FitFigure
                  value={figure.value}
                  className={figure.toneClassName}
                  render={figure.cents ? withFigureCents : undefined}
                />
              ) : (
                <span className={cn("block min-w-0", figure.toneClassName)}>{figure.value}</span>
              )}
            </dd>
            {figure.caption != null ? (
              <dd className={cn("mt-0.5 min-w-0 truncate", TABLE_CAPTION_CLASS)}>{figure.caption}</dd>
            ) : null}
          </div>
        ))}
      </dl>
      <PhoneHealthBar usage={usage} liquidationThresholdPct={liquidationThresholdPct} />
    </li>
  )
}

/** The card's one bar: the debt on a scale that ends at liquidation, a tick at the borrow limit. */
function PhoneHealthBar({ usage, liquidationThresholdPct }: { usage: LpAccountFigures; liquidationThresholdPct: number | null }) {
  const { t } = useTranslation()
  if (usage.barFillPct == null) return null
  const tone = usageClasses(usageLevel(usage.usedPct))
  return (
    <div className="mt-3" data-testid="portfolio2-health-bar">
      <div className="relative">
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div className={cn("h-full rounded-full", tone.bar)} style={{ width: `${usage.barFillPct.toFixed(2)}%` }} />
        </div>
        {usage.tickPct != null ? (
          <span
            aria-hidden
            className="absolute -top-[3px] -ml-px h-3.5 w-0.5 rounded-sm bg-foreground"
            style={{ left: `${usage.tickPct.toFixed(2)}%` }}
          />
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
        <span>{t("{percent} of limit used").replace("{percent}", shortPct(usage.usedPct))}</span>
        {liquidationThresholdPct != null ? (
          <span>{t("Liquidation at {percent}").replace("{percent}", shortPct(liquidationThresholdPct))}</span>
        ) : null}
      </div>
    </div>
  )
}

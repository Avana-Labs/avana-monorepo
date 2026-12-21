"use client"

import { lazy, Suspense, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { primaryCtaClass, secondaryCtaClass } from "@/app/components/action-page/action-cta"
import { MoreHorizontal } from "@/app/components/icons"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { STAT_LABEL_CLASS, TABLE_CAPTION_CLASS, TABLE_CELL_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { usageLevel, type LpAccountFigures } from "../lp-account-model"
import { BAND_FILL, StatusPill, VenueIcon } from "./group-primitives"
import { shortPct, usageClasses } from "./lp-table"

/*
 * The Portfolio's phone lists (S7-120, S7-122): their own designs, not the desktop table stacked. A row is the asset on
 * the left and the one figure that matters on the right; an open position is a card with its health on top, each figure
 * once, one bar and two buttons. From md the tabs draw LpTable instead.
 */

const PHONE_QUERY = "(max-width: 767.98px)"

function subscribePhone(listener: () => void) {
  if (typeof window.matchMedia !== "function") return () => {}
  const query = window.matchMedia(PHONE_QUERY)
  query.addEventListener("change", listener)
  return () => query.removeEventListener("change", listener)
}

/** Below md: the tabs draw their phone lists. The server and the first paint of a full load take the table. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches,
    () => false,
  )
}

/** A phone list: the tables' grey header strip with its two labels, over its rows. */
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

/**
 * One row of a phone list: the pair's icons and name over one line of detail, and its figure on the right over a
 * short caption. The whole row is the link.
 */
export function PhoneListRow({
  icon,
  title,
  venue,
  detail,
  figure,
  figureToneClassName,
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
        <span className="max-w-[45%] shrink-0 text-right">
          <span className={cn("block whitespace-nowrap font-data tabular-nums", TABLE_CELL_CLASS)}>
            {figureToneClassName ? <span className={figureToneClassName}>{figure}</span> : figure}
          </span>
          {caption ? <span className={cn("block", TABLE_CAPTION_CLASS)}>{caption}</span> : null}
        </span>
      </ActionSheetLink>
    </li>
  )
}

/** An action of a position's card: its English name (the icon's too) and its page, which a phone opens in the sheet. */
export type PhoneCardAction = { label: string; href: string }

const ManageSheet = lazy(() => import("@/app/components/manage-sheet").then((module) => ({ default: module.ManageSheet })))
const BUTTON_CLASS = "w-full gap-2 font-normal [&_svg]:size-5"

/** The card's two buttons: its main action in brand, and Manage, whose sheet lists the others. */
function PhoneCardActions({ main, more, title }: { main: PhoneCardAction; more: readonly PhoneCardAction[]; title: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // A picked action opens its form in the action sheet, as the main button does: the sheet belongs to its link, which
  // must outlive the Manage sheet, so the links sit here and the sheet's rows press them.
  const links = useRef(new Map<string, HTMLAnchorElement>())
  return (
    <div className="mt-4 grid grid-cols-2 gap-3" data-testid="portfolio2-phone-actions">
      <ActionSheetLink href={main.href} className={primaryCtaClass({ size: "compact", className: BUTTON_CLASS })}>
        <ActionIcon label={main.label} />
        {t(main.label)}
      </ActionSheetLink>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={title}
        onClick={() => {
          setLoaded(true)
          setOpen(true)
        }}
        className={secondaryCtaClass({ size: "compact", className: BUTTON_CLASS })}
      >
        <MoreHorizontal aria-hidden="true" />
        {t("Manage")}
      </button>
      <span className="hidden">
        {more.map((action) => (
          <ActionSheetLink
            key={action.label}
            href={action.href}
            ref={(node: HTMLAnchorElement | null) => {
              if (node) links.current.set(action.label, node)
              else links.current.delete(action.label)
            }}
          >
            {t(action.label)}
          </ActionSheetLink>
        ))}
      </span>
      {loaded ? (
        <Suspense fallback={null}>
          <ManageSheet
            open={open}
            onOpenChange={setOpen}
            title={title}
            actions={more.map((action) => ({
              key: action.label,
              label: action.label,
              onSelect: () => links.current.get(action.label)?.click(),
            }))}
          />
        </Suspense>
      ) : null}
    </div>
  )
}

/** One figure of a position's card, whole at any balance and currency. */
export type PhoneFigure = { label: string; value: string; toneClassName?: string }

/**
 * An open position on a phone: the pair with its health on top, three figures, one health bar, then its main action and
 * Manage. Each figure shows once.
 */
export function PhonePositionCard({
  icon,
  title,
  venue,
  detail,
  healthFactor,
  figures,
  usage,
  liquidationThresholdPct,
  main,
  more,
  manageLabel,
}: {
  icon: ReactNode
  title: ReactNode
  venue: string
  detail: ReactNode
  /** Null without debt. */
  healthFactor: number | null
  figures: readonly PhoneFigure[]
  usage: LpAccountFigures
  liquidationThresholdPct: number | null
  main: PhoneCardAction
  more: readonly PhoneCardAction[]
  manageLabel: string
}) {
  const { t } = useTranslation()
  const band = healthFactorBand(healthFactor ?? Number.POSITIVE_INFINITY)
  return (
    <li className="py-4 first:pt-1" data-testid="portfolio2-phone-position">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex shrink-0 items-center">{icon}</span>
          <span className="min-w-0">
            <span className={cn("block break-words", TABLE_CELL_CLASS)}>{title}</span>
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
      <dl className="mt-4 grid grid-cols-3 gap-x-3">
        {figures.map((figure) => (
          <div key={figure.label} className="min-w-0">
            <dt className={STAT_LABEL_CLASS}>{figure.label}</dt>
            <dd className="mt-1 min-w-0 font-data text-[16px] text-foreground">
              <FitFigure value={figure.value} className={figure.toneClassName} />
            </dd>
          </div>
        ))}
      </dl>
      <PhoneHealthBar usage={usage} liquidationThresholdPct={liquidationThresholdPct} />
      <PhoneCardActions main={main} more={more} title={manageLabel} />
    </li>
  )
}

/**
 * The card's one bar: the debt on a scale that ends at liquidation, a tick at the borrow limit. Under it, how much of
 * the limit the debt uses, and where liquidation starts.
 */
function PhoneHealthBar({ usage, liquidationThresholdPct }: { usage: LpAccountFigures; liquidationThresholdPct: number | null }) {
  const { t } = useTranslation()
  if (usage.barFillPct == null) return null
  const tone = usageClasses(usageLevel(usage.usedPct))
  return (
    <div className="mt-4" data-testid="portfolio2-phone-bar">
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

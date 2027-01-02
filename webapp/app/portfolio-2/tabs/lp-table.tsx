"use client"

import { fixedDigits } from "@/app/lib/format"
import { bidiFigure } from "@/app/lib/currency/locale-digits"
import { formatNumber } from "@/app/lib/currency/format"
import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { HoverActionGroup } from "@/app/components/market-table-primitives"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { ChevronDown } from "@/app/components/icons"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { shownMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { HEALTH_BANDS } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { FitLine } from "@/app/lib/ui/fit-line"
import { FitText } from "@/app/lib/ui/fit-text"
import {
  ASSET_CELL_GAP_CLASS,
  STAT_LABEL_CLASS,
  TABLE_HEADER_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { TABLE_BASE, TABLE_FIXED, TABLE_ROW_HOVER_BG } from "@/app/lib/ui/table-row-hover"
import { withFigureCents } from "./figure-cents"
import { evenGapColWidths, type EvenGapColumn } from "@/app/lib/ui/even-column-gaps"
import { cn } from "@/lib/utils"
import { usageLevel, type LpAccountFigures, type UsageLevel } from "../lp-account-model"
import { BAND_FILL, HealthChip, StatusPill, VenueIcon } from "./group-primitives"

/* The Portfolio's account tables (Borrow's accounts, Leverage's loops) in the holdings tables' style (holdings-table.tsx): the 34px header strip, 62px rows, the pair at 14px over the venue's logo and the pool's kind at 12px, one fact per column with every figure and its header on the right; one Manage button, and a chevron that opens the account's own grey card under the row. */

const LpExpandAllContext = createContext<{ open: boolean; version: number } | null>(null)

export type LpTableColumn = { id: string; label: ReactNode; px: number; wideOnly?: boolean }

const LpColumnsContext = createContext<readonly LpTableColumn[]>([])

const WIDE_ONLY_CLASS = "lg:max-xl:hidden"

/**
 * From md to lg the table slides inside its box (its row at least the full one, `LP_ROW_PX.full`), under its locked
 * pair column with a thin line after it; below md it is the stacked list and from lg it fits whole.
 */
const LP_SLIDE_BOX = "slide-fade-edge md:max-lg:relative md:max-lg:overflow-x-auto md:max-lg:overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
const LP_PIN_HEADER =
  "md:max-lg:sticky md:max-lg:start-0 md:max-lg:z-[2] md:max-lg:shadow-[inset_-1px_0_0_hsl(var(--border))] md:max-lg:rtl:shadow-[inset_1px_0_0_hsl(var(--border))]"
const LP_PIN_BODY =
  "md:max-lg:sticky md:max-lg:start-0 md:max-lg:z-[1] md:max-lg:bg-[hsl(var(--table-pin-bg,var(--background)))] md:max-lg:shadow-[inset_-1px_0_0_hsl(var(--border))] md:max-lg:rtl:shadow-[inset_1px_0_0_hsl(var(--border))]"

/** The row's button and its 16px end: one action ("Pledge"), or one "⋯ Manage" holding an account's actions (about 89px, a longer translation drawn smaller), as the phone's bar. */
export const LP_ACTION_PX = { chip: 104, manage: 120 } as const

/**
 * A full-width tab's row actions (Borrow's accounts, Leverage's loops): the main button and its ⋯ from 1024 to 1279,
 * and two buttons and the ⋯ from 1280 (`AccountRowActions`), as the market tables' button-and-⋯ column.
 */
export const LP_ROW_ACTIONS_PX = { lg: 176, xl: 272 } as const
export type LpActionWidth = number | { lg: number; xl: number }

/** The row when the tab has the page's full width (no sidebar beside it): 1120 from 1280 up, 983 at 1024. */
export const LP_FULL_ROW_PX = { full: 1120, lg: 983 } as const

/** 32px between two figures, as the holdings tables'. */
const VALUE_CELL_PADDING = "px-4 py-2 md:text-end"
const ASSET_CELL_PADDING = "py-2 ps-4 pe-3"
const ACTION_CELL_PADDING = "py-2 ps-0 pe-4"
/** A row's pair and figures: the holdings tables' 14px over 12px grey. */
const LP_TEXT_CLASS = "text-[14px] leading-5 text-foreground"
const LP_CAPTION_CLASS = "text-[12px] leading-4 text-muted-foreground"

/** The longest real pair beside its icons ("WETH / WBTC / USDC"), its padding included. */
const LP_ASSET_PX = 224
/** The row at the page's full width, and at 1024 (measured), the narrowest desktop row from 1024 to 1279. */
const LP_ROW_PX = { full: 732, lg: 700 } as const

/**
 * The `<col>` widths at the full row and from 1024 to 1279. `assetTakesSpare` keeps the figures to their content and
 * gives the Asset column the row's spare width (a long second line, "Blue-chip · GHO debt", stays whole).
 */
export function lpColumnWidths(
  columns: readonly LpTableColumn[],
  actionPx: LpActionWidth,
  assetTakesSpare = false,
  assetPx: number = LP_ASSET_PX,
  rowPx: { full: number; lg: number } = LP_ROW_PX,
): { base: string; lg: string }[] {
  const kept = columns.filter((column) => !column.wideOnly)
  const action = typeof actionPx === "number" ? { lg: actionPx, xl: actionPx } : actionPx
  const widthsAt = (shown: readonly LpTableColumn[], row: number, actionWidth: number) => {
    const sized: EvenGapColumn[] = [
      { role: "identity", width: assetPx },
      ...shown.map((column): EvenGapColumn => ({ role: assetTakesSpare ? "fixed" : "figure", width: column.px })),
      { role: "fixed", width: actionWidth },
    ]
    return evenGapColWidths(sized, row)
  }
  const base = widthsAt(columns, rowPx.full, action.xl)
  const lg = widthsAt(kept, rowPx.lg, action.lg)
  return columns.map((column, index) => ({ base: base[index + 1], lg: lg[kept.indexOf(column) + 1] }))
}

export function LpTable({
  columns,
  assetLabel,
  actionLabel,
  actionPx,
  assetTakesSpare = false,
  assetPx,
  rowPx,
  children,
}: {
  columns: readonly LpTableColumn[]
  assetLabel?: ReactNode
  actionLabel?: string
  /** One width, or the row actions' at 1024 to 1279 (and below) and from 1280 (`LP_ROW_ACTIONS_PX`). */
  actionPx: LpActionWidth
  /** The Asset column takes the row's spare width, the figures their content's (`lpColumnWidths`). */
  assetTakesSpare?: boolean
  /** The pair column's content width where its names are shorter than the three-token pools' (a loop's pair). */
  assetPx?: number
  /** The row the columns are sized for: beside the sidebar by default, or the page's full width (`LP_FULL_ROW_PX`). */
  rowPx?: { full: number; lg: number }
  children: ReactNode
}) {
  const { t } = useTranslation()
  const [expandAll, setExpandAll] = useState({ open: false, version: 0 })
  const widths = lpColumnWidths(columns, actionPx, assetTakesSpare, assetPx, rowPx)
  const action = typeof actionPx === "number" ? { lg: actionPx, xl: actionPx } : actionPx
  // From md to lg the row is at least the full one, and wide enough for the pair whole beside every figure and the
  // actions, so a longer row slides rather than cutting the pair.
  const slideMinPx = Math.max(
    LP_ROW_PX.full,
    (assetPx ?? LP_ASSET_PX) + columns.reduce((sum, column) => sum + column.px, 0) + action.lg,
  )
  return (
    <LpExpandAllContext.Provider value={expandAll}>
    <LpColumnsContext.Provider value={columns}>
    <div className={LP_SLIDE_BOX}>
    <table
      className={cn(TABLE_FIXED, TABLE_BASE, "max-md:block md:max-lg:min-w-[var(--lp-min)]")}
      style={{ "--lp-min": `${slideMinPx}px` } as CSSProperties}
      data-testid="portfolio2-lp-table"
    >
      <colgroup className="max-md:hidden">
        <col />
        {columns.map((column, index) => (
          <col
            key={column.id}
            style={{ "--lp-col": widths[index].base, "--lp-col-lg": widths[index].lg } as CSSProperties}
            className={cn("w-[var(--lp-col)] lg:max-xl:w-[var(--lp-col-lg)]", column.wideOnly && WIDE_ONLY_CLASS)}
          />
        ))}
        <col
          style={{ "--lp-action": `${action.lg}px`, "--lp-action-xl": `${action.xl}px` } as CSSProperties}
          className="w-[var(--lp-action)] xl:w-[var(--lp-action-xl)]"
        />
      </colgroup>
      <thead className="max-md:hidden">
        <tr className={TABLE_HEADER_ROW_CLASS}>
          <th className={cn(TABLE_HEADER_CELL_CLASS, "ps-4 pe-3", LP_PIN_HEADER)}>{assetLabel ?? t("Asset")}</th>
          {columns.map((column) => (
            // Every figure and its header end on the right, so the figures line up.
            <th key={column.id} className={cn(TABLE_HEADER_CELL_CLASS, "px-4 text-end", column.wideOnly && WIDE_ONLY_CLASS)}>
              <FitLine>{column.label}</FitLine>
            </th>
          ))}
          <th className={cn(TABLE_HEADER_CELL_CLASS, "ps-0 pe-4 text-end")}>
            <span className="sr-only">{actionLabel ?? t("Quick actions")}</span>
            {/* Rows end on their button and ⋯ as /lend, /borrow and /loop do; this one chevron opens or closes every
                account's card (a row's tap opens its own). The wallet's pools have no card to open, so none there. Its
                32px circle overlaps the strip's 6px insets, so the strip keeps the Tokens table's 34px. */}
            {actionPx !== LP_ACTION_PX.chip ? (
            <button
              type="button"
              aria-expanded={expandAll.open}
              aria-label={expandAll.open ? t("Hide details") : t("Show details")}
              onClick={() => setExpandAll((current) => ({ open: !current.open, version: current.version + 1 }))}
              data-testid="portfolio2-lp-chevron"
              className="-my-1.5 ms-auto grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronDown className={cn("size-5 transition-transform", expandAll.open && "rotate-180")} strokeWidth={2.2} />
            </button>
            ) : null}
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block">{children}</tbody>
    </table>
    </div>
    </LpColumnsContext.Provider>
    </LpExpandAllContext.Provider>
  )
}

export function LpAssetCell({
  icon,
  pair,
  venue,
  detail,
  detailShort,
}: {
  icon: ReactNode
  pair: ReactNode
  venue: string
  detail: ReactNode
  /** What the second line reads where a text `detail` does not fit whole; by default its first part ("Slipstream" of "Slipstream · 0.05%"), so it is never cut. */
  detailShort?: string
}) {
  const short =
    detailShort ?? (typeof detail === "string" && detail.includes(" · ") ? detail.split(" · ")[0] : undefined)
  return (
    <span className={cn("flex min-w-0 items-center", ASSET_CELL_GAP_CLASS)} data-testid="portfolio2-lp-asset">
      <span className="flex shrink-0 items-center">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", LP_TEXT_CLASS)}>{pair}</span>
        <span className={cn("flex min-w-0 items-center gap-1.5 whitespace-nowrap", LP_CAPTION_CLASS)}>
          <VenueIcon venue={venue} size="sm" />
          {detail ? (
            <span className={cn("min-w-0 truncate", short && "flex-1")} title={typeof detail === "string" ? detail : undefined}>
              {short && typeof detail === "string" ? (
                <FitText text={detail} short={short} className="truncate" />
              ) : (
                detail
              )}
            </span>
          ) : null}
        </span>
      </span>
    </span>
  )
}

export function LpFigure({
  label,
  value,
  caption,
  captionFits = false,
  toneClassName,
  cents = false,
  valueFits = false,
}: {
  label: ReactNode
  value: ReactNode
  caption?: ReactNode
  /** The caption fits itself (its figure a FitFigure beside its words), so it keeps the size of its column's other captions. */
  captionFits?: boolean
  toneClassName?: string
  /** A currency figure: its cents in grey. */
  cents?: boolean
  /** The value fits itself (a live figure drawn with FitFigure): whole, else compact, never drawn smaller as a line. */
  valueFits?: boolean
}) {
  return (
    <>
      <div className={cn(STAT_LABEL_CLASS, "mb-0.5 md:hidden")}>{label}</div>
      <div className={cn(LP_TEXT_CLASS, "whitespace-nowrap font-data tabular-nums")}>
        {typeof value === "string" ? (
          <FitFigure value={value} className={toneClassName} render={cents ? withFigureCents : undefined} />
        ) : valueFits ? (
          <span className={cn("block min-w-0", toneClassName)}>{value}</span>
        ) : (
          <FitLine className={toneClassName}>{value}</FitLine>
        )}
      </div>
      {/* Never cut and never over the next column: a caption too long for its column ("Debt $10,851,234.97") is drawn
          smaller (a plain one goes compact, "Debt $10.85M", as FitFigure does). */}
      {caption != null ? (
        <div className={cn(LP_CAPTION_CLASS, "whitespace-nowrap tabular-nums")}>
          {typeof caption === "string" ? <FitFigure value={caption} /> : captionFits ? caption : <FitLine>{caption}</FitLine>}
        </div>
      ) : null}
    </>
  )
}

const ROW_CLASS = cn(
  "h-[62px]",
  "group transition-colors",
  "max-md:flex max-md:h-auto max-md:flex-wrap max-md:items-center max-md:gap-x-6 max-md:gap-y-2 max-md:border-b max-md:border-border max-md:px-1 max-md:py-3",
)

export function LpTableRow({
  asset,
  cells,
  action,
  card,
  toggleLabel,
  href,
  linkLabel,
  testId = "portfolio2-account-row",
}: {
  asset: ReactNode
  cells: readonly ReactNode[]
  action?: ReactNode
  card?: ReactNode
  toggleLabel?: string
  href?: string
  linkLabel?: string
  testId?: string
}) {
  const [open, setOpen] = useState(false)
  const cardId = useId()
  const linkRef = useRef<HTMLAnchorElement | null>(null)
  const expandable = card != null
  const toggle = () => setOpen((value) => !value)
  const expandAll = useContext(LpExpandAllContext)
  const columns = useContext(LpColumnsContext)
  useEffect(() => {
    if (expandAll && expandAll.version > 0) setOpen(expandAll.open)
  }, [expandAll])
  return (
    <>
      <tr
        aria-expanded={expandable ? open : undefined}
        aria-controls={expandable && open ? cardId : undefined}
        aria-label={expandable ? toggleLabel : undefined}
        tabIndex={expandable ? 0 : undefined}
        onKeyDown={
          expandable
            ? (event) => {
                if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return
                event.preventDefault()
                toggle()
              }
            : undefined
        }
        className={cn(ROW_CLASS, (expandable || href) && "cursor-pointer")}
        onClick={expandable ? toggle : href ? () => linkRef.current?.click() : undefined}
        data-testid={testId}
      >
        <td
          className={cn(
            ASSET_CELL_PADDING,
            TABLE_ROW_HOVER_BG,
            LP_PIN_BODY,
            "max-md:min-w-0 max-md:p-0",
            expandable ? "max-md:w-[calc(100%-52px)]" : "max-md:w-full",
          )}
        >
          {href && !expandable ? (
            <ActionSheetLink
              ref={linkRef}
              href={href}
              aria-label={linkLabel}
              onClick={(event) => event.stopPropagation()}
              className="flex w-full min-w-0 rounded-radius-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {asset}
            </ActionSheetLink>
          ) : (
            asset
          )}
        </td>
        {cells.map((cell, index) => (
          <td
            key={index}
            className={cn(
              VALUE_CELL_PADDING,
              TABLE_ROW_HOVER_BG,
              "max-md:order-3 max-md:self-start max-md:p-0",
              columns[index]?.wideOnly && WIDE_ONLY_CLASS,
            )}
          >
            {cell}
          </td>
        ))}
        <td
          className={cn(
            ACTION_CELL_PADDING,
            TABLE_ROW_HOVER_BG,
            "text-end max-md:order-2 max-md:ms-auto max-md:p-0",
            !expandable && "max-lg:hidden",
          )}
          onClick={(event) => event.stopPropagation()}
        >
          {/* An account's button and ⋯ as the market tables draw theirs (stacked, they sit in its card); a wallet pool's
              one chip in the faded-at-rest group. */}
          {action ? (
            expandable ? (
              <div className="flex justify-end max-lg:hidden">{action}</div>
            ) : (
              <HoverActionGroup className="gap-2">{action}</HoverActionGroup>
            )
          ) : null}
        </td>
      </tr>
      {expandable && open ? (
        <tr id={cardId} className="max-md:block">
          <td colSpan={cells.length + 2} className="pb-3 pt-0.5 max-md:block max-md:pt-3">
            {/* The card grows out of the row's chevron as the menus grow out of their buttons (morph everywhere,
                the Portfolio spoke arrow too). */}
            <div className="menu-morph" data-state="open" style={{ "--menu-origin": "top right" } as CSSProperties}>
              {card}
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}

/** A usage level's tag and bar colours: the health bands' own (Safe green to At risk red). */
export function usageClasses(level: UsageLevel) {
  const band = HEALTH_BANDS.find((entry) => entry.id === level) ?? HEALTH_BANDS[0]!
  return {
    text: band.status.textClass,
    dot: band.status.dotClass,
    bar: band.status.barClass,
    fill: BAND_FILL[level] ?? "bg-muted",
  }
}

/** A percentage in a tag coloured by how much of the borrow limit it uses (the Used tag). */
export function UsageTag({ pct, level }: { pct: string; level: UsageLevel }) {
  const tone = usageClasses(level)
  return (
    <StatusPill className={cn(tone.text, tone.fill)} dotClassName={tone.dot} testId="portfolio2-used-tag">
      {pct}
    </StatusPill>
  )
}

export function LpCardCell({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className={STAT_LABEL_CLASS}>{label}</dt>
      <dd className="mt-1 flex min-h-[26px] flex-wrap items-center gap-x-1.5 gap-y-1 whitespace-nowrap font-data text-[15px] tabular-nums text-foreground">
        {typeof children === "string" ? <FitFigure value={children} /> : children}
      </dd>
    </div>
  )
}

/** The card's Health cell: the factor and its band's tag (∞ and Safe without debt). */
export function LpHealthCell({ healthFactor }: { healthFactor: number | null }) {
  const { t } = useTranslation()
  const value = healthFactor ?? Number.POSITIVE_INFINITY
  return (
    <LpCardCell label={t("Health")}>
      <span>{formatHealthFactor(value)}</span>
      <HealthChip value={value} bandOnly />
    </LpCardCell>
  )
}

/** A percentage to at most one decimal ("72%", "79.5%"), or a dash where the figure is unknown. */
export const shortPct = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? "—" : `${formatNumber(value, { maximumFractionDigits: 1 })}%`

/** The account's bar, on a scale from 0 to its liquidation threshold: its debt over its collateral filled in its usage colour, a black tick at Max LTV (its borrow limit), and the liquidation zone in Avana's purple from the tick to the end. */
export function LpUsageBar({
  figures,
  collateralFactorPct,
  liquidationThresholdPct,
}: {
  figures: LpAccountFigures
  collateralFactorPct: number | null
  liquidationThresholdPct: number | null
}) {
  const { t } = useTranslation()
  const tone = usageClasses(usageLevel(figures.usedPct))
  const fill = figures.barFillPct
  const tick = figures.tickPct
  const at = (value: number) => `${fixedDigits(value, 2)}%`
  return (
    <div className="mt-4" data-testid="portfolio2-lp-bar">
      <div className="relative">
        <div className="relative h-2 overflow-hidden rounded-full bg-background">
          {tick != null ? (
            <div
              className="absolute inset-y-0 right-0 bg-brand"
              style={{ left: at(tick) }}
              data-testid="portfolio2-lp-bar-zone"
            />
          ) : null}
          {fill != null ? (
            <div
              className={cn("absolute inset-y-0 left-0 rounded-full", tone.bar)}
              style={{ width: at(fill) }}
              data-testid="portfolio2-lp-bar-fill"
            />
          ) : null}
        </div>
        {tick != null ? (
          <span
            aria-hidden
            className="absolute -top-[5px] -ml-px h-[18px] w-0.5 rounded-sm bg-foreground"
            style={{ left: at(tick) }}
            data-testid="portfolio2-lp-bar-tick"
          />
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden className={cn("size-2 rounded-full", tone.dot)} />
          {t("Debt {percent} of collateral").replace("{percent}", shortPct(figures.debtPctOfCollateral))}
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden className="h-2.5 w-0.5 rounded-sm bg-foreground" />
          {t("Borrow limit {percent}").replace("{percent}", shortPct(figures.limitPct != null ? shownMaxLtvPct(figures.limitPct) : collateralFactorPct))}
        </span>
        <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden className="h-2 w-3 rounded-sm bg-brand" />
          {t("Liquidation at {percent}").replace("{percent}", shortPct(liquidationThresholdPct))}
        </span>
      </div>
    </div>
  )
}

export function fillSentence(template: string, parts: Readonly<Record<string, ReactNode>>): ReactNode[] {
  return template.split(/(\{\w+\})/).map((piece, index) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1]
    return name && name in parts ? <span key={index}>{parts[name]}</span> : piece
  })
}

export const EARN_CLASS = "font-medium text-foreground"
export const PAY_CLASS = "font-medium text-foreground"
export const netClass = (netPct: number | null) =>
  netPct != null && netPct < 0 ? "text-rose-600 dark:text-rose-400" : "text-foreground"

/** A signed percentage with a true minus ("+1.32%", "−0.84%"). */
export function signedPct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—"
  if (Number(Math.abs(value).toFixed(2)) === 0) return `${fixedDigits(0, 2)}%`
  const body = fixedDigits(Math.abs(value), 2)
  return bidiFigure(`${value > 0 ? "+" : "\u2212"}${body}%`)
}

export function LpAccountCard({
  cells,
  bar,
  summary,
}: {
  cells: ReactNode
  bar: ReactNode
  summary: ReactNode
}) {
  return (
    <div className="rounded-radius-card bg-table-header px-4 pb-3 pt-3.5" data-testid="portfolio2-lp-card">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-3 md:grid-cols-[1fr_1fr_1.25fr_0.9fr_0.9fr]">{cells}</dl>
      {bar}
      <p
        className="mt-3.5 border-t border-border pt-2.5 text-center text-[14px] leading-relaxed text-foreground/80"
        data-testid="portfolio2-lp-summary"
      >
        {summary}
      </p>
    </div>
  )
}

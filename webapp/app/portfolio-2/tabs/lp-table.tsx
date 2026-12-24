"use client"

import { fixedDigits } from "@/app/lib/format"
import { formatNumber } from "@/app/lib/currency/format"
import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { HoverActionGroup } from "@/app/components/market-table-primitives"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { ChevronDown } from "@/app/components/icons"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { HEALTH_BANDS } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import {
  ASSET_CELL_GAP_CLASS,
  STAT_LABEL_CLASS,
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
  TABLE_CELL_INDEX_CLASS,
  TABLE_HEADER_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
  TABLE_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { TABLE_BASE, TABLE_FIXED, TABLE_ROW_HOVER_BG } from "@/app/lib/ui/table-row-hover"
import { evenGapColWidths, type EvenGapColumn } from "@/app/lib/ui/even-column-gaps"
import { cn } from "@/lib/utils"
import { usageLevel, type LpAccountFigures, type UsageLevel } from "../lp-account-model"
import { BAND_FILL, HealthChip, StatusPill, VenueIcon } from "./group-primitives"

/*
 * The Portfolio's LP tables (Borrow's accounts, Loop's loops and markets, Wallet's pools), Josue's final wireframe
 * (lp-row-final, 21 Dec 2026): a # column only where asked (`numbered`: Wallet's pools); an asset cell of exactly two lines, never cut (the pair, then the venue's
 * logo and the pool's kind); figures sized so the longest real names and numbers ("WETH / WBTC / USDC",
 * "$17,482,961.37") fit whole in the page's 732px main column; one row button, and a chevron that opens the account's
 * own grey card under the row. Below md each row stacks as a card: the asset and its chevron, then its figures, each
 * under its label.
 */

/**
 * The header strip's expand-all chevron: each press bumps `version` and sets `open`, and every account row follows it
 * (a row's own tap still opens or closes it alone).
 */
const LpExpandAllContext = createContext<{ open: boolean; version: number } | null>(null)

/**
 * A value column: its header and its widest content (px, padding included), which the table spaces out evenly from md. `wideOnly` columns give way between lg and
 * xl, where the rail beside the table leaves the Asset column too little room for a fourth figure.
 */
export type LpTableColumn = { id: string; label: ReactNode; px: number; wideOnly?: boolean }

/** The table's columns, so each row's cell can give way where its column does. */
const LpColumnsContext = createContext<readonly LpTableColumn[]>([])
const LpNumberedContext = createContext(false)

/** The # column, as the Tokens table's above it. */
const LP_INDEX_PX = 48

/** The class of a `wideOnly` column's col, header and cells. */
const WIDE_ONLY_CLASS = "lg:max-xl:hidden"

/**
 * The row buttons' column: a table chip (88px) and, on an account, its 32px "more" button and the 32px chevron, then
 * the cell's padding.
 */
export const LP_ACTION_PX = { chip: 104, chipAndChevron: 180 } as const

const VALUE_CELL_PADDING = "px-3 py-2"
const ASSET_CELL_PADDING = "py-2 pl-4 pr-3"
const ACTION_CELL_PADDING = "py-2 pl-0 pr-4"

/** The longest real pair beside its icons ("WETH / WBTC / USDC"), its padding included. */
const LP_ASSET_PX = 224
/** The page's main column from xl, and at 1024 beside the rail. */
const LP_ROW_PX = { full: 732, lg: 595 } as const

/**
 * The value columns' widths with even gaps (F17), known before the rows are: the pair and its figures share the room,
 * the row buttons keep theirs. The tab's stacked tables (one per Spoke) have the same columns, so they line up.
 */
export function lpColumnWidths(
  columns: readonly LpTableColumn[],
  actionPx: number,
  numbered = false,
): { base: string; lg: string }[] {
  const widthsAt = (shown: readonly LpTableColumn[], rowPx: number) => {
    const sized: EvenGapColumn[] = [
      ...(numbered ? [{ role: "fixed", width: LP_INDEX_PX } as EvenGapColumn] : []),
      { role: "identity", width: LP_ASSET_PX },
      ...shown.map((column): EvenGapColumn => ({ role: "figure", width: column.px })),
      { role: "fixed", width: actionPx },
    ]
    return evenGapColWidths(sized, rowPx)
  }
  const kept = columns.filter((column) => !column.wideOnly)
  const base = widthsAt(columns, LP_ROW_PX.full)
  const lg = widthsAt(kept, LP_ROW_PX.lg)
  const first = numbered ? 2 : 1
  return columns.map((column, index) => ({ base: base[index + first], lg: lg[kept.indexOf(column) + first] }))
}

/**
 * An LP table: its header strip (Asset, the value columns, the row buttons' column) over its rows. The Asset column
 * takes what the value and button columns leave; from md they keep their widths, so every figure stays on one line.
 * Below md (the columns no longer fit the longest pair whole) the table stacks its rows as cards.
 */
export function LpTable({
  columns,
  assetLabel,
  actionLabel,
  actionPx,
  numbered = false,
  children,
}: {
  columns: readonly LpTableColumn[]
  /** A # column before the asset; each row then takes its `index`. */
  numbered?: boolean
  assetLabel?: ReactNode
  actionLabel?: string
  actionPx: number
  children: ReactNode
}) {
  const { t } = useTranslation()
  const [expandAll, setExpandAll] = useState({ open: false, version: 0 })
  const widths = lpColumnWidths(columns, actionPx, numbered)
  return (
    <LpExpandAllContext.Provider value={expandAll}>
    <LpColumnsContext.Provider value={columns}>
    <LpNumberedContext.Provider value={numbered}>
    <table className={cn(TABLE_FIXED, TABLE_BASE, "max-md:block")} data-testid="portfolio2-lp-table">
      <colgroup className="max-md:hidden">
        {numbered ? <col style={{ width: LP_INDEX_PX }} /> : null}
        <col />
        {columns.map((column, index) => (
          <col
            key={column.id}
            style={{ "--lp-col": widths[index].base, "--lp-col-lg": widths[index].lg } as CSSProperties}
            className={cn("w-[var(--lp-col)] lg:max-xl:w-[var(--lp-col-lg)]", column.wideOnly && WIDE_ONLY_CLASS)}
          />
        ))}
        <col style={{ width: actionPx }} />
      </colgroup>
      <thead className="max-md:hidden">
        <tr className={TABLE_HEADER_ROW_CLASS}>
          {numbered ? <th className={cn(TABLE_HEADER_CELL_CLASS, "pl-4 pr-2")}>#</th> : null}
          <th className={cn(TABLE_HEADER_CELL_CLASS, numbered ? "px-3" : "pl-4 pr-3")}>{assetLabel ?? t("Asset")}</th>
          {columns.map((column) => (
            <th key={column.id} className={cn(TABLE_HEADER_CELL_CLASS, "px-3", column.wideOnly && WIDE_ONLY_CLASS)}>
              {column.label}
            </th>
          ))}
          <th className={cn(TABLE_HEADER_CELL_CLASS, "pl-0 pr-4 text-right")}>
            <span className="sr-only">{actionLabel ?? t("Quick actions")}</span>
            {/* Rows end on their button and ⋯ as /lend, /borrow and /loop do; this one chevron opens or closes every
                account's card (a row's tap opens its own). The wallet's pools have no card to open, so none there. */}
            {actionPx === LP_ACTION_PX.chipAndChevron ? (
            <button
              type="button"
              aria-expanded={expandAll.open}
              aria-label={expandAll.open ? t("Hide details") : t("Show details")}
              onClick={() => setExpandAll((current) => ({ open: !current.open, version: current.version + 1 }))}
              data-testid="portfolio2-lp-chevron"
              className="ml-auto grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronDown className={cn("size-5 transition-transform", expandAll.open && "rotate-180")} strokeWidth={2.2} />
            </button>
            ) : null}
          </th>
        </tr>
      </thead>
      <tbody className="max-md:block">{children}</tbody>
    </table>
    </LpNumberedContext.Provider>
    </LpColumnsContext.Provider>
    </LpExpandAllContext.Provider>
  )
}

/**
 * An LP's two lines: the pair alone ("WETH / WBTC / USDC"), then its venue's 16px logo and the pool's kind
 * ("v4 · 0.01% fee tier", "80/20 weighted", "Stable pool", "Blue-chip loop"). Each stays on one line; the table sizes
 * its columns so the longest real pair fits, and where the rail leaves it less (1024, lg with the rail) a line ends in an
 * ellipsis rather than running under the next column ("USDC / USDT$38,505.36", 22 Dec review).
 */
export function LpAssetCell({
  icon,
  pair,
  venue,
  detail,
}: {
  icon: ReactNode
  pair: ReactNode
  venue: string
  detail: ReactNode
}) {
  return (
    <span className={cn("flex min-w-0 items-center", ASSET_CELL_GAP_CLASS)} data-testid="portfolio2-lp-asset">
      <span className="flex shrink-0 items-center">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", TABLE_CELL_CLASS)}>{pair}</span>
        <span className={cn("flex min-w-0 items-center gap-1.5 whitespace-nowrap", TABLE_CAPTION_CLASS)}>
          <VenueIcon venue={venue} size="sm" />
          {detail ? <span className="min-w-0 truncate">{detail}</span> : null}
        </span>
      </span>
    </span>
  )
}

/** A figure over its caption in an LP row; stacked (below md), it sits under its column's label. */
export function LpFigure({
  label,
  value,
  caption,
  toneClassName,
}: {
  label: ReactNode
  value: ReactNode
  caption?: ReactNode
  toneClassName?: string
}) {
  return (
    <>
      <div className={cn(STAT_LABEL_CLASS, "mb-0.5 md:hidden")}>{label}</div>
      <div className={cn(TABLE_CELL_CLASS, "whitespace-nowrap font-data tabular-nums")}>
        {typeof value === "string" ? (
          <FitFigure value={value} className={toneClassName} />
        ) : toneClassName ? (
          <span className={toneClassName}>{value}</span>
        ) : (
          value
        )}
      </div>
      {caption != null ? <div className={cn(TABLE_CAPTION_CLASS, "whitespace-nowrap")}>{caption}</div> : null}
    </>
  )
}

const ROW_CLASS = cn(
  TABLE_ROW_CLASS,
  "group transition-colors",
  // Stacked: the row is a card, its asset (and chevron) on the first line and its figures wrapping under it.
  "max-md:flex max-md:h-auto max-md:flex-wrap max-md:items-center max-md:gap-x-6 max-md:gap-y-2 max-md:border-b max-md:border-border max-md:px-1 max-md:py-3",
)

/**
 * One LP row. An account (`card`) ends on its one button and a chevron that opens its card under the row; the row's
 * tap toggles it too. Any other row (`href`) ends on its button, and its tap opens that action, as the button does.
 */
export function LpTableRow({
  asset,
  cells,
  action,
  card,
  toggleLabel,
  href,
  linkLabel,
  testId = "portfolio2-account-row",
  index,
}: {
  asset: ReactNode
  /** The row's place in a `numbered` table, from 0. */
  index?: number
  cells: readonly ReactNode[]
  action?: ReactNode
  card?: ReactNode
  /** The chevron's name for screen readers ("Show details for WETH / USDC"). */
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
  const numbered = useContext(LpNumberedContext)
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
        {numbered ? (
          <td className={cn(TABLE_CELL_INDEX_CLASS, TABLE_ROW_HOVER_BG, "py-2 pl-4 pr-2 max-md:hidden")}>
            {index == null ? null : index + 1}
          </td>
        ) : null}
        <td
          className={cn(
            ASSET_CELL_PADDING,
            numbered && "pl-3",
            TABLE_ROW_HOVER_BG,
            // Stacked, the asset fills the first line beside the chevron.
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
            "text-right max-md:order-2 max-md:ml-auto max-md:p-0",
            // Stacked, a row with no card is its own link: its button gives way.
            !expandable && "max-md:hidden",
          )}
          onClick={(event) => event.stopPropagation()}
        >
          {/* Stacked, an account's button sits in its card. The same faded-at-rest group as the market tables. */}
          {action ? (
            <HoverActionGroup className={cn("gap-2", expandable && "max-md:hidden")}>{action}</HoverActionGroup>
          ) : null}
        </td>
      </tr>
      {expandable && open ? (
        <tr id={cardId} className="max-md:block">
          <td colSpan={cells.length + (numbered ? 3 : 2)} className="pb-3 pt-0.5 max-md:block max-md:pt-3">
            {/* The card grows out of the row's chevron as the menus grow out of their buttons (Josue: morph everywhere,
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

/** One labelled figure of the card's top line. */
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

/**
 * The account's bar, on a scale from 0 to its liquidation threshold: its debt over its collateral filled in its usage
 * colour, a black tick at the collateral factor (its borrow limit), and the liquidation zone in Avana's cyan from the
 * tick to the end.
 * Under it, the legend: the debt's share of the collateral, the borrow limit, and the liquidation threshold.
 */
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
          {t("Borrow limit {percent}").replace("{percent}", shortPct(collateralFactorPct))}
        </span>
        <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden className="h-2 w-3 rounded-sm bg-brand" />
          {t("Liquidation at {percent}").replace("{percent}", shortPct(liquidationThresholdPct))}
        </span>
      </div>
    </div>
  )
}

/** A translated sentence with its `{name}` placeholders replaced by nodes, in whatever order the language puts them. */
export function fillSentence(template: string, parts: Readonly<Record<string, ReactNode>>): ReactNode[] {
  return template.split(/(\{\w+\})/).map((piece, index) => {
    const name = /^\{(\w+)\}$/.exec(piece)?.[1]
    return name && name in parts ? <span key={index}>{parts[name]}</span> : piece
  })
}

/** The summary's figures: black, and red only for a net that loses money. */
export const EARN_CLASS = "font-medium text-foreground"
export const PAY_CLASS = "font-medium text-foreground"
export const netClass = (netPct: number | null) =>
  netPct != null && netPct < 0 ? "text-rose-600 dark:text-rose-400" : "text-foreground"

/** A signed percentage with a true minus ("+1.32%", "−0.84%"). */
export function signedPct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—"
  if (Number(Math.abs(value).toFixed(2)) === 0) return `${fixedDigits(0, 2)}%`
  const body = fixedDigits(Math.abs(value), 2)
  return `${value > 0 ? "+" : "\u2212"}${body}%`
}

/**
 * The account's card under its row, in the header strip's light grey: one line of figures, the bar, a centred sentence
 * on its year of fees and interest. Its actions are the row's button and menu; a phone draws its own cards
 * (phone-list.tsx) and holds the actions in the page's pinned bar.
 */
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

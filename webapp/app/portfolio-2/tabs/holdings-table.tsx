"use client"

import { createContext, useContext, useRef, useState, type ReactNode } from "react"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { ArrowRight } from "@/app/components/icons"
import { withFigureCents } from "./figure-cents"
import { pnlDirection } from "@/app/dashboard/dashboard-wallet-tab"
import { formatNumber, type CurrencyContext } from "@/app/lib/currency/format"
import { fixedDigits, formatTokenAmount } from "@/app/lib/format"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { FitLine } from "@/app/lib/ui/fit-line"
import { TABLE_BASE, TABLE_FIXED, TABLE_ROW_HOVER_BG } from "@/app/lib/ui/table-row-hover"
import { SECTION_TITLE_CLASS, TABLE_HEADER_CELL_CLASS, TABLE_HEADER_ROW_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { noteFigure } from "../list-primitives"

/*
 * The Portfolio's holdings tables (the Wallet's tokens and pools, Earn's deposits, Leverage's markets): the name and
 * its 12px line on the left, then one fact per column, every figure and its header on the right so the figures line
 * up, cents in grey; 62px rows under the grey header strip, the whole row one link; the first five rows, then
 * "View all".
 */

const DASH = "—"
const MASK = "••••"

/** Rows a holdings table shows before its "View all". */
export const HOLDINGS_FIRST_ROWS = 5

export type HoldingsColumn = {
  id: string
  label: ReactNode
  /** The column's width, its sides included; the name column takes the rest. */
  px: number
  /** Shown from 1280 only, where the row has room for it. */
  wideOnly?: boolean
}

const WIDE_ONLY_CLASS = "lg:max-xl:hidden md:max-lg:hidden"

const HoldingsColumnsContext = createContext<readonly HoldingsColumn[]>([])

/** A figure column's sides: 32px between two figures, 24px in a table of five figure columns or more (the Wallet's tokens), where the names need the room. */
const figureSides = (columnCount: number) => (columnCount >= 5 ? "px-3" : "px-4")

/** "Tokens · $146,245.40" (its cents in grey) over a 13px grey count. */
export function HoldingsHeading({ title, total, count }: { title: ReactNode; total?: string | null; count?: ReactNode }) {
  return (
    <div className="mb-3 min-w-0">
      {/* The page has one h1 above it, so a section title is an h2. */}
      <h2 className={cn(SECTION_TITLE_CLASS, "leading-[1.35]")}>
        <bdi>{title}</bdi>
        {total ? (
          <>
            {" · "}
            <span className="tabular-nums" data-testid="holdings-total">
              {withFigureCents(noteFigure(total))}
            </span>
          </>
        ) : null}
      </h2>
      {count != null ? <div className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{count}</div> : null}
    </div>
  )
}

export function HoldingsTable({
  columns,
  assetLabel,
  testId,
  children,
}: {
  columns: readonly HoldingsColumn[]
  assetLabel: ReactNode
  testId?: string
  children: ReactNode
}) {
  return (
    <HoldingsColumnsContext.Provider value={columns}>
      <table className={cn(TABLE_FIXED, TABLE_BASE)} data-testid={testId ?? "portfolio2-holdings-table"}>
        <colgroup>
          <col />
          {columns.map((column) => (
            <col key={column.id} style={{ width: column.px }} className={cn(column.wideOnly && WIDE_ONLY_CLASS)} />
          ))}
        </colgroup>
        <thead>
          <tr className={TABLE_HEADER_ROW_CLASS}>
            <th className={cn(TABLE_HEADER_CELL_CLASS, "ps-4 pe-3")}>{assetLabel}</th>
            {columns.map((column, index) => (
              <th
                key={column.id}
                className={cn(
                  TABLE_HEADER_CELL_CLASS,
                  figureSides(columns.length),
                  "text-end",
                  index === columns.length - 1 && "pe-4",
                  column.wideOnly && WIDE_ONLY_CLASS,
                )}
              >
                {/* A long word ("Unrealisierter G/V") is drawn smaller rather than run into the next column. */}
                <FitLine>{column.label}</FitLine>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </HoldingsColumnsContext.Provider>
  )
}

/** One holding: its name cell, one figure per column, and the whole row the link its name carries. */
export function HoldingsRow({
  identity,
  cells,
  href,
  linkLabel,
  testId,
}: {
  identity: ReactNode
  cells: readonly ReactNode[]
  href?: string
  linkLabel?: string
  testId?: string
}) {
  const linkRef = useRef<HTMLAnchorElement | null>(null)
  const columns = useContext(HoldingsColumnsContext)
  return (
    <tr
      className={cn("group h-[62px] transition-colors", href && "cursor-pointer")}
      onClick={href ? () => linkRef.current?.click() : undefined}
      data-testid={testId}
    >
      <td className={cn("py-2 ps-4 pe-3", TABLE_ROW_HOVER_BG)}>
        {href ? (
          <ActionSheetLink
            ref={linkRef}
            href={href}
            aria-label={linkLabel}
            onClick={(event) => event.stopPropagation()}
            className="flex w-full min-w-0 rounded-radius-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {identity}
          </ActionSheetLink>
        ) : (
          identity
        )}
      </td>
      {cells.map((cell, index) => (
        <td
          key={index}
          className={cn(
            figureSides(columns.length),
            "py-2 text-end",
            index === cells.length - 1 && "pe-4",
            TABLE_ROW_HOVER_BG,
            columns[index]?.wideOnly && WIDE_ONLY_CLASS,
          )}
        >
          {cell}
        </td>
      ))}
    </tr>
  )
}

/** The icon, the name at 14px on one line (cut with an ellipsis), and its 12px grey line under it. */
export function HoldingsIdentity({ icon, title, subtitle }: { icon: ReactNode; title: ReactNode; subtitle?: ReactNode }) {
  return (
    <span className="flex w-full min-w-0 items-center gap-3 text-start">
      <span className="flex shrink-0 items-center">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] leading-5 text-foreground" title={typeof title === "string" ? title : undefined}>
          {title}
        </span>
        {subtitle != null ? (
          <span className="block truncate text-[12px] leading-4 text-muted-foreground">{subtitle}</span>
        ) : null}
      </span>
    </span>
  )
}

/** A figure at 14px over an optional 12px grey line; `cents` greys a currency figure's cents. */
export function HoldingsFigure({
  value,
  caption,
  cents = false,
  render,
  toneClassName,
  valueFits = false,
}: {
  value: ReactNode
  caption?: ReactNode
  cents?: boolean
  /** Colours parts of a text figure (its cents); it must not change the text. */
  render?: (text: string) => ReactNode
  toneClassName?: string
  /** The value fits itself (a live figure drawn with FitFigure): whole, else compact, never drawn smaller as a line. */
  valueFits?: boolean
}) {
  return (
    <>
      <div className="whitespace-nowrap font-data text-[14px] leading-5 tabular-nums text-foreground">
        {typeof value === "string" ? (
          <FitFigure value={value} render={render ?? (cents ? withFigureCents : undefined)} className={toneClassName} />
        ) : valueFits ? (
          <span className={cn("block min-w-0", toneClassName)}>{value}</span>
        ) : (
          <FitLine className={toneClassName}>{value}</FitLine>
        )}
      </div>
      {caption != null ? (
        <div className="whitespace-nowrap text-[12px] leading-4 tabular-nums text-muted-foreground">
          {typeof caption === "string" ? <FitFigure value={caption} /> : <FitLine>{caption}</FitLine>}
        </div>
      ) : null}
    </>
  )
}

/** "$566.07" over a green ▲ and "7.38%"; "-$3.55" over a red ▼; "—" with no P/L. */
export function PnlFigure({
  pnl,
  exact,
  masked = false,
}: {
  pnl: { pnlUsd: number; pnlPct: number } | null
  exact: (usd: number) => string
  masked?: boolean
}) {
  if (!pnl) return <HoldingsFigure value={DASH} />
  if (masked) return <HoldingsFigure value={MASK} />
  // Its sign as shown: a figure that rounds to "$0.00" is neutral, with no minus, arrow or colour.
  const direction = pnlDirection(pnl.pnlUsd, exact)
  const amount = `${direction < 0 ? "-" : ""}${exact(direction === 0 ? 0 : Math.abs(pnl.pnlUsd))}`
  return (
    <HoldingsFigure
      value={amount}
      caption={
        <span data-testid="holdings-pnl-change">
          {direction !== 0 ? (
            <span aria-hidden className={cn("me-1 text-[9px]", direction > 0 ? "text-success" : "text-danger")}>
              {direction > 0 ? "▲" : "▼"}
            </span>
          ) : null}
          {`${fixedDigits(Math.abs(pnl.pnlPct), 2)}%`}
        </span>
      }
    />
  )
}

/** A small tag in a figure column ("In range" in green, "Out of range" in amber). */
export function HoldingsChip({ tone, children }: { tone: "positive" | "warning"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center whitespace-nowrap rounded-full px-2 text-[12px]",
        tone === "positive" ? "bg-emerald-500/10 text-success" : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
      )}
      data-testid="holdings-chip"
    >
      {children}
    </span>
  )
}

/** The rest of a table's rows, shown in place; the button goes once they are. */
export function ViewAllButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-3 inline-flex items-center gap-1 rounded-full border border-border px-3.5 py-1.5 text-[13px] text-foreground transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-testid="holdings-view-all"
    >
      {label}
      <ArrowRight className="size-3.5" strokeWidth={2} />
    </button>
  )
}

/** The first rows of a list and whether more wait behind its "View all". */
export function useFirstRows<T>(rows: readonly T[], first = HOLDINGS_FIRST_ROWS) {
  const [all, setAll] = useState(false)
  const more = !all && rows.length > first
  return { shown: more ? rows.slice(0, first) : rows, more, showAll: () => setAll(true) }
}

/** A token amount with its symbol: two decimals from 1 ("25,000.00 USDC"), three significant digits under it ("0.110 WBTC"), cut rather than rounded up. */
export function holdingAmount(amount: number, symbol: string): string {
  if (!Number.isFinite(amount)) return `${DASH} ${symbol}`
  const abs = Math.abs(amount)
  if (abs >= 1) return `${amount < 0 ? "-" : ""}${formatNumber(abs, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${symbol}`
  // Zero and an amount under a millionth keep the app's own forms ("0.00", "<0.000001").
  if (abs === 0 || abs < 0.000001) return formatTokenAmount(amount, symbol)
  const body = formatNumber(abs, {
    minimumSignificantDigits: 3,
    maximumSignificantDigits: 3,
    roundingMode: "trunc",
  } as Intl.NumberFormatOptions)
  return `${amount < 0 ? "-" : ""}${body} ${symbol}`
}

/** A unit price in the chosen currency: to the cent from 1 ("$1,647.03"), three significant digits under it ("$0.999"). */
export function holdingPrice(usd: number, ctx: Pick<CurrencyContext, "rate" | "symbol">, exact: (usd: number) => string): string {
  if (!Number.isFinite(usd) || !(usd > 0)) return DASH
  const value = usd * ctx.rate
  if (value >= 1) return exact(usd)
  return `${ctx.symbol}${formatNumber(value, { minimumSignificantDigits: 3, maximumSignificantDigits: 3 })}`
}

/** A price's decimals in grey: its cents from 1, every decimal under it ("$0.999"). */
export function withMutedDecimals(text: string): ReactNode {
  const decimals = /^\P{Nd}*0[.,\u066b]\p{Nd}+/u.test(text) ? /[.,\u066b]\p{Nd}+(?=\P{Nd}*$)/u.exec(text) : null
  if (!decimals) return withFigureCents(text)
  const end = decimals.index + decimals[0].length
  return (
    <>
      {text.slice(0, decimals.index)}
      <span className="text-muted-foreground">{decimals[0]}</span>
      {text.slice(end)}
    </>
  )
}

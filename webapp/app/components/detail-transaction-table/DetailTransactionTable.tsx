"use client"

import type * as React from "react"
import { Fragment, useEffect, useRef, useState } from "react"
import { PhoneFigureColumnCell, PhoneFigureColumnHeader } from "@/app/components/market-table-primitives"
import { TablePager, useTablePagination } from "@/app/components/table-pager"
import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"
import { formatRelativeTime } from "@/app/lib/detail-page/transaction-history"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  TABLE_CELL_INDEX,
  TABLE_HEADER_ROW,
  TABLE_INDEX_BODY,
  TABLE_INDEX_COL,
  TABLE_INDEX_HEADER,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_LEFT,
  TABLE_ROW_HOVER_RIGHT,
} from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"
import {
  PRESET_COLUMNS,
  resolveColumnLabel,
  resolveTransactionKindLabel,
  resolveTransactionKindTone,
  type DetailTransactionColumnId,
  type DetailTransactionPreset,
  type TransactionKindConfig,
} from "./kind-configs"
import {
  TransactionPoolTokenCell,
  TransactionTokenCell,
  TransactionUsdCell,
  useDetailTransactionPriceContext,
} from "./transaction-token-cell"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

type Props = {
  transactions: DetailTransactionRow[]
  preset?: DetailTransactionPreset
  kindConfig: TransactionKindConfig
  context?: Record<string, string>
  title?: string
  /**
   * Debt/asset feed only: re-derive each row's token quantity from its recorded USD at the live
   * price and show that recorded USD, so the two cells reconcile with the transaction record (a
   * single borrowed token's quantity is otherwise reconstructed at a frozen seed price and drifts
   * from the live-priced USD). Off for pool/lend, which carry real recorded amounts.
   */
  reconcileTokenToLiveUsd?: boolean
  /** "Now" for the ages of rows without a `timeLabel` (indexed rows: the chain's clock); the wall clock when omitted. */
  nowMs?: number
  /** Older rows are stored under the ones listed: a "Show more" under the table reads the next page of them. */
  onShowMore?: () => void
  /** The "Show more" read is running. */
  loadingMore?: boolean
}

/** Data column widths; with the 48px `#` column they fill the table from about 600px up. */
const COLUMN_WIDTHS: Record<DetailTransactionPreset, string[]> = {
  standard: ["12%", "13%", "26%", "16%", "25%"],
  pool: ["11%", "11%", "15%", "18%", "18%", "19%"],
}

/** Rows a page of the Activity History lists. */
const ACTIVITY_PAGE_SIZE = 10

/** What a For or USD cell shows while amounts are hidden. */
const MASK = "••••"

/** One column of the fitted table: its `<col>` (widths per width, hidden where it is), `<th>` and `<td>` classes. */
type FitColumn = { col: string; header: string; cell: string }

/** Hidden on phones, sm and lg; shown at md (the full-width column) and xl (680px beside the sidebar). */
const WIDE_ONLY = "max-md:hidden lg:max-xl:hidden"

/** The column that starts the row at sm and lg (the # is hidden there): the strip's rounded start and its inset. */
const FIT_TIME_EDGE = {
  header: "max-sm:hidden sm:max-md:rounded-l-lg sm:max-md:pl-4 lg:max-xl:rounded-l-lg lg:max-xl:pl-4",
  cell: "max-sm:hidden sm:max-md:pl-4 lg:max-xl:pl-4 sm:max-md:group-hover:rounded-l-radius-lg lg:max-xl:group-hover:rounded-l-radius-lg",
}
/** The type follows the # on a phone, the phone figure column after it (C49). */
const FIT_PHONE_START = { header: "", cell: "" }
const FIT_PHONE_HIDDEN = { header: "max-sm:hidden", cell: "max-sm:hidden" }

/**
 * The detail pages' Activity History at every width (M23, 3 Dec 2026: at 390px the 640px-wide table scrolled
 * sideways). The table fills the detail page's main column: the whole screen below lg (591px and up at sm, 719px and
 * up at md), then the column beside the 360px sidebar (535 to 680px at lg, 680px from xl). Phones show #, the type and
 * one figure its header's menu picks (C49, the list tables' phone look); sm and lg drop the # (a pool also its wallet,
 * which shows as the value's sub-line there); md and xl show every column. Each
 * `<col>` hides with its cells, so the widths left map to the columns left, and no width scrolls or cuts a column.
 * The md and xl widths are the table's own; a pool's give its type room for "Collect fees".
 */
const INDEX_PHONE_AND_WIDE = "sm:max-md:hidden lg:max-xl:hidden"
const FIT_INDEX: FitColumn = {
  col: cn("w-7 md:w-12", INDEX_PHONE_AND_WIDE),
  header: cn("pl-1 pr-0 md:pl-4 md:pr-2", INDEX_PHONE_AND_WIDE),
  cell: cn("pl-1 pr-0 md:pl-4 md:pr-2", INDEX_PHONE_AND_WIDE),
}
/** The phone figure column's `<col>` (C49): phones only, the rest of the row after # and the type. */
const FIT_PHONE_FIGURE_COL = "w-[50%] sm:hidden"
const FIT_COLUMNS: Record<DetailTransactionPreset, Partial<Record<DetailTransactionColumnId, FitColumn>>> = {
  standard: {
    time: { col: "w-[12%] max-sm:hidden sm:max-md:w-[14%] lg:max-xl:w-[14%]", ...FIT_TIME_EDGE },
    type: { col: "w-[13%] max-sm:w-auto sm:max-md:w-[19%] lg:max-xl:w-[19%]", ...FIT_PHONE_START },
    for: { col: "w-[26%] max-sm:hidden sm:max-md:w-[29%] lg:max-xl:w-[29%]", ...FIT_PHONE_HIDDEN },
    usd: { col: "w-[16%] max-sm:hidden", ...FIT_PHONE_HIDDEN },
    wallet: { col: "w-[25%] max-sm:hidden sm:max-md:w-[22%] lg:max-xl:w-[22%]", ...FIT_PHONE_HIDDEN },
  },
  pool: {
    time: { col: "w-[11%] max-sm:hidden sm:max-md:w-[14%] lg:max-xl:w-[14%]", ...FIT_TIME_EDGE },
    type: { col: "w-[14%] max-sm:w-auto sm:max-md:w-[20%] lg:max-xl:w-[20%]", ...FIT_PHONE_START },
    usd: { col: "w-[13%] max-sm:hidden sm:max-md:w-[18%] lg:max-xl:w-[18%]", ...FIT_PHONE_HIDDEN },
    token0: { col: "w-[17%] max-sm:hidden sm:max-md:w-[24%] lg:max-xl:w-[24%]", ...FIT_PHONE_HIDDEN },
    // Ends the row at sm and lg, where the wallet is the value's sub-line.
    token1: {
      col: "w-[17%] max-sm:hidden sm:max-md:w-[24%] lg:max-xl:w-[24%]",
      header: "max-sm:hidden sm:max-md:rounded-r-lg sm:max-md:pr-4 lg:max-xl:rounded-r-lg lg:max-xl:pr-4",
      cell: "max-sm:hidden sm:max-md:pr-4 lg:max-xl:pr-4 sm:max-md:group-hover:rounded-r-radius-lg lg:max-xl:group-hover:rounded-r-radius-lg",
    },
    wallet: { col: cn("w-[20%]", WIDE_ONLY), header: WIDE_ONLY, cell: WIDE_ONLY },
  },
}

/**
 * Where the fitted table shows a row's wallet under its value (a pool at sm and lg, where the Wallet column is hidden),
 * and the header's " · Wallet" with it; null where the Wallet column always shows from sm. Phones show no sub-line:
 * their figure menu picks the time or the wallet (C49).
 */
const FIT_WALLET_SUBLINE_SHOWN: Record<DetailTransactionPreset, string | null> = {
  standard: null,
  pool: "max-sm:hidden md:max-lg:hidden xl:hidden",
}

/** The sub-lines' look: TABLE_PHONE_SUBLINE's 12px muted line, shown where `FIT_WALLET_SUBLINE_SHOWN` says. */
const FIT_SUBLINE_CLASS = "mt-0.5 text-xs font-normal tabular-nums tracking-normal text-muted-foreground"

export function DetailTransactionTable({
  transactions,
  preset = "standard",
  kindConfig,
  context = {},
  title = "Activity History",
  reconcileTokenToLiveUsd = false,
  nowMs,
  onShowMore,
  loadingMore = false,
}: Props) {
  const { t } = useTranslation()
  const { page, pageCount, pageItems: pageRows, pageStart, setPage } = useTablePagination(transactions, ACTIVITY_PAGE_SIZE)
  // A "Show more" turns to the page of the first row it read, so the press shows them.
  const awaitingMore = useRef<number | null>(null)
  useEffect(() => {
    const listed = awaitingMore.current
    if (listed === null || loadingMore) return
    awaitingMore.current = null
    if (transactions.length > listed) setPage(Math.floor(listed / ACTIVITY_PAGE_SIZE))
  }, [loadingMore, setPage, transactions.length])

  return (
    <section className="min-w-0">
      <div className="mb-4">
        <h2 className={SECTION_TITLE_CLASS}>
          {t(title)}
        </h2>
      </div>

      {transactions.length === 0 ? (
        <div className="rounded-radius-md border border-border px-4 py-8 text-center text-[13px] text-muted-foreground">
          {t("No transactions yet")}
        </div>
      ) : (
        <>
          <DetailTransactionRows
            rows={pageRows}
            startIndex={pageStart}
            preset={preset}
            kindConfig={kindConfig}
            context={context}
            label={t(title)}
            reconcileTokenToLiveUsd={reconcileTokenToLiveUsd}
            nowMs={nowMs}
            fit
          />
          <TablePager page={page} pageCount={pageCount} onPageChange={setPage} label={t("Transactions pagination")} />
          {onShowMore ? (
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                aria-busy={loadingMore || undefined}
                onClick={() => {
                  awaitingMore.current = transactions.length
                  onShowMore()
                }}
                className="inline-flex h-9 items-center justify-center rounded-radius-md border border-border bg-muted px-4 text-[13px] font-medium text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-60"
              >
                {t("Show more")}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}

/**
 * The transaction table itself: the header strip and one row per transaction (time, type, token amount, value,
 * wallet). The detail pages' Activity History shows it a page at a time; Portfolio's Activity rail reuses it for the
 * wallet's own transactions, with fewer columns, amounts hidden on request and rows that open their receipt.
 */
export function DetailTransactionRows({
  rows,
  preset = "standard",
  kindConfig,
  context = {},
  label,
  startIndex = 0,
  columns: shownColumns,
  columnWidths,
  showIndex = true,
  reconcileTokenToLiveUsd = false,
  nowMs,
  masked = false,
  onRowSelect,
  minWidthClassName = "min-w-[40rem] md:min-w-0",
  compactAmounts = false,
  dense = false,
  fit = false,
}: {
  rows: DetailTransactionRow[]
  preset?: DetailTransactionPreset
  kindConfig: TransactionKindConfig
  context?: Record<string, string>
  /** The table region's name. */
  label: string
  /** The first row's place in the whole list (its "#"). */
  startIndex?: number
  /** Only these of the preset's columns, in the preset's order; they share the table in the preset's proportions. */
  columns?: readonly DetailTransactionColumnId[]
  /** The shown columns' widths, in order, where a narrow card needs other proportions (Portfolio's rail). */
  columnWidths?: readonly string[]
  /** The "#" column (phones show it only in the detail pages' fitted table). */
  showIndex?: boolean
  reconcileTokenToLiveUsd?: boolean
  nowMs?: number
  /** Amounts hidden: the For and USD cells read as dots. */
  masked?: boolean
  /** A row opens its transaction: the row reads as a link. */
  onRowSelect?: (row: DetailTransactionRow) => void
  /** The width under which the table scrolls sideways. */
  minWidthClassName?: string
  /** A narrow card: token amounts compact (about three digits), their symbols never cut. */
  compactAmounts?: boolean
  /** A narrow card: 12px at the table's sides and 6px between columns, where the pages use 16px and 8px. */
  dense?: boolean
  /**
   * The detail pages' fitted table (`FIT_COLUMNS`): no min width and no sideways scroll; each width shows only whole
   * columns, phones the type and the value with the time and the wallet under them. Needs the preset's every column.
   */
  fit?: boolean
}) {
  const { t, language } = useTranslation()
  const { ctx } = useCurrency()
  const presetColumns = PRESET_COLUMNS[preset]
  const columns = shownColumns ? presetColumns.filter((column) => shownColumns.includes(column.id)) : presetColumns
  const presetWidths = COLUMN_WIDTHS[preset]
  const widthOf = (index: number) => presetWidths[presetColumns.indexOf(columns[index]!)] ?? "auto"
  const subsetTotal = columns.reduce((sum, _column, index) => sum + Number.parseFloat(widthOf(index)), 0)
  const columnWidth = (index: number) =>
    columnWidths?.[index] ??
    (shownColumns && subsetTotal > 0
      ? `${((Number.parseFloat(widthOf(index)) / subsetTotal) * 100).toFixed(2)}%`
      : widthOf(index))
  const priceContext = useDetailTransactionPriceContext(context)
  const token0Symbol = context.token0Symbol ?? ""
  const token1Symbol = context.token1Symbol ?? ""
  const poolSymbols =
    preset === "pool" && token0Symbol && token1Symbol ? { token0: token0Symbol, token1: token1Symbol } : undefined
  const maskCell = (
    <div className="flex w-full items-center justify-start">
      <span className="font-data text-[14px] font-normal tabular-nums tracking-normal text-muted-foreground">{MASK}</span>
    </div>
  )
  // The fitted layout is laid out for the preset's every column; a subset keeps the plain one.
  const fitColumns = fit && !shownColumns ? FIT_COLUMNS[preset] : null
  // C49: the fitted table's phone figure, picked from its header's menu: the value first, then the preset's others.
  const [phoneFigure, setPhoneFigure] = useState<DetailTransactionColumnId>("usd")
  const phoneFigures = [
    ...presetColumns.filter((column) => column.id === "usd"),
    ...presetColumns.filter((column) => column.id !== "usd" && column.id !== "type"),
  ].map((column) => ({ id: column.id, label: t(resolveColumnLabel(column, context, ctx.currency)) }))
  const walletSublineShown = fitColumns ? FIT_WALLET_SUBLINE_SHOWN[preset] : null
  /** The header's name for the wallet's sub-line where it shows: "USD · Wallet". */
  const headerSuffix = (id: DetailTransactionColumnId) =>
    id === "usd" && walletSublineShown ? { label: t("Wallet"), shown: walletSublineShown } : null

  return (
    <div
      role="region"
      aria-label={label}
      // A fitted table never scrolls, so it needs no keyboard stop of its own.
      tabIndex={fitColumns ? undefined : 0}
      className={
        fitColumns
          ? undefined
          : "overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:overflow-x-visible"
      }
    >
      <table
        className={cn("w-full table-fixed border-separate border-spacing-0 text-[13px]", !fitColumns && minWidthClassName)}
      >
        <colgroup>
          {showIndex ? <col className={fitColumns ? FIT_INDEX.col : TABLE_INDEX_COL} /> : null}
          {columns.map((column, index) => {
            const fitColumn = fitColumns?.[column.id]
            return fitColumn ? (
              <Fragment key={column.id}>
                <col className={fitColumn.col} />
                {column.id === "type" ? <col className={FIT_PHONE_FIGURE_COL} /> : null}
              </Fragment>
            ) : (
              <col key={column.id} style={{ width: columnWidth(index) }} />
            )
          })}
        </colgroup>
        <thead>
          <tr className={TABLE_HEADER_ROW}>
            {showIndex ? <th className={fitColumns ? FIT_INDEX.header : TABLE_INDEX_HEADER}>#</th> : null}
            {columns.map((column, index) => {
              const columnLabel = t(resolveColumnLabel(column, context, ctx.currency))
              const suffix = headerSuffix(column.id)
              const header = (
                <th
                  className={cn(
                    "overflow-hidden",
                    dense ? "px-1.5" : "px-2",
                    !fitColumns &&
                      index === 0 &&
                      (showIndex ? "max-sm:rounded-l-lg max-sm:pl-4" : dense ? "pl-3" : "pl-4"),
                    index === columns.length - 1 && (dense ? "pr-3" : "pr-4"),
                    fitColumns?.[column.id]?.header,
                  )}
                >
                  {suffix ? (
                    <>
                      <span>{columnLabel}</span>
                      <span className={suffix.shown}>{` · ${suffix.label}`}</span>
                    </>
                  ) : (
                    columnLabel
                  )}
                </th>
              )
              return (
                <Fragment key={column.id}>
                  {header}
                  {fitColumns && column.id === "type" ? (
                    <PhoneFigureColumnHeader options={phoneFigures} value={phoneFigure} onChange={setPhoneFigure} />
                  ) : null}
                </Fragment>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => {
            const kindLabel = t(resolveTransactionKindLabel(kindConfig, row.kind))
            const timeLabel = row.timeLabel ?? formatRelativeTime(row.at, language, nowMs)
            const walletText = row.walletLabel ?? row.txHashShort
            const tokenCell = masked ? (
              maskCell
            ) : (
              <TransactionTokenCell
                row={row}
                priceContext={priceContext}
                reconcileToLiveUsd={reconcileTokenToLiveUsd}
                compactAmount={compactAmounts}
              />
            )
            const usdCell = masked ? (
              maskCell
            ) : (
              <TransactionUsdCell
                row={row}
                priceContext={priceContext}
                poolSymbols={poolSymbols}
                reconcileToLiveUsd={reconcileTokenToLiveUsd}
                phoneFigure={Boolean(fitColumns)}
              />
            )
            const poolLegCell = (leg: "token0" | "token1") =>
              masked ? (
                maskCell
              ) : (
                <TransactionPoolTokenCell
                  row={row}
                  leg={leg}
                  token0Symbol={token0Symbol}
                  token1Symbol={token1Symbol}
                  priceContext={priceContext}
                />
              )
            const walletLink = row.walletHref ? (
              <a
                href={row.walletHref}
                target="_blank"
                rel="noopener noreferrer"
                className="block truncate font-data text-[13px] tabular-nums text-foreground underline-offset-2 hover:underline"
              >
                {walletText}
              </a>
            ) : (
              <span className="block truncate font-data text-[13px] tabular-nums text-foreground">{walletText}</span>
            )
            const timeClass = "font-data text-[13px] font-medium tabular-nums text-muted-foreground"
            /** The figure a phone's menu picked, in the phone figure column (C49). */
            const phoneFigureCell = (
              <PhoneFigureColumnCell className="py-2.5">
                {phoneFigure === "time" ? (
                  <span className={timeClass}>{timeLabel}</span>
                ) : phoneFigure === "for" ? (
                  tokenCell
                ) : phoneFigure === "token0" || phoneFigure === "token1" ? (
                  poolLegCell(phoneFigure)
                ) : phoneFigure === "wallet" ? (
                  walletLink
                ) : (
                  usdCell
                )}
              </PhoneFigureColumnCell>
            )
            return (
              <tr
                key={row.id}
                className={cn(
                  "group transition-colors",
                  onRowSelect &&
                    "cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                )}
                {...(onRowSelect
                  ? {
                      role: "link" as const,
                      tabIndex: 0,
                      "aria-label": `${t("View transaction")}: ${kindLabel}`,
                      onClick: () => onRowSelect(row),
                      onKeyDown: (event: React.KeyboardEvent) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault()
                          onRowSelect(row)
                        }
                      },
                    }
                  : {})}
              >
                {showIndex ? (
                  <td
                    className={cn(
                      fitColumns ? cn(TABLE_CELL_INDEX, FIT_INDEX.cell) : TABLE_INDEX_BODY,
                      TABLE_ROW_HOVER_LEFT,
                      "py-2.5 text-[13px] group-hover:rounded-l-radius-lg",
                    )}
                  >
                    {startIndex + rowIndex + 1}
                  </td>
                ) : null}
                {columns.map((column, index) => {
                  const first = index === 0
                  const last = index === columns.length - 1
                  const fitColumn = fitColumns?.[column.id]
                  // A fitted row's ends move with its columns (FIT_COLUMNS); only the wallet ends it on every width
                  // that shows it.
                  const hoverClass = fitColumns
                    ? cn(TABLE_ROW_HOVER_BG, last && "group-hover:rounded-r-radius-lg")
                    : first
                      ? showIndex
                        ? `${TABLE_ROW_HOVER_BG} max-sm:group-hover:rounded-l-radius-lg`
                        : `${TABLE_ROW_HOVER_LEFT} group-hover:rounded-l-radius-lg`
                      : last
                        ? `${TABLE_ROW_HOVER_RIGHT} group-hover:rounded-r-radius-lg`
                        : TABLE_ROW_HOVER_BG
                  const padX = fitColumns
                    ? last
                      ? "pl-2 pr-4"
                      : "px-2"
                    : dense
                      ? first
                        ? "pl-3 pr-1.5"
                        : last
                          ? "pl-1.5 pr-3"
                          : "px-1.5"
                      : first
                        ? showIndex
                          ? "px-2 max-sm:pl-4"
                          : "pl-4 pr-2"
                        : last
                          ? "pl-2 pr-4"
                          : "px-2"
                  const cellClass = cn("overflow-hidden py-2.5 align-middle", padX, hoverClass, fitColumn?.cell)

                  if (column.id === "time") {
                    return (
                      <td
                        key={column.id}
                        className={cn(cellClass, "font-data text-[13px] font-medium tabular-nums text-muted-foreground")}
                      >
                        {timeLabel}
                      </td>
                    )
                  }

                  if (column.id === "type") {
                    return (
                      <Fragment key={column.id}>
                      <td className={cellClass}>
                        <span
                          className={cn(
                            "inline-block whitespace-nowrap text-[14px] font-medium tracking-normal",
                            resolveTransactionKindTone(kindConfig, row.kind),
                          )}
                        >
                          {kindLabel}
                        </span>
                      </td>
                      {fitColumns ? phoneFigureCell : null}
                      </Fragment>
                    )
                  }

                  if (column.id === "for") {
                    return (
                      <td key={column.id} className={cellClass}>
                        {tokenCell}
                      </td>
                    )
                  }

                  if (column.id === "usd") {
                    return (
                      <td key={column.id} className={cellClass}>
                        {usdCell}
                        {walletSublineShown ? (
                          <div className={cn(FIT_SUBLINE_CLASS, "truncate", walletSublineShown)}>
                            {row.walletHref ? (
                              <a
                                href={row.walletHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline-offset-2 hover:underline"
                              >
                                {walletText}
                              </a>
                            ) : (
                              walletText
                            )}
                          </div>
                        ) : null}
                      </td>
                    )
                  }

                  if (column.id === "token0" || column.id === "token1") {
                    return (
                      <td key={column.id} className={cellClass}>
                        {poolLegCell(column.id)}
                      </td>
                    )
                  }

                  return (
                    <td
                      key={column.id}
                      className={cn(cellClass, "font-data text-[13px] font-normal tabular-nums text-foreground")}
                    >
                      {row.walletHref ? (
                        <a
                          href={row.walletHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block w-full truncate whitespace-nowrap text-foreground underline-offset-2 hover:underline"
                        >
                          {walletText}
                        </a>
                      ) : (
                        <span className="block w-full truncate whitespace-nowrap">{walletText}</span>
                      )}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

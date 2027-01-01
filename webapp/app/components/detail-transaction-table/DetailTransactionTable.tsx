"use client"

import type * as React from "react"
import { Fragment, useEffect, useRef } from "react"
import { ArrowUpRight } from "@/app/components/icons"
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
  TABLE_PIN_BODY,
  TABLE_PIN_HEADER,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_LEFT,
  TABLE_ROW_HOVER_RIGHT,
  TABLE_SLIDE_BOX,
} from "@/app/lib/ui/table-row-hover"
import { FitLine } from "@/app/lib/ui/fit-line"
import { cn } from "@/lib/utils"
import { formatDate } from "@/app/lib/format"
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
  pagePairOrder,
  TransactionPoolTokenCell,
  TransactionTokenCell,
  TransactionUsdCell,
  useDetailTransactionPriceContext,
} from "./transaction-token-cell"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { Skeleton } from "@/components/ui/skeleton"

type Props = {
  transactions: DetailTransactionRow[]
  preset?: DetailTransactionPreset
  kindConfig: TransactionKindConfig
  context?: Record<string, string>
  title?: string
  /** Debt/asset feed only: re-derive each row's token quantity from its recorded USD at the live price and show that recorded USD, so the two cells reconcile with the transaction record (a single borrowed token's quantity is otherwise reconstructed at a frozen seed price and drifts from the live-priced USD). */
  reconcileTokenToLiveUsd?: boolean
  nowMs?: number
  onShowMore?: () => void
  /** The rows are still being read: the empty box holds a bar instead of "No transactions yet". */
  loading?: boolean
  loadingMore?: boolean
}

const COLUMN_WIDTHS: Record<DetailTransactionPreset, string[]> = {
  standard: ["12%", "13%", "26%", "16%", "25%"],
  pool: ["11%", "11%", "15%", "18%", "18%", "19%"],
}

/** Rows a page of the Activity History lists. */
const ACTIVITY_PAGE_SIZE = 10

const MASK = "••••"

/** A hovered row's time ("Dec 30, 7:22 PM"), short enough for the Time column; its tooltip adds the weekday and year. */
const HOVER_TIME: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
const FULL_TIME: Intl.DateTimeFormatOptions = { ...HOVER_TIME, weekday: "short", year: "numeric" }

type FitColumn = { col: string; header: string; cell: string }

/**
 * The fitted table: from xl every column; from 1024 to 1279 the # and the pool's Wallet hide (the wallet then sits
 * under the value); below 1024 every column shows and the table slides inside its box at its xl widths
 * (`FIT_SLIDE_MIN`), its Time column locked at the starting edge.
 */
const WIDE_ONLY = "lg:max-xl:hidden"

/** The column that starts the row from 1024 to 1279 (the # is hidden there): the strip's rounded start and its inset. */
const FIT_TIME_EDGE = {
  header: "lg:max-xl:rounded-s-lg lg:max-xl:pl-4",
  cell: "lg:max-xl:pl-4 lg:max-xl:group-hover:rounded-s-radius-lg",
}
const FIT_PLAIN = { header: "", cell: "" }

const FIT_INDEX: FitColumn = {
  col: cn("w-7 md:w-12", WIDE_ONLY),
  header: cn("ps-1 pe-0 md:ps-4 md:pe-2", WIDE_ONLY),
  cell: cn("ps-1 pe-0 md:ps-4 md:pe-2", WIDE_ONLY),
}
const FIT_COLUMNS: Record<DetailTransactionPreset, Partial<Record<DetailTransactionColumnId, FitColumn>>> = {
  standard: {
    time: { col: "w-[12%] lg:max-xl:w-[14%]", ...FIT_TIME_EDGE },
    type: { col: "w-[20%] lg:max-xl:w-[24%]", ...FIT_PLAIN },
    for: { col: "w-[24%] lg:max-xl:w-[26%]", ...FIT_PLAIN },
    usd: { col: "w-[15%]", ...FIT_PLAIN },
    wallet: { col: "w-[19%] lg:max-xl:w-[20%]", ...FIT_PLAIN },
  },
  pool: {
    time: { col: "w-[11%] lg:max-xl:w-[14%]", ...FIT_TIME_EDGE },
    type: { col: "w-[14%] lg:max-xl:w-[20%]", ...FIT_PLAIN },
    usd: { col: "w-[13%] lg:max-xl:w-[18%]", ...FIT_PLAIN },
    token0: { col: "w-[17%] lg:max-xl:w-[24%]", ...FIT_PLAIN },
    token1: {
      col: "w-[17%] lg:max-xl:w-[24%]",
      header: "lg:max-xl:rounded-e-lg lg:max-xl:pr-4",
      cell: "lg:max-xl:pr-4 lg:max-xl:group-hover:rounded-e-radius-lg",
    },
    wallet: { col: cn("w-[20%]", WIDE_ONLY), header: WIDE_ONLY, cell: WIDE_ONLY },
  },
}

/** Below 1024 the fitted table's narrowest row: a narrower box slides it. */
const FIT_SLIDE_MIN: Record<DetailTransactionPreset, string> = {
  standard: "max-lg:min-w-[640px]",
  pool: "max-lg:min-w-[720px]",
}

/** Where the wallet sits under the value: only from 1024 to 1279, where its own column hides. */
const FIT_WALLET_SUBLINE_SHOWN: Record<DetailTransactionPreset, string | null> = {
  standard: null,
  pool: "max-lg:hidden xl:hidden",
}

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
  loading = false,
  loadingMore = false,
}: Props) {
  const { t } = useTranslation()
  const { page, pageCount, pageItems: pageRows, pageStart, setPage } = useTablePagination(transactions, ACTIVITY_PAGE_SIZE)
  // Rows listed when the next arrow asked for older ones: once they are in, the page with the first new row opens.
  const awaitingMore = useRef<number | null>(null)
  useEffect(() => {
    const listed = awaitingMore.current
    if (listed === null || loadingMore) return
    awaitingMore.current = null
    if (transactions.length > listed) setPage(Math.floor(listed / ACTIVITY_PAGE_SIZE))
  }, [loadingMore, setPage, transactions.length])
  // One pager for the table: with older rows still to read, its next arrow stays on at the last page and reads them.
  const pagerCount = onShowMore ? pageCount + 1 : pageCount
  const changePage = (next: number) => {
    if (next < pageCount) {
      setPage(next)
      return
    }
    if (!onShowMore || loadingMore) return
    awaitingMore.current = transactions.length
    onShowMore()
  }

  return (
    <section className="min-w-0">
      <div className="mb-4">
        <h2 className={SECTION_TITLE_CLASS}>
          {t(title)}
        </h2>
      </div>

      {transactions.length === 0 ? (
        <div
          className="rounded-radius-md border border-border px-4 py-8 text-center text-[13px] text-muted-foreground"
          aria-busy={loading || undefined}
        >
          {loading ? (
            <Skeleton className="mx-auto inline-block h-[1em] w-32 rounded-xs align-middle" />
          ) : (
            t("No transactions yet")
          )}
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
          <TablePager page={page} pageCount={pagerCount} onPageChange={changePage} label={t("Transactions pagination")} />
        </>
      )}
    </section>
  )
}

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
  fullTimeOnHover = false,
}: {
  rows: DetailTransactionRow[]
  preset?: DetailTransactionPreset
  kindConfig: TransactionKindConfig
  context?: Record<string, string>
  label: string
  startIndex?: number
  columns?: readonly DetailTransactionColumnId[]
  columnWidths?: readonly string[]
  showIndex?: boolean
  reconcileTokenToLiveUsd?: boolean
  nowMs?: number
  masked?: boolean
  onRowSelect?: (row: DetailTransactionRow) => void
  minWidthClassName?: string
  /** A narrow card: token amounts compact (about three digits), their symbols never cut. */
  compactAmounts?: boolean
  dense?: boolean
  /** The detail pages' fitted table (`FIT_COLUMNS`): whole from 1024 (the # and the pool's Wallet hide from 1024 to 1279); below 1024 every column shows and it slides inside its box under its locked Time column. */
  fit?: boolean
  /** A row's time cell shows its date and clock time while the row is hovered or focused (the Portfolio's Activity). */
  fullTimeOnHover?: boolean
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
  const pairOrder = pagePairOrder(context)
  const maskCell = (
    <div className="flex w-full items-center justify-start">
      <span className="font-data text-[14px] font-normal tabular-nums tracking-normal text-muted-foreground">{MASK}</span>
    </div>
  )
  const fitColumns = fit && !shownColumns ? FIT_COLUMNS[preset] : null
  const walletSublineShown = fitColumns ? FIT_WALLET_SUBLINE_SHOWN[preset] : null
  const headerSuffix = (id: DetailTransactionColumnId) =>
    id === "usd" && walletSublineShown ? { label: t("Wallet"), shown: walletSublineShown } : null

  return (
    <div
      role="region"
      aria-label={label}
      // A fitted table slides only below 1024 (a touch or a trackpad slides it), so it needs no keyboard stop of its own.
      tabIndex={fitColumns ? undefined : 0}
      className={
        fitColumns
          ? TABLE_SLIDE_BOX
          : "overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:overflow-x-visible"
      }
    >
      <table
        className={cn(
          "w-full table-fixed border-separate border-spacing-0 text-[13px]",
          fitColumns ? FIT_SLIDE_MIN[preset] : minWidthClassName,
        )}
      >
        <colgroup>
          {showIndex ? <col className={fitColumns ? FIT_INDEX.col : TABLE_INDEX_COL} /> : null}
          {columns.map((column, index) => {
            const fitColumn = fitColumns?.[column.id]
            return fitColumn ? (
              <col key={column.id} className={fitColumn.col} />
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
                    // Its cells start at the reading side, so in Arabic the labels sit right, over them.
                    "overflow-hidden text-start",
                    dense ? "px-1.5" : "px-2",
                    !fitColumns &&
                      index === 0 &&
                      (showIndex ? "max-sm:rounded-s-lg max-sm:pl-4" : dense ? "pl-3" : "pl-4"),
                    index === columns.length - 1 && (dense ? "pr-3" : "pr-4"),
                    fitColumns?.[column.id]?.header,
                    fitColumns && index === 0 && TABLE_PIN_HEADER,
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
              return <Fragment key={column.id}>{header}</Fragment>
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
                pairOrder={pairOrder}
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
                      "py-2.5 text-[13px] group-hover:rounded-s-radius-lg",
                    )}
                  >
                    {startIndex + rowIndex + 1}
                  </td>
                ) : null}
                {columns.map((column, index) => {
                  const first = index === 0
                  const last = index === columns.length - 1
                  const fitColumn = fitColumns?.[column.id]
                  const hoverClass = fitColumns
                    ? cn(TABLE_ROW_HOVER_BG, last && "group-hover:rounded-e-radius-lg")
                    : first
                      ? showIndex
                        ? `${TABLE_ROW_HOVER_BG} max-sm:group-hover:rounded-s-radius-lg`
                        : `${TABLE_ROW_HOVER_LEFT} group-hover:rounded-s-radius-lg`
                      : last
                        ? `${TABLE_ROW_HOVER_RIGHT} group-hover:rounded-e-radius-lg`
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
                  const cellClass = cn(
                    "overflow-hidden py-2.5 align-middle",
                    padX,
                    hoverClass,
                    fitColumn?.cell,
                    fitColumns && first && TABLE_PIN_BODY,
                  )

                  if (column.id === "time") {
                    return (
                      <td
                        key={column.id}
                        className={cn(cellClass, "font-data text-[13px] leading-tight font-medium tabular-nums whitespace-nowrap text-muted-foreground")}
                      >
                        {/* One line in every language ("قبل ساعة واحدة", "siku 14 zilizopita"): too long for its column,
                            it is drawn smaller, never wrapped or cut. */}
                        <FitLine>
                          {fullTimeOnHover ? (
                            <span title={formatDate(new Date(row.at), FULL_TIME)}>
                              <span className="group-hover:hidden group-focus-visible:hidden">{timeLabel}</span>
                              <span className="hidden whitespace-nowrap text-foreground group-hover:inline group-focus-visible:inline">
                                {formatDate(new Date(row.at), HOVER_TIME)}
                              </span>
                            </span>
                          ) : (
                            timeLabel
                          )}
                        </FitLine>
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
                      <div className="flex min-w-0 items-center gap-3">
                        {row.walletHref ? (
                          <a
                            href={row.walletHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block min-w-0 flex-1 truncate whitespace-nowrap text-foreground underline-offset-2 hover:underline"
                          >
                            {walletText}
                          </a>
                        ) : (
                          <span className="block min-w-0 flex-1 truncate whitespace-nowrap">{walletText}</span>
                        )}
                        {row.explorerHref ? (
                          // From lg, a mined row's transaction on the explorer, at the row's end; a phone opens the row.
                          <a
                            href={row.explorerHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(event) => event.stopPropagation()}
                            onKeyDown={(event) => event.stopPropagation()}
                            aria-label={`${row.explorerLabel ?? ""} ${row.txHashShort}`.trim()}
                            className="hidden shrink-0 items-center gap-0.5 font-sans text-[13px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline lg:inline-flex"
                          >
                            {row.explorerLabel}
                            <ArrowUpRight aria-hidden className="size-3.5" strokeWidth={1.5} />
                          </a>
                        ) : null}
                      </div>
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

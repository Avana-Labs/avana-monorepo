"use client"

import type * as React from "react"
import { TablePager, useTablePagination } from "@/app/components/table-pager"
import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"
import { formatRelativeTime } from "@/app/lib/detail-page/transaction-history"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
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
}

/** Data column widths; with the 48px `#` column they fill the table from about 600px up. */
const COLUMN_WIDTHS: Record<DetailTransactionPreset, string[]> = {
  standard: ["12%", "13%", "26%", "16%", "25%"],
  pool: ["11%", "11%", "15%", "18%", "18%", "19%"],
}

/** What a For or USD cell shows while amounts are hidden. */
const MASK = "••••"

export function DetailTransactionTable({
  transactions,
  preset = "standard",
  kindConfig,
  context = {},
  title = "Activity History",
  reconcileTokenToLiveUsd = false,
  nowMs,
}: Props) {
  const { t } = useTranslation()
  const { page, pageCount, pageItems: pageRows, pageStart, setPage } = useTablePagination(transactions)

  return (
    <section className="min-w-0">
      <div className="mb-4">
        <h2 className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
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
          />
          <TablePager page={page} pageCount={pageCount} onPageChange={setPage} label={t("Transactions pagination")} />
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
  /** The "#" column (phones never show it). */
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

  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:overflow-x-visible"
    >
      <table className={cn("w-full table-fixed border-separate border-spacing-0 text-[13px]", minWidthClassName)}>
        <colgroup>
          {showIndex ? <col className={TABLE_INDEX_COL} /> : null}
          {columns.map((column, index) => (
            <col key={column.id} style={{ width: columnWidth(index) }} />
          ))}
        </colgroup>
        <thead>
          <tr className={TABLE_HEADER_ROW}>
            {showIndex ? <th className={TABLE_INDEX_HEADER}>#</th> : null}
            {columns.map((column, index) => (
              <th
                key={column.id}
                className={cn(
                  "overflow-hidden",
                  dense ? "px-1.5" : "px-2",
                  index === 0 && (showIndex ? "max-sm:rounded-l-lg max-sm:pl-4" : dense ? "pl-3" : "pl-4"),
                  index === columns.length - 1 && (dense ? "pr-3" : "pr-4"),
                )}
              >
                {t(resolveColumnLabel(column, context, ctx.currency))}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => {
            const kindLabel = t(resolveTransactionKindLabel(kindConfig, row.kind))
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
                      TABLE_INDEX_BODY,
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
                  const hoverClass = first
                    ? showIndex
                      ? `${TABLE_ROW_HOVER_BG} max-sm:group-hover:rounded-l-radius-lg`
                      : `${TABLE_ROW_HOVER_LEFT} group-hover:rounded-l-radius-lg`
                    : last
                      ? `${TABLE_ROW_HOVER_RIGHT} group-hover:rounded-r-radius-lg`
                      : TABLE_ROW_HOVER_BG
                  const padX = dense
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
                  const cellClass = cn("overflow-hidden py-2.5 align-middle", padX, hoverClass)

                  if (column.id === "time") {
                    return (
                      <td
                        key={column.id}
                        className={cn(cellClass, "font-data text-[13px] font-medium tabular-nums text-muted-foreground")}
                      >
                        {row.timeLabel ?? formatRelativeTime(row.at, language, nowMs)}
                      </td>
                    )
                  }

                  if (column.id === "type") {
                    return (
                      <td key={column.id} className={cellClass}>
                        <span
                          className={cn(
                            "inline-block whitespace-nowrap text-[14px] font-medium tracking-normal",
                            resolveTransactionKindTone(kindConfig, row.kind),
                          )}
                        >
                          {kindLabel}
                        </span>
                      </td>
                    )
                  }

                  if (column.id === "for") {
                    return (
                      <td key={column.id} className={cellClass}>
                        {masked ? (
                          maskCell
                        ) : (
                          <TransactionTokenCell
                            row={row}
                            priceContext={priceContext}
                            reconcileToLiveUsd={reconcileTokenToLiveUsd}
                            compactAmount={compactAmounts}
                          />
                        )}
                      </td>
                    )
                  }

                  if (column.id === "usd") {
                    return (
                      <td key={column.id} className={cellClass}>
                        {masked ? (
                          maskCell
                        ) : (
                          <TransactionUsdCell
                            row={row}
                            priceContext={priceContext}
                            poolSymbols={poolSymbols}
                            reconcileToLiveUsd={reconcileTokenToLiveUsd}
                          />
                        )}
                      </td>
                    )
                  }

                  if (column.id === "token0" || column.id === "token1") {
                    return (
                      <td key={column.id} className={cellClass}>
                        {masked ? (
                          maskCell
                        ) : (
                          <TransactionPoolTokenCell
                            row={row}
                            leg={column.id}
                            token0Symbol={token0Symbol}
                            token1Symbol={token1Symbol}
                            priceContext={priceContext}
                          />
                        )}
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
                          {row.walletLabel ?? row.txHashShort}
                        </a>
                      ) : (
                        <span className="block w-full truncate whitespace-nowrap">
                          {row.walletLabel ?? row.txHashShort}
                        </span>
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

"use client"

import { useMemo, useState } from "react"
import { TablePager, useTablePagination } from "@/app/components/table-pager"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatDetailTokenAmount } from "@/app/lib/detail-page/transaction-display"
import { formatRelativeTime } from "@/app/lib/detail-page/transaction-history"
import type { LanguageCode } from "@/app/components/display-preferences"
import { PhoneFigureHeader, PhoneSubline, SortHeaderButton } from "@/app/components/market-table-primitives"
import {
  TABLE_BODY_ROW,
  TABLE_HEADER_ROW,
  TABLE_INDEX_BODY,
  TABLE_INDEX_COL,
  TABLE_INDEX_HEADER,
  TABLE_PHONE_FIGURE_CELL,
  tableAriaSort,
} from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"
import { SECTION_TITLE_CLASS, TABLE_CAPTION_CLASS, TABLE_CELL_CLASS } from "@/app/lib/ui/type-scale"

/** One holder in a market: an address and its aggregated position. */
export type TopHolder = {
  address: string
  /** Token amount (deposited, borrowed, collateral units); null for USD-only positions. */
  amount: number | null
  valueUsd: number
  /** Unix seconds of the holder's latest activity in this market. */
  lastActivityAt: number | null
  /** Loop positions: the position's leverage. */
  leverage?: number
}

export type TopHoldersVariant = "depositors" | "borrowers" | "collateral" | "loopers"

const COPY: Record<TopHoldersVariant, { title: string; share: string; amount: string; pager: string }> = {
  depositors: {
    title: "Top Depositors",
    pager: "Top Depositors pagination",
    share: "Share of deposits",
    amount: "Deposited",
  },
  borrowers: {
    title: "Top Borrowers",
    pager: "Top Borrowers pagination",
    share: "Share of borrows",
    amount: "Borrowed",
  },
  collateral: {
    title: "Top Addresses",
    pager: "Top Addresses pagination",
    share: "Share of collateral",
    amount: "Collateral value",
  },
  loopers: {
    title: "Top Loopers",
    pager: "Top Loopers pagination",
    share: "Share of deposits",
    amount: "Position size",
  },
}

/**
 * The columns each width shows (M12, 3 Dec 2026: at 390px the 640px-wide table was cut at "Collatera…"). The table
 * fills the detail page's main column: the whole screen below lg, then the column beside the 360px sidebar (535px at
 * 1024, 680px from 1152). Phones show the holder and the share, right-aligned, with the position's value as a muted
 * line under it (the M1 phone tables' pattern); sm and lg add # and the position; md and xl show every column. Each
 * `<col>` hides with its cells, so the widths left map to the columns left. No width scrolls or cuts a column.
 */
export const TOP_HOLDERS_COLUMNS = {
  holder: { col: "w-[18%] max-sm:w-[36%] sm:max-md:w-[22%] lg:max-xl:w-[22%]", hide: "" },
  share: { col: "w-[27%] max-sm:w-[64%] sm:max-md:w-[34%] lg:max-xl:w-[34%]", hide: "" },
  amount: { col: "w-[27%] sm:max-md:w-[36%] lg:max-xl:w-[36%]", hide: "max-sm:hidden" },
  /** Latest activity: only where every column fits whole (md's full-width column, xl's 680px one). */
  activity: { col: "w-[20%]", hide: "max-md:hidden lg:max-xl:hidden" },
} as const

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address
}

/** The holder's latest activity as a relative time in the viewer's language ("3d ago"), like the Activity table. */
function ago(seconds: number, nowMs: number, language: LanguageCode): string {
  return formatRelativeTime(new Date(seconds * 1000).toISOString(), language, nowMs)
}

/** The same precision as the Activity table's amounts ("163.10 DAI", "54.13 DAI"). */
function amountLabel(amount: number, valueUsd: number): string {
  // The holder's own value gives the token's price, so every row of the token shows the same decimals.
  return formatDetailTokenAmount(amount, amount > 0 ? valueUsd / amount : undefined)
}

/**
 * Top holders of a market (the Aave Pro "Top Depositors" table in Avana's style): each address's
 * share of the market with a bar, its position and its latest activity. Ten rows a page, with the tables' shared pager.
 */
export function TopHoldersSection({
  variant,
  holders,
  symbol,
  totalUsd,
  nowMs = Date.now(),
}: {
  variant: TopHoldersVariant
  holders: readonly TopHolder[]
  /** Token the amounts are in; omitted for USD-only positions. */
  symbol?: string
  /** The market's whole total when `holders` is a page of it (shares are of this total). */
  totalUsd?: number
  nowMs?: number
}) {
  const { t, language } = useTranslation()
  const { compact } = useCurrency()
  const copy = COPY[variant]
  const [ascending, setAscending] = useState(false)
  const total = useMemo(
    () => totalUsd ?? holders.reduce((sum, holder) => sum + Math.max(0, holder.valueUsd), 0),
    [holders, totalUsd],
  )
  const sorted = useMemo(
    () => [...holders].sort((a, b) => (ascending ? a.valueUsd - b.valueUsd : b.valueUsd - a.valueUsd)),
    [ascending, holders],
  )
  const { page, pageCount, pageItems: rows, pageStart, setPage } = useTablePagination(sorted)

  return (
    <section aria-label={t(copy.title)} className="space-y-6" data-testid={`top-holders-${variant}`}>
      <h2 className={SECTION_TITLE_CLASS}>
        {t(copy.title)}
      </h2>

      {holders.length === 0 ? (
        <div className="rounded-radius-md border border-dashed border-border px-6 py-10 text-center text-[14px] text-muted-foreground">
          {t("No positions in this market yet.")}
        </div>
      ) : (
        <div>
          {/* D7: the shared table size (15px text over 13px captions in 66px rows), figures on one line. */}
          <table className={cn("w-full table-fixed border-separate border-spacing-0", TABLE_CELL_CLASS)}>
            <colgroup>
              <col className={TABLE_INDEX_COL} />
              <col className={TOP_HOLDERS_COLUMNS.holder.col} />
              <col className={TOP_HOLDERS_COLUMNS.share.col} />
              <col className={cn(TOP_HOLDERS_COLUMNS.amount.col, TOP_HOLDERS_COLUMNS.amount.hide)} />
              <col className={cn(TOP_HOLDERS_COLUMNS.activity.col, TOP_HOLDERS_COLUMNS.activity.hide)} />
            </colgroup>
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={TABLE_INDEX_HEADER}>#</th>
                <th className="px-3 max-sm:rounded-l-lg max-sm:pl-5">{t("Holder")}</th>
                {/* Phones: "Share of … · Value", the value being the share's muted sub-line there; the strip ends here. */}
                <th
                  className={cn(TABLE_PHONE_FIGURE_CELL, "max-sm:rounded-r-lg")}
                  aria-sort={tableAriaSort(true, ascending ? "asc" : "desc")}
                >
                  <PhoneFigureHeader
                    primary={
                      <SortHeaderButton
                        label={t(copy.share)}
                        active
                        direction={ascending ? "asc" : "desc"}
                        onClick={() => setAscending((value) => !value)}
                        truncate
                      />
                    }
                    secondary={<span className="min-w-0 truncate">{t("Value")}</span>}
                  />
                </th>
                {/* sm and lg end the strip here, Latest activity being hidden there. */}
                <th className={cn(TOP_HOLDERS_COLUMNS.amount.hide, "sm:max-md:rounded-r-lg lg:max-xl:rounded-r-lg")}>
                  {t(copy.amount)}
                </th>
                <th className={cn("pr-5", TOP_HOLDERS_COLUMNS.activity.hide)}>{t("Latest activity")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((holder, index) => {
                const share = total > 0 ? (holder.valueUsd / total) * 100 : 0
                return (
                  <tr key={holder.address} className={cn(TABLE_BODY_ROW, "border-b border-border")}>
                    <td className={cn(TABLE_INDEX_BODY, "border-b border-border")}>{pageStart + index + 1}</td>
                    <td
                      className="whitespace-nowrap border-b border-border px-3 font-data text-foreground max-sm:pl-5"
                      title={holder.address}
                    >
                      {shortAddress(holder.address)}
                    </td>
                    <td className={cn("border-b border-border", TABLE_PHONE_FIGURE_CELL)}>
                      {/* Phones: the share alone, right-aligned (no bar), with the position's value under it. */}
                      <div className="flex items-center gap-3 pr-4 max-sm:justify-end max-sm:pr-0">
                        <div className="h-1.5 w-full max-w-[160px] overflow-hidden rounded-full bg-muted max-sm:hidden">
                          <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(2, share)}%` }} />
                        </div>
                        <span className="w-16 shrink-0 whitespace-nowrap font-data tabular-nums text-foreground max-sm:w-auto">
                          {share.toFixed(2)}%
                        </span>
                      </div>
                      <PhoneSubline>{compact(holder.valueUsd)}</PhoneSubline>
                    </td>
                    <td className={cn("border-b border-border", TOP_HOLDERS_COLUMNS.amount.hide)}>
                      {/* The amount over its USD value (muted), with a loop's leverage beside the value. */}
                      <div className="truncate whitespace-nowrap font-data tabular-nums text-foreground">
                        {holder.amount != null && symbol ? `${amountLabel(holder.amount, holder.valueUsd)} ${symbol}` : compact(holder.valueUsd)}
                      </div>
                      {(holder.amount != null && symbol) || holder.leverage != null ? (
                        <div className={cn(TABLE_CAPTION_CLASS, "flex items-center gap-2 whitespace-nowrap font-data tabular-nums")}>
                          {holder.amount != null && symbol ? <span>{compact(holder.valueUsd)}</span> : null}
                          {holder.leverage != null ? (
                            <span className="rounded-full bg-muted px-2 text-[12px] leading-5">{holder.leverage.toFixed(2)}x</span>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                    <td
                      className={cn("whitespace-nowrap border-b border-border pr-5 text-muted-foreground", TOP_HOLDERS_COLUMNS.activity.hide)}
                      suppressHydrationWarning
                    >
                      {holder.lastActivityAt != null ? ago(holder.lastActivityAt, nowMs, language) : "—"}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <TablePager page={page} pageCount={pageCount} onPageChange={setPage} label={t(copy.pager)} />
        </div>
      )}
    </section>
  )
}

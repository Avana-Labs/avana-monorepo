"use client"

import { useMemo, useState } from "react"
import { TablePager, useTablePagination } from "@/app/components/table-pager"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatDetailTokenAmount } from "@/app/lib/detail-page/transaction-display"
import { SortHeaderButton } from "@/app/components/market-table-primitives"
import {
  TABLE_HEADER_ROW,
  TABLE_INDEX_BODY,
  TABLE_INDEX_COL,
  TABLE_INDEX_HEADER,
  tableAriaSort,
} from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"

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
    share: "Share of loop TVL",
    amount: "Position size",
  },
}

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address
}

function ago(seconds: number, nowMs: number): string {
  const diff = Math.max(0, Math.round(nowMs / 1000 - seconds))
  const unit = (value: number, name: string) => `${value} ${name}${value === 1 ? "" : "s"} ago`
  if (diff < 3600) return unit(Math.max(1, Math.round(diff / 60)), "min")
  if (diff < 86_400) return unit(Math.round(diff / 3600), "hour")
  if (diff < 7 * 86_400) return unit(Math.round(diff / 86_400), "day")
  if (diff < 30 * 86_400) return unit(Math.round(diff / (7 * 86_400)), "week")
  return unit(Math.round(diff / (30 * 86_400)), "month")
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
  const { t } = useTranslation()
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
      <h2 className="text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
        {t(copy.title)}
      </h2>

      {holders.length === 0 ? (
        <div className="rounded-radius-md border border-dashed border-border px-6 py-10 text-center text-[14px] text-muted-foreground">
          {t("No positions in this market yet.")}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0 text-[14px]">
            <colgroup>
              <col className={TABLE_INDEX_COL} />
              <col className="w-[18%]" />
              <col className="w-[27%]" />
              <col className="w-[27%]" />
              <col className="w-[20%]" />
            </colgroup>
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={TABLE_INDEX_HEADER}>#</th>
                <th className="px-3 max-sm:rounded-l-lg max-sm:pl-5">{t("Holder")}</th>
                <th aria-sort={tableAriaSort(true, ascending ? "asc" : "desc")}>
                  <SortHeaderButton
                    label={t(copy.share)}
                    active
                    direction={ascending ? "asc" : "desc"}
                    onClick={() => setAscending((value) => !value)}
                  />
                </th>
                <th>{t(copy.amount)}</th>
                <th className="pr-5">{t("Latest activity")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((holder, index) => {
                const share = total > 0 ? (holder.valueUsd / total) * 100 : 0
                return (
                  <tr key={holder.address} className="h-12 border-b border-border">
                    <td className={cn(TABLE_INDEX_BODY, "border-b border-border text-[14px]")}>{pageStart + index + 1}</td>
                    <td
                      className="border-b border-border px-3 font-data text-foreground max-sm:pl-5"
                      title={holder.address}
                    >
                      {shortAddress(holder.address)}
                    </td>
                    <td className="border-b border-border">
                      <div className="flex items-center gap-3 pr-4">
                        <div className="h-1.5 w-full max-w-[160px] overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(2, share)}%` }} />
                        </div>
                        <span className="w-14 shrink-0 font-data tabular-nums text-foreground">{share.toFixed(2)}%</span>
                      </div>
                    </td>
                    <td className="border-b border-border">
                      <span className="font-data tabular-nums text-foreground">
                        {holder.amount != null && symbol ? `${amountLabel(holder.amount, holder.valueUsd)} ${symbol}` : compact(holder.valueUsd)}
                      </span>
                      {holder.amount != null && symbol ? (
                        <span className="ml-2 font-data tabular-nums text-muted-foreground">{compact(holder.valueUsd)}</span>
                      ) : null}
                      {holder.leverage != null ? (
                        <span className="ml-2 rounded-full bg-muted px-2 py-0.5 font-data text-[12px] text-muted-foreground">
                          {holder.leverage.toFixed(2)}x
                        </span>
                      ) : null}
                    </td>
                    <td className="border-b border-border pr-5 text-muted-foreground" suppressHydrationWarning>
                      {holder.lastActivityAt != null ? ago(holder.lastActivityAt, nowMs) : "—"}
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

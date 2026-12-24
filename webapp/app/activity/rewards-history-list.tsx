"use client"

import { useEffect, useMemo } from "react"
import { usePaginatedQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { TablePager, useTablePagination } from "@/app/components/table-pager"
import { formatBpsValue, formatDate, formatDisplayDate, formatPointsValue } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { getLocalAssetIcon, localIconSrc } from "@/app/lib/local-asset-icons"
import { rewardsHistoryLabel, type RewardsHistoryRow } from "@/app/lib/rewards/history-rows"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** The day a row falls on: its key and heading ("Today", "Yesterday", else "Dec 18, 2026"), as the Activity feed's. */
function dayGroup(at: number, t: (key: string) => string, nowMs: number = Date.now()) {
  const day = new Date(at)
  const key = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  const label = same(day, new Date(nowMs))
    ? t("Today")
    : same(day, new Date(nowMs - 86_400_000))
      ? t("Yesterday")
      : formatDate(day, { month: "short", day: "numeric", year: "numeric" })
  return { key, label }
}

/**
 * The Activity page's Rewards tab: the wallet's AVA history (it was the Rewards page's History tab, Josue 22 Dec) in the
 * Activity feed's rows: the day in a left column, then the Avana mark, what the AVA was for over its time, and the
 * amount, twenty a page with the same pager.
 */
export function RewardsHistoryList({ wallet, pageSize }: { wallet: string; pageSize: number }) {
  const { t } = useTranslation()
  const { results, status, loadMore } = usePaginatedQuery(api.wallet.rewards.history, { wallet }, { initialNumItems: 50 })
  const rows = results as RewardsHistoryRow[]
  const pagination = useTablePagination(rows, pageSize)
  const canLoadMore = status === "CanLoadMore"
  const onLastPage = pagination.page >= pagination.pageCount - 1
  // Reaching the last page reads the next one, as the Activity feed does.
  useEffect(() => {
    if (onLastPage && canLoadMore) loadMore(50)
  }, [canLoadMore, loadMore, onLastPage])

  const groups = useMemo(() => {
    const out: { key: string; label: string; items: RewardsHistoryRow[] }[] = []
    for (const row of pagination.pageItems) {
      const day = dayGroup(row.at, t)
      const last = out.at(-1)
      if (last?.key === day.key) last.items.push(row)
      else out.push({ ...day, items: [row] })
    }
    return out
  }, [pagination.pageItems, t])

  if (status === "LoadingFirstPage") {
    return (
      <ul aria-hidden className="divide-y divide-border">
        {[0, 1, 2, 3].map((index) => (
          <li key={index} className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-3">
            <Skeleton className="size-8 shrink-0 rounded-full" />
            <div className="min-w-0 space-y-1.5">
              <Skeleton className="h-3.5 w-28 rounded-xs" />
              <Skeleton className="h-3 w-12 rounded-xs" />
            </div>
            <Skeleton className="h-3.5 w-14 rounded-xs" />
          </li>
        ))}
      </ul>
    )
  }
  if (rows.length === 0) {
    return <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{t("No AVA yet.")}</p>
  }

  return (
    <div className="min-w-0" data-testid="rewards-history-list">
      {groups.map((group) => (
        <div
          key={group.key}
          className="border-b border-border last:border-b-0 md:grid md:grid-cols-[148px_minmax(0,1fr)] md:items-start"
        >
          <h3 className="px-3 pb-1 pt-4 text-[13px] font-medium text-muted-foreground md:px-[18px] md:pt-[18px]">
            {group.label}
          </h3>
          <ul aria-label={group.label} className="divide-y divide-border">
            {group.items.map((row) => {
              const redemption = row.kind === "redemption"
              const detail =
                redemption && row.bps
                  ? t("{bps} bps off until {date}")
                      .replace("{bps}", formatBpsValue(row.bps))
                      .replace("{date}", formatDisplayDate(row.endsAt ?? row.at))
                  : null
              return (
                <li
                  key={`${row.kind}:${row.key}:${row.at}`}
                  data-testid="rewards-history-row"
                  className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-3"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local icon already at its size */}
                  <img
                    src={localIconSrc(getLocalAssetIcon("AVA"))}
                    alt=""
                    width={32}
                    height={32}
                    className="size-8 shrink-0 object-contain"
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <div className="truncate text-[14px] leading-5 text-foreground">{rewardsHistoryLabel(row, t)}</div>
                    <div className="truncate text-[12.5px] leading-4 text-muted-foreground">
                      {formatDate(new Date(row.at), { hour: "numeric", minute: "2-digit" })}
                      {detail ? ` · ${detail}` : null}
                    </div>
                  </div>
                  <span
                    className={cn(
                      "whitespace-nowrap font-data text-[14px] tabular-nums",
                      redemption ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    {redemption ? "−" : "+"}
                    {formatPointsValue(row.points)} AVA
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      <TablePager
        variant="numbered"
        page={pagination.page}
        pageCount={pagination.pageCount}
        onPageChange={pagination.setPage}
        label={t("Activity pages")}
        rangeLabel={t("{from}–{to} of {total}")
          .replace("{from}", String(pagination.pageStart + 1))
          .replace("{to}", String(pagination.pageStart + pagination.pageItems.length))
          .replace("{total}", canLoadMore ? `${rows.length}+` : String(rows.length))}
        className="border-t border-border px-[18px] py-3"
      />
    </div>
  )
}

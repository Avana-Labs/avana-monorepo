"use client"

import { replaceAddress } from "@/app/lib/navigation/replace-address"
import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { CalendarDays, ListFilter } from "lucide-react"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import {
  activityRowTitle,
  inferActivityTokenSymbol,
  inferActivityTokenSymbols,
  kindLabel,
  RecentActivity,
} from "@/app/dashboard/recent-activity"
import { useSessionActivityRows } from "@/app/lib/activity/use-session-activity-rows"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio/types"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { MarketFiltersEmptyState, PageSearch } from "@/app/lib/ui/market-filters"
import type { FilterableItem } from "@/app/lib/markets/filters"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useRewardsWallet } from "@/app/lib/rewards/use-rewards-wallet"
import { useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"
import { RECEIPT_FROM_ACTIVITY } from "@/app/activity/[hash]/receipt-page-layout"
import { ActivityChoiceMenu } from "./activity-choice-menu"
import { RewardsHistoryList } from "./rewards-history-list"

/** The tab's rows a page. */
export const ACTIVITY_PAGE_ROWS = 20

export type ActivityFilterId = "all" | "swap" | "lend" | "borrow" | "loop" | "umbrella" | "rewards"
const ACTIVITY_FILTER_IDS: readonly ActivityFilterId[] = ["all", "swap", "lend", "borrow", "loop", "umbrella", "rewards"]

const LOOP_KINDS: ReadonlySet<string> = new Set(["loop", "deleverage", "closeLoop", "close"])

const UMBRELLA_KINDS: ReadonlySet<string> = new Set(["stake", "unstake", "startCooldown"])

export function activityRowMatches(filter: ActivityFilterId, row: Pick<PortfolioActivityRow, "product" | "kind">): boolean {
  if (filter === "all") return true
  const loop = LOOP_KINDS.has(row.kind)
  const umbrella = UMBRELLA_KINDS.has(row.kind) || (row.kind === "claim" && row.product === "lend")
  if (filter === "loop") return loop
  if (filter === "umbrella") return umbrella
  if (umbrella) return false
  if (filter === "borrow") return !loop && row.kind !== "grant" && (row.product === "borrow" || row.product === "pool")
  return row.product === filter
}

export type ActivityPeriodId = "all" | "day" | "week" | "month"

const PERIOD_DAYS: Record<Exclude<ActivityPeriodId, "all">, number> = { day: 1, week: 7, month: 30 }

/** When a period starts, counted back from now; undefined for all time. */
export function periodStartMs(period: ActivityPeriodId, nowMs = Date.now()): number | undefined {
  return period === "all" ? undefined : nowMs - PERIOD_DAYS[period] * 86_400_000
}

export function activityRowInPeriod(row: Pick<PortfolioActivityRow, "at">, sinceMs: number | undefined): boolean {
  if (sinceMs === undefined) return true
  const at = Date.parse(row.at)
  return Number.isFinite(at) && at >= sinceMs
}

function rowSymbols(row: PortfolioActivityRow): string[] {
  return inferActivityTokenSymbols(row) ?? [inferActivityTokenSymbol(row)]
}

export function activityFilterItem(row: PortfolioActivityRow): FilterableItem {
  return {
    chains: [],
    hub: "",
    markets: [kindLabel(row)],
    assets: rowSymbols(row).map((symbol) => symbol.toUpperCase()),
  }
}

export function activityRowSearchMatches(row: PortfolioActivityRow, query: string): boolean {
  // "eth/gho" finds "WETH / GHO": a slash matches with or without spaces round it.
  const slash = (text: string) => text.replace(/\s*\/\s*/g, "/")
  const q = slash(query.trim().toLowerCase())
  if (!q) return true
  return slash([activityRowTitle(row, (key) => key), row.primaryLabel, row.secondaryLabel, ...(row.kind === "grant" ? [] : rowSymbols(row))].join(" ").toLowerCase()).includes(q)
}

const NO_ROWS: readonly PortfolioActivityRow[] = []

function ConnectToSeeActivity({ note = "Connect a wallet to see your activity." }: { note?: string }) {
  const { t } = useTranslation()
  const cta = useTransactAccessCta()
  return (
    <div className="flex flex-col items-center gap-4 px-4 py-10 text-center" data-testid="activity-connect">
      <p className="mb-0 text-[13px] text-muted-foreground">{t(note)}</p>
      <Link href={cta.href} onClick={cta.onClick} className={primaryCtaClass({ size: "compact", className: "px-5" })}>
        {t(cta.label ?? "Get Started")}
      </Link>
    </div>
  )
}

/** The Portfolio's Activity tab: every transaction the wallet made, by product, with filters and a search. */
export function ActivityTab() {
  const { t } = useTranslation()
  const { rows, walletId, loading } = useSessionActivityRows()
  // No wallet on a network: the app's connect step, never "No recent activity.".
  const guest = useTransactAccess() === "guest"
  const rewardsWallet = useRewardsWallet()
  // The address can open a filter (/portfolio?tab=activity&filter=rewards); a tap keeps the address in step without a
  // server round trip. `tab` is the Portfolio's own.
  const searchParams = useSearchParams()
  const [tab, setTabState] = useState<ActivityFilterId>(
    () => ACTIVITY_FILTER_IDS.find((id) => id === searchParams.get("filter")) ?? "all",
  )
  const setTab = useCallback((next: ActivityFilterId) => {
    setTabState(next)
    const url = new URL(window.location.href)
    if (next === "all") url.searchParams.delete("filter")
    else url.searchParams.set("filter", next)
    replaceAddress(url)
  }, [])
  const [period, setPeriod] = useState<ActivityPeriodId>("all")
  const [search, setSearch] = useState("")
  const [feedRows, setFeedRows] = useState<readonly PortfolioActivityRow[]>(NO_ROWS)
  const onFeedRows = useCallback((next: readonly PortfolioActivityRow[]) => setFeedRows(next), [])

  // Held per pick, so the feed's filter stays the same object between renders.
  const since = useMemo(() => periodStartMs(period), [period])
  const narrowed = tab !== "all" || period !== "all" || search.trim() !== ""
  const rowFilter = useMemo(
    () =>
      narrowed
        ? (row: PortfolioActivityRow) =>
            activityRowMatches(tab, row) && activityRowInPeriod(row, since) && activityRowSearchMatches(row, search)
        : undefined,
    [narrowed, search, since, tab],
  )

  const types: { id: ActivityFilterId; label: string }[] = [
    { id: "all", label: t("All types") },
    { id: "swap", label: t("Swap") },
    { id: "lend", label: t("Earn") },
    { id: "borrow", label: t("Borrow") },
    { id: "loop", label: t("Leverage") },
    { id: "umbrella", label: t("Umbrella") },
    { id: "rewards", label: t("Rewards") },
  ]
  const periods: { id: ActivityPeriodId; label: string }[] = [
    { id: "all", label: t("All time") },
    { id: "day", label: t("24 hours") },
    { id: "week", label: t("7 days") },
    { id: "month", label: t("30 days") },
  ]

  return (
    <section aria-label={t("Activity")} data-testid="activity-page" className="flex flex-col gap-6">
      {/* One row, as a wallet's history reads elsewhere: the type and the time on the left, the search on the right. */}
      <div className="flex flex-wrap items-center gap-2" data-testid="activity-filters">
        <ActivityChoiceMenu
          icon={<ListFilter className="size-3.5" />}
          label={t("Type")}
          value={tab}
          choices={types}
          onChange={setTab}
        />
        <ActivityChoiceMenu
          icon={<CalendarDays className="size-3.5" />}
          label={t("Time")}
          value={period}
          choices={periods}
          onChange={setPeriod}
        />
        {tab === "rewards" ? null : (
          <PageSearch
            value={search}
            onChange={setSearch}
            placeholder={t("Search activity")}
            className="w-full min-w-0 max-sm:order-first sm:ms-auto sm:w-[260px] xl:w-[300px]"
          />
        )}
      </div>
      {tab === "rewards" ? (
        <div className="overflow-hidden rounded-radius-md border border-border">
          {!rewardsWallet ? (
            <ConnectToSeeActivity note="Connect a wallet to see your AVA history." />
          ) : hasConvexClient ? (
            <RewardsHistoryList wallet={rewardsWallet} pageSize={ACTIVITY_PAGE_ROWS} sinceMs={since} />
          ) : (
            <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{t("Not available")}</p>
          )}
        </div>
      ) : (
        <>
        <div className="min-w-0">
          <RecentActivity
            rows={rows}
            loading={loading}
            walletId={walletId}
            pageSize={ACTIVITY_PAGE_ROWS}
            filter={rowFilter}
            groupByDate
            table
            onFeedRows={onFeedRows}
            receiptFrom={RECEIPT_FROM_ACTIVITY}
            emptyState={
              feedRows.length > 0 ? (
                <MarketFiltersEmptyState
                  message={t("No activity matches these filters.")}
                  onClear={() => {
                    setPeriod("all")
                    setSearch("")
                    setTab("all")
                  }}
                />
              ) : guest ? (
                <ConnectToSeeActivity />
              ) : (
                <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{t("No recent activity.")}</p>
              )
            }
          />
        </div>
        </>
      )}
    </section>
  )
}

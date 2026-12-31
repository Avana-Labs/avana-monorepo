"use client"

import { replaceAddress } from "@/app/lib/navigation/replace-address"
import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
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
import { MarketFiltersBar, MarketFiltersEmptyState } from "@/app/lib/ui/market-filters"
import {
  buildAssetOptions,
  EMPTY_MARKET_FILTERS,
  matchesMarketFilters,
  type FilterableItem,
  type FilterOption,
  type MarketFilterState,
} from "@/app/lib/markets/filters"
import { PAGE_TITLE_CLASS, TAB_CLASS, TAB_LIST_CLASS } from "@/app/lib/ui/type-scale"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useRewardsWallet } from "@/app/lib/rewards/use-rewards-wallet"
import { useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"
import { cn } from "@/lib/utils"
import { RECEIPT_FROM_ACTIVITY } from "./[hash]/receipt-page-layout"
import { RewardsHistoryList } from "./rewards-history-list"

/** The full page's rows a page. */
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

export function ActivityPageClient() {
  const { t } = useTranslation()
  const { rows, walletId, loading } = useSessionActivityRows()
  // No wallet on a network: the app's connect step, never "No recent activity.".
  const guest = useTransactAccess() === "guest"
  const rewardsWallet = useRewardsWallet()
  // The address can open a tab (/activity?tab=rewards); a tap keeps the address in step without a server round trip.
  const searchParams = useSearchParams()
  const [tab, setTabState] = useState<ActivityFilterId>(
    () => ACTIVITY_FILTER_IDS.find((id) => id === searchParams.get("tab")) ?? "all",
  )
  const setTab = useCallback((next: ActivityFilterId) => {
    setTabState(next)
    const url = new URL(window.location.href)
    if (next === "all") url.searchParams.delete("tab")
    else url.searchParams.set("tab", next)
    replaceAddress(url)
  }, [])
  const [filters, setFilters] = useState<MarketFilterState>(EMPTY_MARKET_FILTERS)
  const [search, setSearch] = useState("")
  const [feedRows, setFeedRows] = useState<readonly PortfolioActivityRow[]>(NO_ROWS)
  const onFeedRows = useCallback((next: readonly PortfolioActivityRow[]) => setFeedRows(next), [])

  const tabRows = useMemo(() => feedRows.filter((row) => activityRowMatches(tab, row)), [feedRows, tab])
  const filterItems = useMemo(() => tabRows.map(activityFilterItem), [tabRows])
  const actionOptions = useMemo<FilterOption[]>(() => {
    const labels = [...new Set(tabRows.map((row) => kindLabel(row)))].sort((a, b) => a.localeCompare(b, "en"))
    return labels.map((label) => ({ id: label, label }))
  }, [tabRows])
  const assetOptions = useMemo(
    () => buildAssetOptions(tabRows.flatMap((row) => rowSymbols(row).map((symbol) => ({ symbol })))),
    [tabRows],
  )

  const narrowed = tab !== "all" || search.trim() !== "" || filters.markets.length > 0 || filters.assets.length > 0
  const rowFilter = useMemo(
    () =>
      narrowed
        ? (row: PortfolioActivityRow) =>
            activityRowMatches(tab, row) &&
            matchesMarketFilters(activityFilterItem(row), filters) &&
            activityRowSearchMatches(row, search)
        : undefined,
    [filters, narrowed, search, tab],
  )

  const tabs: { id: ActivityFilterId; label: string }[] = [
    { id: "all", label: t("All") },
    { id: "swap", label: t("Swap") },
    { id: "lend", label: t("Earn") },
    { id: "borrow", label: t("Borrow") },
    { id: "loop", label: t("Leverage") },
    { id: "umbrella", label: t("Umbrella") },
    { id: "rewards", label: t("Rewards") },
  ]

  return (
    <section aria-labelledby="activity-page-title" data-testid="activity-page" className="flex flex-col gap-6">
      <div>
        <h1 id="activity-page-title" className={cn(PAGE_TITLE_CLASS, "mb-6")}>
          {t("Activity")}
        </h1>
        <UnderlineTabStrip
          items={tabs}
          value={tab}
          onChange={setTab}
          ariaLabel={t("Activity filters")}
          listClassName={cn(TAB_LIST_CLASS, "max-sm:px-0")}
          tabClassName={TAB_CLASS}
        />
      </div>
      {tab === "rewards" ? (
        <div className="overflow-hidden rounded-radius-md border border-border">
          {!rewardsWallet ? (
            <ConnectToSeeActivity note="Connect a wallet to see your AVA history." />
          ) : hasConvexClient ? (
            <RewardsHistoryList wallet={rewardsWallet} pageSize={ACTIVITY_PAGE_ROWS} />
          ) : (
            <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{t("Not available")}</p>
          )}
        </div>
      ) : (
        <>
        <MarketFiltersBar
          items={filterItems}
          value={filters}
          onChange={setFilters}
          marketOptions={actionOptions}
          assetOptions={assetOptions}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder={t("Search activity")}
          showChains={false}
          marketsTitle="Actions"
          sheetFacets="all"
        />
        <div className="overflow-hidden rounded-radius-md border border-border">
          <RecentActivity
            rows={rows}
            loading={loading}
            walletId={walletId}
            pageSize={ACTIVITY_PAGE_ROWS}
            filter={rowFilter}
            groupByDate
            onFeedRows={onFeedRows}
            receiptFrom={RECEIPT_FROM_ACTIVITY}
            emptyState={
              feedRows.length > 0 ? (
                <MarketFiltersEmptyState
                  message={t("No activity matches these filters.")}
                  onClear={() => {
                    setFilters(EMPTY_MARKET_FILTERS)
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

"use client"

import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import * as React from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ChevronDown, Search } from "@/app/components/icons"
import { TokenIcon } from "@/app/components/token-icon"
import { HowItWorks } from "@/app/components/how-it-works"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { CHAIN_OPTIONS, chainFilterId } from "@/app/lib/markets/filters"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { loopFeeModeLabel } from "@/app/lib/loop-system/detail"
import { LOOP_CATEGORIES, type LoopCategory } from "@/app/lib/loop-system/categories"
import type { LoopPageData } from "@/app/lib/loop-system/types"
import { RevealSentinel, useProgressiveReveal } from "@/app/lib/ui/use-progressive-reveal"
import { cn } from "@/lib/utils"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { MorphPart, morphIcon, useMorphSource } from "@/app/components/morph"
import { CapacityFilled } from "@/app/components/capacity-filled"
import { formatLtvPct } from "@/app/lib/borrow-market-rows"

type LoopRow = LoopPageData["rows"][number]
type LoopTab = "all" | LoopCategory
type LoopSortKey = "protocol" | "asset" | "leverage" | "apy" | "borrowApy" | "swapFeeApr" | "collateralFactor" | "capacityFilled"

const isLoopCategory = (value: string): value is LoopCategory =>
  LOOP_CATEGORIES.some((category) => category.id === value)

type Translate = (key: string) => string

/** Literal keys, so the locale tests cover every tab and category label. */
function loopCategoryLabel(t: Translate, category: LoopCategory) {
  switch (category) {
    case "stable":
      return t("Stable Loops")
    case "blue-chip":
      return t("Blue-chip Loops")
    default:
      return t("Smart Loops")
  }
}

export function isNegativeLoopApy(apy?: string) {
  if (!apy) return false
  const value = Number.parseFloat(apy.replace(/[^0-9.-]/g, ""))
  return Number.isFinite(value) && value < 0
}

const numeric = (value?: string) => {
  if (!value) return Number.NEGATIVE_INFINITY
  const parsed = Number.parseFloat(value.replace(/[^0-9.-]/g, ""))
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
}

function searchTextOf(row: LoopRow) {
  return [row.protocol, row.asset, row.assetName, row.token0Symbol, row.token1Symbol].join(" ").toLowerCase()
}

type ExploreLoopsMarketsTableProps = {
  rows: LoopPageData["rows"]
  pageSize: LoopPageData["pageSize"]
  /** The Featured carousel above carries "How it works"; the table shows it only without one. */
  showHowItWorks?: boolean
}

/**
 * The Loop markets: one table under category tabs (All, Stable, Blue-chip, Smart), with search and a chain filter on
 * the right. Each row links to the market's page, where the user loops.
 */
export function ExploreLoopsMarketsTable({ pageSize, rows, showHowItWorks = true }: ExploreLoopsMarketsTableProps) {
  const { t } = useTranslation()
  const searchParams = useSearchParams()
  // Deep links can preselect a tab via ?category=.
  const categoryParam = searchParams?.get("category") ?? ""
  const [tab, setTab] = React.useState<LoopTab>(isLoopCategory(categoryParam) ? categoryParam : "all")
  React.useEffect(() => {
    if (isLoopCategory(categoryParam)) setTab(categoryParam)
  }, [categoryParam])
  const [search, setSearch] = React.useState("")
  const [chain, setChain] = React.useState("all")
  const [sortKey, setSortKey] = React.useState<LoopSortKey>("apy")
  const [sortDirection, setSortDirection] = React.useState<"asc" | "desc">("desc")
  const query = search.trim().toLowerCase()

  const chainOptions = React.useMemo(() => {
    const present = new Set(rows.map((row) => chainFilterId(row.chainId)).filter(Boolean))
    return CHAIN_OPTIONS.filter((option) => present.has(option.id))
  }, [rows])
  const tabs = React.useMemo(
    () =>
      (["all", ...LOOP_CATEGORIES.map((category) => category.id)] as LoopTab[]).filter(
        (id) => id === "all" || rows.some((row) => row.category === id),
      ),
    [rows],
  )

  const filteredRows = React.useMemo(
    () =>
      rows.filter(
        (row) =>
          (tab === "all" || row.category === tab) &&
          (chain === "all" || chainFilterId(row.chainId) === chain) &&
          (query.length === 0 || searchTextOf(row).includes(query)),
      ),
    [chain, query, rows, tab],
  )

  const sortedRows = React.useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1
    return [...filteredRows].sort((a, b) => {
      switch (sortKey) {
        case "protocol":
          return a.protocol.localeCompare(b.protocol) * direction
        case "asset":
          return a.asset.localeCompare(b.asset) * direction
        case "leverage":
          return (numeric(a.partnerRewards) - numeric(b.partnerRewards)) * direction
        case "borrowApy":
          return (numeric(a.borrowApy) - numeric(b.borrowApy)) * direction
        case "swapFeeApr":
          return (numeric(a.swapFeeApr) - numeric(b.swapFeeApr)) * direction
        case "collateralFactor":
          return ((a.collateralFactor ?? -1) - (b.collateralFactor ?? -1)) * direction
        case "capacityFilled":
          return ((a.capacityFilledPct ?? -1) - (b.capacityFilledPct ?? -1)) * direction
        case "apy":
        default:
          return (numeric(a.apy) - numeric(b.apy)) * direction
      }
    })
  }, [filteredRows, sortDirection, sortKey])

  const { visibleCount, hasMore, isRevealing, sentinelRef } = useProgressiveReveal({
    total: sortedRows.length,
    chunkSize: Math.max(1, pageSize || 12),
    resetKey: `${tab}|${chain}|${query}|${sortKey}|${sortDirection}`,
  })
  const visibleRows = sortedRows.slice(0, visibleCount)

  const toggleSort = (key: LoopSortKey) => {
    if (key === sortKey) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"))
      return
    }
    setSortKey(key)
    setSortDirection(key === "protocol" || key === "asset" ? "asc" : "desc")
  }
  const header = (key: LoopSortKey, label: string, className?: string) => (
    <th
      className={cn("h-11 px-3 font-normal", className)}
      aria-sort={sortKey === key ? (sortDirection === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() => toggleSort(key)}
        className={cn(
          "inline-flex items-center gap-1 whitespace-nowrap transition-colors hover:text-foreground",
          sortKey === key && "text-foreground",
        )}
      >
        {label}
        {sortKey === key ? (
          <span aria-hidden className="text-[11px]">
            {sortDirection === "asc" ? "↑" : "↓"}
          </span>
        ) : null}
      </button>
    </th>
  )

  return (
    <section id="markets" className="mt-10 scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={t("Loop categories")}>
          {tabs.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "whitespace-nowrap rounded-full px-3.5 py-1.5 text-[15px] transition-colors",
                tab === id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {id === "all" ? t("All") : loopCategoryLabel(t, id)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {showHowItWorks ? <HowItWorks topic="loop" className="hidden md:inline-flex" /> : null}
          <label className="relative flex h-9 items-center">
            <span className="sr-only">{t("Search loops")}</span>
            <Search aria-hidden className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("Search loops")}
              className="h-9 w-[150px] rounded-full border border-border bg-transparent pl-9 pr-3 text-[14px] outline-none placeholder:text-muted-foreground focus:border-foreground/40 sm:w-[200px]"
            />
          </label>
          {chainOptions.length > 1 ? (
            <label className="relative flex h-9 items-center">
              <span className="sr-only">{t("Filter by chain")}</span>
              <select
                value={chain}
                onChange={(event) => setChain(event.target.value)}
                className="h-9 appearance-none rounded-full border border-border bg-transparent pl-3.5 pr-8 text-[14px] text-foreground outline-none"
              >
                <option value="all">{t("All chains")}</option>
                {chainOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden className="pointer-events-none absolute right-3 size-4 text-muted-foreground" />
            </label>
          ) : null}
        </div>
      </div>

      <div className="mt-5 min-h-[60svh]">
        {sortedRows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-[14px] text-muted-foreground">
            {t("No loops match these filters.")}
            <button
              type="button"
              className="rounded-full border border-border px-3 py-1 text-foreground"
              onClick={() => {
                setTab("all")
                setChain("all")
                setSearch("")
              }}
            >
              {t("Clear filters")}
            </button>
          </div>
        ) : (
          <table className="w-full table-fixed border-collapse text-[15px]">
            <colgroup>
              <col className="hidden w-12 sm:table-column" />
              {/* Collateral and Debt keep fixed widths side by side; the figure columns share the rest. */}
              <col className="w-[52%] sm:w-[34%] lg:w-[30%]" />
              <col className="w-[100px] sm:w-[140px]" />
              <col />
              <col />
              <col className="hidden md:table-column" />
              <col className="hidden lg:table-column" />
              <col className="hidden xl:table-column" />
              <col className="hidden xl:table-column" />
            </colgroup>
            <thead>
              <tr className="rounded-lg bg-table-header text-left text-[14px] text-muted-foreground">
                <th className="hidden h-11 rounded-l-lg pl-4 pr-2 font-normal sm:table-cell">#</th>
                {header("protocol", t("Collateral"), "rounded-l-lg sm:rounded-none")}
                {header("asset", t("Debt"))}
                {header("leverage", t("Leverage"), "text-right")}
                {header("apy", t("Net APY"), "text-right max-md:rounded-r-lg")}
                {header("borrowApy", t("Borrow APY"), "hidden text-right md:table-cell max-lg:rounded-r-lg")}
                {header("swapFeeApr", t("Swap fee APR"), "hidden pr-4 text-right lg:table-cell lg:rounded-r-lg xl:rounded-none")}
                {header("collateralFactor", t("CF"), "hidden text-right xl:table-cell")}
                {header("capacityFilled", t("Capacity Filled"), "hidden rounded-r-lg pr-4 xl:table-cell")}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, index) => (
                <LoopTableRow key={row.href} row={row} index={index} />
              ))}
            </tbody>
          </table>
        )}
      </div>

      {hasMore ? (
        <RevealSentinel
          sentinelRef={sentinelRef}
          active={isRevealing}
          className="mt-6 flex items-center justify-center py-8"
        />
      ) : null}
    </section>
  )
}

/** One market: every cell links to its page, so the whole row is the link. */
const LoopTableRow = React.memo(function LoopTableRow({ row, index }: { row: LoopRow; index: number }) {
  const { t } = useTranslation()
  const subline = row.category ? loopCategoryLabel(t, row.category) : loopFeeModeLabel(row.fee, t)
  const morph = useMorphSource({
    href: row.href,
    // The detail hero's own title, so the hero-first loading state already shows the final text.
    title: translateLoopMarketTitle(t, row.protocol, row.asset),
    icons: [morphIcon(row.token0Symbol), morphIcon(row.token1Symbol)],
  })
  const cell = (children: React.ReactNode, className?: string, label?: string) => (
    <Link
      href={row.href}
      prefetch={false}
      transitionTypes={[NAV_FORWARD]}
      {...morph.handlers}
      tabIndex={label ? 0 : -1}
      aria-label={label}
      className={cn("flex h-[66px] items-center px-3", className)}
    >
      {children}
    </Link>
  )
  const negative = isNegativeLoopApy(row.apy)
  return (
    <MorphPart morphKey={morph.morphKey} part="surface" on={morph.on}>
    <tr className="group cursor-pointer transition-colors hover:bg-muted/40">
      <td className="hidden p-0 text-muted-foreground sm:table-cell">{cell(index + 1, "pl-4 pr-2")}</td>
      <td className="p-0">
        {cell(
          <span className="flex min-w-0 items-center gap-3">
            <span className="flex shrink-0 items-center">
              <MorphPart morphKey={morph.morphKey} part="icon" on={morph.on}>
                <TokenIcon symbol={row.token0Symbol} size="md" eager={index < 4} />
              </MorphPart>
              <MorphPart morphKey={morph.morphKey} part="icon-2" on={morph.on}>
                <TokenIcon
                  symbol={row.token1Symbol}
                  size="md"
                  eager={index < 4}
                  className="-ml-2 ring-2 ring-background"
                />
              </MorphPart>
            </span>
            <span className="min-w-0">
              <MorphPart morphKey={morph.morphKey} part="title" on={morph.on}>
                <span className="block truncate text-foreground">{row.protocol}</span>
              </MorphPart>
              <span className="block truncate text-[13px] text-muted-foreground">{subline}</span>
            </span>
          </span>,
          undefined,
          `${row.protocol} · ${formatTokenDisplaySymbol(row.asset)}`,
        )}
      </td>
      <td className="p-0">
        {cell(
          <span className="flex min-w-0 items-center gap-2">
            <TokenIcon symbol={row.asset} size="md" eager={index < 4} />
            <span className="truncate text-foreground">{formatTokenDisplaySymbol(row.asset)}</span>
          </span>,
        )}
      </td>
      <td className="p-0 text-right tabular-nums">{cell(row.partnerRewards ?? "—", "justify-end")}</td>
      <td className="p-0 text-right tabular-nums">
        {cell(
          <span className={negative ? "text-destructive" : "text-foreground"}>{row.apy ?? "—"}</span>,
          "justify-end",
        )}
      </td>
      <td className="hidden p-0 text-right tabular-nums md:table-cell">{cell(row.borrowApy ?? "—", "justify-end")}</td>
      <td className="hidden p-0 text-right tabular-nums lg:table-cell">
        {cell(row.swapFeeApr ?? "—", "justify-end pr-4")}
      </td>
      <td className="hidden p-0 text-right tabular-nums xl:table-cell">
        {cell(row.collateralFactor != null ? formatLtvPct(row.collateralFactor * 100) : "—", "justify-end")}
      </td>
      <td className="hidden p-0 xl:table-cell">
        {cell(<CapacityFilled value={row.capacityFilledPct} />, "pr-4")}
      </td>
    </tr>
    </MorphPart>
  )
})

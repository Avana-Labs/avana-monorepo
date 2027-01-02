"use client"

import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { phonePairLabel } from "@/app/lib/pool-names"
import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { RowMoreMenu, type RowMoreItem } from "@/app/components/row-more-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { useWalletConnected } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { marketIdAt } from "@/app/lib/market-address/book"
import { TokenIcon } from "@/app/components/token-icon"
import { AssetCell, AssetPairIcons } from "@/app/components/asset-cell"
import { HowItWorks } from "@/app/components/how-it-works"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  EMPTY_MARKET_FILTERS,
  buildAssetOptions,
  loopFilterItem,
  matchesMarketFilters,
  type FilterOption,
  type FilterableItem,
  type MarketFilterState,
} from "@/app/lib/markets/filters"
import { MarketFiltersBar } from "@/app/lib/ui/market-filters"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { nameRepeatsTicker, tokenDisplayName } from "@/app/lib/markets/token-names"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { TokenTickerPriceLabel } from "@/app/lib/ui/token-ticker-price-label"
import { withMutedCents } from "@/app/components/charts/hero-balance-display"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useShowDollarAmounts } from "@/app/components/display-preferences"
import { localizeFigureLabel } from "@/app/lib/currency/format"
import { LOOP_CATEGORIES, type LoopCategory } from "@/app/lib/loop-system/categories"
import type { LoopMarketRow, LoopPageData } from "@/app/lib/loop-system/types"
import { RevealSentinel, useProgressiveReveal } from "@/app/lib/ui/use-progressive-reveal"
import { useFirstPaintParts } from "@/app/lib/ui/use-first-paint-sections"
import { shownFrom, useWindowTier, type WindowTier } from "@/app/lib/ui/use-window-tier"
import { WindowFigureCell } from "@/app/lib/ui/window-figure-cell"
import { cn } from "@/lib/utils"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { MorphPart, morphIcon, useMorphSource } from "@/app/components/morph"
import { chainName } from "@/app/lib/chains"
import { CapacityFilled } from "@/app/components/capacity-filled"
import { formatMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { PhoneFigureMenu, SortHeaderButton } from "@/app/components/market-table-primitives"
import {
  SECTION_STICKY_BAR_CLASS,
  TABLE_HEADER_ROW,
  TABLE_PIN_BODY,
  TABLE_PIN_HEADER,
  TABLE_ROW_HOVER_BG,
  TABLE_SLIDE_BOX,
  tableAriaSort,
} from "@/app/lib/ui/table-row-hover"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { plainFigure } from "@/app/lib/currency/locale-digits"

type LoopRow = LoopPageData["rows"][number]
type LoopSortKey = "protocol" | "asset" | "leverage" | "apy" | "swapFeeApr" | "collateralFactor" | "capacityFilled"
type LoopPhoneFigure = "apy" | "leverage" | "utilization"

const isLoopCategory = (value: string): value is LoopCategory =>
  LOOP_CATEGORIES.some((category) => category.id === value)

export function isNegativeLoopApy(apy?: string) {
  if (!apy) return false
  const value = Number.parseFloat(plainFigure(apy).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(value) && value < 0
}

const numeric = (value?: string) => {
  if (!value) return Number.NEGATIVE_INFINITY
  const parsed = Number.parseFloat(plainFigure(value).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
}

function searchTextOf(row: LoopRow) {
  return [row.protocol, row.asset, row.assetName, row.token0Symbol, row.token1Symbol].join(" ").toLowerCase()
}

export const LOOP_CATEGORY_OPTIONS: ReadonlyArray<FilterOption<LoopCategory>> = LOOP_CATEGORIES.map((category) => ({
  id: category.id,
  label: category.title,
}))

export function loopRowFilterItem(row: LoopRow): FilterableItem {
  return { ...loopFilterItem(row), markets: row.category ? [row.category] : [] }
}

/**
 * The Loop table's columns. Below lg each is sized from its longest figure ("10.00×", "123.45%", "100%") at 14px, every
 * one shows (the action's from lg) and the table slides under its locked Collateral column. From lg every pair of columns sits one even gap
 * apart (`--loop-gap`): each column is its widest text in that group's table (`--loop-w-*`, measured by
 * `useLoopColumnRuler`) plus that gap, and Collateral holds its own widest name. A figure still too
 * wide for its column takes its compact form ("$123.46M"), the full one on hover.
 */
export const LOOP_COLUMN_CLASS = {
  collateral: "",
  debt: "w-[148px] lg:w-[calc(var(--loop-w-debt,153px)_+_var(--loop-gap))]",
  deposit: "w-[120px] lg:w-[calc(var(--loop-w-deposit,72px)_+_var(--loop-gap))]",
  leverage: "w-[112px] lg:w-[calc(var(--loop-w-leverage,77px)_+_var(--loop-gap))]",
  netApy: "w-[92px] lg:w-[calc(var(--loop-w-netApy,60px)_+_var(--loop-gap))]",
  utilization: "w-[96px] lg:w-[calc(var(--loop-w-utilization,56px)_+_var(--loop-gap))]",
  action: "hidden lg:table-column lg:w-[calc(var(--loop-w-action,89px)_+_var(--loop-gap)_+_12px)]",
} as const

/**
 * The even gap from lg: the table's width (`100cqw`) less every column's widest text and the 40px of padding at its
 * two ends, split across the gaps between its columns, six with Your deposit and five without.
 */
const LOOP_GAP_CLASS = {
  connected: "lg:[--loop-gap:max(16px,calc((100cqw_-_var(--loop-content,676px)_-_40px)_/_6))]",
  guest: "lg:[--loop-gap:max(16px,calc((100cqw_-_var(--loop-content,604px)_-_40px)_/_5))]",
} as const

/**
 * Below lg the table's narrowest row: Collateral (locked, 210px on a phone, 220px from sm) and every figure column at its
 * width above; a narrower box slides it.
 */
const LOOP_SLIDE_MIN_CLASS = {
  connected: "max-sm:min-w-[778px] sm:max-lg:min-w-[788px]",
  guest: "max-sm:min-w-[658px] sm:max-lg:min-w-[668px]",
} as const

/** Borrowable starts one gap after the column before it, whose figure or name ends at its own edge. */
const BORROWABLE_GAP = "lg:ps-[calc(var(--loop-gap)_-_12px)]"

const LOOP_COLUMNS = ["collateral", "deposit", "debt", "leverage", "netApy", "utilization", "action"] as const

/**
 * A FitFigure's whole figure at full size ("$26,372.33", not "$26.37K"), on an unseen copy in its parent's font. The
 * copy sits outside the tables, so measuring never wakes the ruler's own watch on their text.
 */
function fullFigureWidth(figure: HTMLElement): number {
  const font = getComputedStyle(figure)
  // A shrunk figure carries its scale as an em font size; the whole one is at full size.
  const scale = figure.style.fontSize.endsWith("em") ? parseFloat(figure.style.fontSize) || 1 : 1
  const copy = document.createElement("span")
  copy.textContent = figure.dataset.full ?? ""
  copy.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;pointer-events:none"
  copy.style.fontFamily = font.fontFamily
  copy.style.fontWeight = font.fontWeight
  copy.style.fontSize = `${parseFloat(font.fontSize) / scale}px`
  copy.style.fontVariantNumeric = font.fontVariantNumeric
  copy.style.letterSpacing = font.letterSpacing
  document.body.append(copy)
  const width = copy.getBoundingClientRect().width
  copy.remove()
  return width
}

/** A cell's text and icons from their first left edge to their last right edge, on one line. */
function cellContentWidth(cell: HTMLElement): number {
  let left = Infinity
  let right = -Infinity
  const take = (rect: DOMRect) => {
    if (rect.width <= 0 || rect.height <= 0) return
    left = Math.min(left, rect.left)
    right = Math.max(right, rect.right)
  }
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    // A screen reader's label (the action column's "Quick actions") takes no room on screen; a FitFigure is
    // measured whole below, whichever form it shows now.
    if (!node.textContent?.trim() || node.parentElement?.closest(".sr-only, [data-full]")) continue
    range.selectNodeContents(node)
    for (const rect of range.getClientRects()) take(rect)
  }
  const rtl = getComputedStyle(cell).direction === "rtl"
  for (const figure of cell.querySelectorAll<HTMLElement>("[data-full]")) {
    const shown = figure.getBoundingClientRect()
    if (shown.width <= 0) continue
    const full = fullFigureWidth(figure)
    // Its whole form ends where the shown one does, at the column's end.
    take(rtl ? new DOMRect(shown.left, shown.top, full, shown.height) : new DOMRect(shown.right - full, shown.top, full, shown.height))
  }
  for (const icon of cell.querySelectorAll("img, svg")) take(icon.getBoundingClientRect())
  return right > left ? Math.ceil(right - left) : 0
}

/** Measures each group table's widest text in every column and hands the widths to that table's column sizes. */
function measureLoopColumns(root: HTMLElement, connected: boolean) {
  // Below lg the columns keep their own widths; a page with no layout (no text boxes to measure) keeps the defaults.
  if (window.innerWidth < 1024 || typeof Range.prototype.getClientRects !== "function") return
  const columns = LOOP_COLUMNS.filter((column) => connected || column !== "deposit")
  root.dataset.ruler = "on"
  const measured = Array.from(root.querySelectorAll("table"), (table) => {
    const widths = columns.map(() => 0)
    for (const row of table.rows) {
      if (row.cells.length !== columns.length) continue
      Array.from(row.cells).forEach((cell, index) => {
        widths[index] = Math.max(widths[index]!, cellContentWidth(cell))
      })
    }
    return { box: table.parentElement, widths }
  })
  delete root.dataset.ruler
  // Every group's table takes the widest of each column across the page, so the columns line up down the page
  // (Borrowable sat at a different x in each group).
  const drawn = measured.filter(({ box, widths }) => box && widths.every((width) => width > 0))
  if (drawn.length === 0) return
  const shared = columns.map((_, index) => Math.max(...drawn.map(({ widths }) => widths[index]!)))
  const content = `${shared.reduce((sum, width) => sum + width, 0)}px`
  for (const { box } of drawn) {
    columns.forEach((column, index) => box!.style.setProperty(`--loop-w-${column}`, `${shared[index]}px`))
    box!.style.setProperty("--loop-content", content)
  }
}

/**
 * The Loop tables' ruler: it measures each group table's widest text in every column (header and rows, on one line)
 * before each paint, and again whenever the tables' text changes without this list drawing (a translation or a figure
 * arriving) or the font finishes loading, so each table's gaps are even for what it shows, in any network, language
 * or currency.
 */
function useLoopColumnRuler(connected: boolean): (element: HTMLElement | null) => void {
  // The list's own element, held as state: it draws a loading frame first, so the tables arrive on a later render.
  const [root, setRoot] = React.useState<HTMLElement | null>(null)
  React.useLayoutEffect(() => {
    if (root) measureLoopColumns(root, connected)
  })
  React.useEffect(() => {
    if (!root) return
    // A short timer, not a frame: a tab in the background draws no frames, and its list still has to be right.
    let timer: ReturnType<typeof setTimeout> | undefined
    const remeasure = () => {
      clearTimeout(timer)
      timer = setTimeout(() => measureLoopColumns(root, connected), 50)
    }
    // Text only: the ruler's own width changes are style attributes, so they never wake it.
    const observer = new MutationObserver(remeasure)
    observer.observe(root, { childList: true, characterData: true, subtree: true })
    void document.fonts?.ready.then(remeasure)
    window.addEventListener("resize", remeasure)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener("resize", remeasure)
    }
  }, [connected, root])
  return setRoot
}

/** A row's cell: 62px, its content centred down the row. */
const LOOP_CELL = "flex h-[62px] items-center px-3"
const LOOP_NAME = "text-[14px] leading-5"
const LOOP_SUBLINE = "mt-0 text-[12px] leading-4"
const LOOP_FIGURE = "whitespace-nowrap font-data text-[14px] leading-5 tabular-nums"

/**
 * The loop market a row's page link names: the market at its readable address (`/leverage/<network>/<spoke>/<pair>?borrow=<debt>`),
 * else the id the link ends on.
 */
export function loopMarketIdOf(href: string): string {
  const known = marketIdAt("loop", href)
  if (known) return known
  const slug = href.slice(href.lastIndexOf("/") + 1)
  try {
    return decodeURIComponent(slug)
  } catch {
    return slug
  }
}

/** The loop market a row's actions open: the row's own id, else the one its page link names. */
export function loopRowMarketId(row: Pick<LoopMarketRow, "href" | "marketId">): string {
  return row.marketId ?? loopMarketIdOf(row.href)
}

/** A row's height, and where the first row starts down the page (figures, Featured cards, filters, the first group's title and column names above it), from md and on a phone (px). */
const LOOP_ROW_PX = 62
const LOOP_ROWS_START_PX = { desktop: 680, phone: 740 }
const loopRowsOnFirstScreen = () =>
  Math.max(1, Math.ceil((window.innerHeight - LOOP_ROWS_START_PX[window.innerWidth < 768 ? "phone" : "desktop"]) / LOOP_ROW_PX))
const LOOP_ROWS_STEP = 6

type ExploreLoopsMarketsTableProps = {
  rows: LoopPageData["rows"]
  pageSize: LoopPageData["pageSize"]
}

/** The groups in the order the page lists them, each one table under its own title, as Earn lists its asset groups. */
const LOOP_GROUP_ORDER: readonly LoopCategory[] = ["blue-chip", "stable", "smart"]

export type LoopRowGroup = { category: LoopCategory; title: string; rows: LoopRow[] }

/** The rows in their groups, each group keeping the rows' order (the table's sort runs inside every group). */
export function groupLoopRows(rows: readonly LoopRow[]): LoopRowGroup[] {
  const byCategory = new Map<LoopCategory, LoopRow[]>()
  for (const row of rows) {
    const category = row.category ?? "smart"
    byCategory.set(category, [...(byCategory.get(category) ?? []), row])
  }
  return LOOP_GROUP_ORDER.flatMap((category) => {
    const grouped = byCategory.get(category)
    const title = LOOP_CATEGORIES.find((entry) => entry.id === category)?.title ?? category
    return grouped && grouped.length > 0 ? [{ category, title, rows: grouped }] : []
  })
}

/** A group's size: the TVL of its collateral pools, each pool counted once (a pool lent against two debts is one pool), as the page's Total liquidity counts it. */
export function loopGroupTvlUsd(rows: readonly LoopRow[]): number {
  const pools = new Map<string, number>()
  for (const row of rows) {
    const tvl = row.tvlUsd != null && Number.isFinite(row.tvlUsd) && row.tvlUsd > 0 ? row.tvlUsd : 0
    const key = `${row.chainId ?? ""}:${row.poolSlug ?? row.href}`
    pools.set(key, Math.max(pools.get(key) ?? 0, tvl))
  }
  return [...pools.values()].reduce((sum, tvl) => sum + tvl, 0)
}

export function ExploreLoopsMarketsTable({ pageSize, rows }: ExploreLoopsMarketsTableProps) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const searchParams = useSearchParams()
  const categoryParam = searchParams?.get("category") ?? ""
  const [filters, setFilters] = React.useState<MarketFilterState>(() =>
    isLoopCategory(categoryParam) ? { ...EMPTY_MARKET_FILTERS, markets: [categoryParam] } : EMPTY_MARKET_FILTERS,
  )
  React.useEffect(() => {
    if (isLoopCategory(categoryParam)) setFilters({ ...EMPTY_MARKET_FILTERS, markets: [categoryParam] })
  }, [categoryParam])
  const [search, setSearch] = React.useState("")
  const connected = useWalletConnected()
  const rulerRef = useLoopColumnRuler(connected)
  const [sortKey, setSortKey] = React.useState<LoopSortKey>("apy")
  const [sortDirection, setSortDirection] = React.useState<"asc" | "desc">("desc")
  const [phoneFigure, setPhoneFigure] = React.useState<LoopPhoneFigure>("apy")
  const phoneFigures = [
    { id: "apy", label: t("Net APY") },
    // The multiple the row's Net APY is quoted at, the highest before Risky; the form's slider runs on to Max LTV, so it is its target, not "Max".
    { id: "leverage", label: t("Target leverage") },
    { id: "utilization", label: t("Utilization") },
  ] as const
  const query = search.trim().toLowerCase()

  const filterItems = React.useMemo(() => rows.map(loopRowFilterItem), [rows])
  const assetOptions = React.useMemo(
    () =>
      buildAssetOptions(
        rows.flatMap((row) => [row.token0Symbol, row.token1Symbol, row.asset].map((symbol) => ({ symbol }))),
      ),
    [rows],
  )

  const filteredRows = React.useMemo(
    () =>
      rows.filter(
        (row, index) =>
          matchesMarketFilters(filterItems[index]!, filters) && (query.length === 0 || searchTextOf(row).includes(query)),
      ),
    [filterItems, filters, query, rows],
  )

  // A group's figure is its whole size, whatever the filters show of it.
  const groupTvl = React.useMemo(() => {
    const totals = new Map<LoopCategory, number>()
    for (const group of groupLoopRows(rows)) totals.set(group.category, loopGroupTvlUsd(group.rows))
    return totals
  }, [rows])

  const groups = React.useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1
    const sorted = [...filteredRows].sort((a, b) => {
      switch (sortKey) {
        case "protocol":
          return a.protocol.localeCompare(b.protocol) * direction
        case "asset":
          return a.asset.localeCompare(b.asset) * direction
        case "leverage":
          return ((a.leverage ?? numeric(a.partnerRewards)) - (b.leverage ?? numeric(b.partnerRewards))) * direction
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
    return groupLoopRows(sorted)
  }, [filteredRows, sortDirection, sortKey])
  const sortedRows = React.useMemo(() => groups.flatMap((group) => group.rows), [groups])

  const { visibleCount, hasMore, isRevealing, sentinelRef } = useProgressiveReveal({
    total: sortedRows.length,
    chunkSize: Math.max(1, pageSize || 12),
    resetKey: `${JSON.stringify(filters)}|${query}|${sortKey}|${sortDirection}`,
  })
  const visibleRows = React.useMemo(() => sortedRows.slice(0, visibleCount), [sortedRows, visibleCount])
  const rowIds = React.useMemo(() => visibleRows.map((row) => row.href), [visibleRows])
  const drawing = useFirstPaintParts(rowIds, {
    server: rowIds.length,
    onScreen: loopRowsOnFirstScreen,
    step: LOOP_ROWS_STEP,
    estimate: () => LOOP_ROW_PX,
  })
  const tier = useWindowTier()
  /** One group's rows (its place in the whole list from `start`), rows not drawn yet held as room of their height. */
  const groupBody = (start: number, end: number) => {
    const body: React.ReactNode[] = []
    for (let index = start; index < end; index += 1) {
      const row = visibleRows[index]!
      if (drawing.drawn(index)) {
        body.push(
          <LoopTableRow
            key={row.href}
            rowRef={drawing.watch(row.href)}
            row={row}
            index={index}
            phoneFigure={phoneFigure}
            connected={connected}
            tier={tier}
          />,
        )
        continue
      }
      let last = index + 1
      while (last < end && !drawing.drawn(last)) last += 1
      body.push(
        <tr
          key={`room-${row.href}`}
          ref={drawing.watch(row.href)}
          aria-hidden
          data-testid="loop-rows-room"
          style={{ height: drawing.room(index, last) }}
        >
          {/* One cell: the room only holds height. A span wider than the table's columns made a phantom column
              that took half the Collateral column until the rows were drawn, so the columns jumped. */}
          <td className="p-0" />
        </tr>,
      )
      index = last - 1
    }
    return body
  }

  const toggleSort = (key: LoopSortKey) => {
    if (key === sortKey) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"))
      return
    }
    setSortKey(key)
    setSortDirection(key === "protocol" || key === "asset" ? "asc" : "desc")
  }
  /** A figure's header, on the right over its figures; a long translation wraps to a second line, never cut. */
  const figureHeader = (key: LoopSortKey, label: string, className?: string) => (
    <th className={cn("px-3 text-end", className)} aria-sort={tableAriaSort(sortKey === key, sortDirection)}>
      <span className="flex justify-end [&_button>span]:text-end">
        <SortHeaderButton label={label} active={sortKey === key} direction={sortDirection} onClick={() => toggleSort(key)} wrap />
      </span>
    </th>
  )

  const table = (groupRows: React.ReactNode[]) => (
    // The table's width is the gap's measure (`100cqw`), so its wrapper is the container.
    <div className={cn("lg:[container-type:inline-size]", TABLE_SLIDE_BOX)}>
    <table
      className={cn(
        "w-full table-fixed border-separate border-spacing-0 text-[14px]",
        connected ? LOOP_GAP_CLASS.connected : LOOP_GAP_CLASS.guest,
        connected ? LOOP_SLIDE_MIN_CLASS.connected : LOOP_SLIDE_MIN_CLASS.guest,
      )}
    >
      {/* Separate borders: cells of a collapsed table ignore border-radius, which squared the header strip. */}
      <colgroup>
        <col className={LOOP_COLUMN_CLASS.collateral} />
        {connected ? <col className={LOOP_COLUMN_CLASS.deposit} /> : null}
        <col className={LOOP_COLUMN_CLASS.debt} />
        <col className={LOOP_COLUMN_CLASS.leverage} />
        <col className={LOOP_COLUMN_CLASS.netApy} />
        <col className={LOOP_COLUMN_CLASS.utilization} />
        <col className={LOOP_COLUMN_CLASS.action} />
      </colgroup>
      <thead>
        <tr className={TABLE_HEADER_ROW}>
          <th
            className={cn("ps-3 pe-3 sm:ps-4", TABLE_PIN_HEADER)}
            aria-sort={tableAriaSort(sortKey === "protocol" || sortKey === "collateralFactor", sortDirection)}
          >
            {/* Max LTV has no column: it is the Collateral sub-line's figure, so it sorts from this header. */}
            <span className="inline-flex items-center gap-1.5">
              <SortHeaderButton
                label={t("Collateral")}
                active={sortKey === "protocol"}
                direction={sortDirection}
                onClick={() => toggleSort("protocol")}
              />
              {shownFrom(tier, "sm") ? (
                <>
                  <span aria-hidden className="hidden text-muted-foreground/50 sm:inline">
                    ·
                  </span>
                  <span className="hidden sm:inline-flex">
                    <SortHeaderButton
                      label={t("Max LTV")}
                      active={sortKey === "collateralFactor"}
                      direction={sortDirection}
                      onClick={() => toggleSort("collateralFactor")}
                    />
                  </span>
                </>
              ) : null}
            </span>
          </th>
          {/* Your deposit sits by Collateral: it is the collateral the wallet already has in that pool. */}
          {connected ? (
            <th className="px-3 text-end">
              <span className="block truncate">{t("Your deposit")}</span>
            </th>
          ) : null}
          <th className={cn("px-3", BORROWABLE_GAP)} aria-sort={tableAriaSort(sortKey === "asset", sortDirection)}>
            <SortHeaderButton label={t("Borrowable")} active={sortKey === "asset"} direction={sortDirection} onClick={() => toggleSort("asset")} />
          </th>
          {figureHeader("leverage", t("Target leverage"))}
          <th
            className="px-3 text-end"
            aria-sort={tableAriaSort(sortKey === "apy", sortDirection)}
          >
            <PhoneFigureMenu
              options={phoneFigures}
              value={phoneFigure}
              onChange={setPhoneFigure}
              desktop={
                <span className="flex justify-end [&_button>span]:text-end">
                  <SortHeaderButton
                    label={t("Net APY")}
                    active={sortKey === "apy"}
                    direction={sortDirection}
                    onClick={() => toggleSort("apy")}
                    wrap
                  />
                </span>
              }
            />
          </th>
          {figureHeader("capacityFilled", t("Utilization"), "max-lg:rounded-e-lg")}
          {/* Names the action column for screen readers (an empty <th> is not a header), as on Earn and Borrow. */}
          {shownFrom(tier, "lg") ? (
            <th className="hidden rounded-e-lg ps-3 pe-4 text-end lg:table-cell">
              <span className="sr-only">{t("Quick actions")}</span>
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>{groupRows}</tbody>
    </table>
    </div>
  )

  let groupStart = 0
  const groupTables = groups.flatMap((group) => {
    const start = groupStart
    groupStart += group.rows.length
    const end = Math.min(groupStart, visibleRows.length)
    if (end <= start) return []
    return [
      <section key={group.category} className="space-y-3" data-testid="loop-group" aria-label={t(group.title)}>
        {/* The group's title and its pools' size, pinned under the site header while its table scrolls, as Earn's are. */}
        <div className={cn(SECTION_STICKY_BAR_CLASS, "py-2")}>
          <h2 className={SECTION_TITLE_CLASS}>
            <bdi>{t(group.title)}</bdi>
            {" · "}
            <span className="tabular-nums" data-testid="loop-group-total">
              {compact(groupTvl.get(group.category) ?? 0)}
            </span>
          </h2>
        </div>
        {table(groupBody(start, end))}
      </section>,
    ]
  })

  return (
    <section
      ref={rulerRef}
      id="markets"
      // While the ruler measures, every header and figure sits on one line, so a wrapped header never reads as narrow.
      className="mt-10 scroll-mt-24 data-[ruler=on]:[&_*]:!whitespace-nowrap"
    >
      {/* The filter row every market list shares (Borrow's and Earn's): chains, the three Loop categories as Markets,
          assets, then "How it works" and the search, on one line; on a phone the search and a Filters button. */}
      <MarketFiltersBar
        items={filterItems}
        value={filters}
        onChange={setFilters}
        marketOptions={LOOP_CATEGORY_OPTIONS}
        assetOptions={assetOptions}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t("Search markets")}
        trailing={<HowItWorks topic="loop" />}
      />

      {/* The same room under the filters as Borrow's first Spoke table, not jammed under them. */}
      <div className="mt-14 min-h-[60svh] space-y-14 max-md:mt-5 max-md:space-y-10">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-[14px] text-muted-foreground">
            {t("No liquidity pools are listed yet.")}
          </div>
        ) : sortedRows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-[14px] text-muted-foreground">
            {t("No markets match these filters.")}
            <button
              type="button"
              className="rounded-full border border-border px-3 py-1 text-foreground"
              onClick={() => {
                setFilters(EMPTY_MARKET_FILTERS)
                setSearch("")
              }}
            >
              {t("Clear filters")}
            </button>
          </div>
        ) : (
          groupTables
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

/** The row's quick action: a small grey button, then the row's ⋯ menu. */
const LOOP_ACTION_BUTTON =
  "inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-radius-control-secondary bg-muted px-2.5 py-1.5 text-[12px] leading-4 text-foreground transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

const LoopTableRow = React.memo(function LoopTableRow({
  row,
  index,
  phoneFigure,
  connected,
  tier,
  rowRef,
}: {
  row: LoopRow
  index: number
  phoneFigure: LoopPhoneFigure
  connected: boolean
  tier: WindowTier | null
  rowRef?: (element: Element | null) => void
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const collateralFactorLabel =
    row.collateralFactor != null ? `${formatMaxLtvPct(row.collateralFactor * 100, row.liquidationThreshold != null ? row.liquidationThreshold * 100 : undefined)} ${t("Max LTV")}` : null
  const morph = useMorphSource({
    href: row.href,
    title: translateLoopMarketTitle(t, row.protocol, row.asset),
    icons: [morphIcon(row.token0Symbol), morphIcon(row.token1Symbol)],
    ...(row.tvlUsd !== undefined ? { figureUsd: row.tvlUsd } : {}),
    identity: {
      chainLabel: row.chainId ? (chainName(row.chainId) ?? "—") : "—",
    },
  })
  const cell = (children: React.ReactNode, className?: string, label?: string) => (
    <Link
      href={row.href}
      prefetch={false}
      transitionTypes={[NAV_FORWARD]}
      {...morph.handlers}
      tabIndex={label ? 0 : -1}
      aria-label={label}
      className={cn(LOOP_CELL, className)}
    >
      {children}
    </Link>
  )
  const negative = isNegativeLoopApy(row.apy)
  const positionItems = useLoopPositionItems(row)
  const debtName = tokenDisplayName(row.asset) ?? formatTokenDisplaySymbol(row.asset)
  const leverage = localizeFigureLabel(row.partnerRewards ?? "—")
  const apy = (
    <span className={negative ? "text-destructive" : "text-foreground"}>{localizeFigureLabel(row.apy ?? "—")}</span>
  )
  return (
    <tr ref={rowRef} className="group cursor-pointer transition-colors">
    <td className={cn("p-0", TABLE_ROW_HOVER_BG, TABLE_PIN_BODY)}>
      {cell(
        <AssetCell
          className="w-full"
          nameClassName={LOOP_NAME}
          captionClassName={LOOP_SUBLINE}
          icon={
            <AssetPairIcons
              first={
                <MorphPart morphKey={morph.morphKey} part="icon" on={morph.on}>
                  <TokenIcon symbol={row.token0Symbol} size="md" eager={index < 4} />
                </MorphPart>
              }
              second={
                <MorphPart morphKey={morph.morphKey} part="icon-2" on={morph.on}>
                  {/* Bare like the Borrowable column's icon: a ring in the page colour showed as a line, and on a hovered row. */}
                  <TokenIcon symbol={row.token1Symbol} size="md" eager={index < 4} />
                </MorphPart>
              }
            />
          }
          name={
            <MorphPart morphKey={morph.morphKey} part="title" on={morph.on}>
              {/* Below md the pair is named as Borrow's phone list names it ("USDC / USDT"), a weighted split in the caption. */}
              <span className="block truncate max-md:hidden">{row.protocol}</span>
              <span className="block truncate md:hidden">{phonePairLabel(row.protocol).name}</span>
            </MorphPart>
          }
          caption={
            <>
              {/* The Max LTV ("73% Max LTV"): it has no column of its own. The group's title names the loop type. */}
              {collateralFactorLabel ? (
                <span className="block truncate" data-collateral-subline="">
                  {collateralFactorLabel}
                </span>
              ) : null}
            </>
          }
        />,
        "ps-3 sm:ps-4",
        `${row.protocol} · ${formatTokenDisplaySymbol(row.asset)}`,
      )}
    </td>
    {connected ? (
      <td className={cn("p-0", TABLE_ROW_HOVER_BG)}>
        {cell(<LoopDepositCell poolSlug={row.poolSlug} />, "justify-end text-end")}
      </td>
    ) : null}
    <td className={cn("p-0", TABLE_ROW_HOVER_BG)}>
      {cell(
        <AssetCell
          className="w-full overflow-hidden"
          nameClassName={LOOP_NAME}
          captionClassName={LOOP_SUBLINE}
          icon={<TokenIcon symbol={row.asset} size="md" eager={index < 4} />}
          // Below lg the narrow column cut long names ("Wrapped …"): it names the ticker, its price under it on hover.
          name={
            <span className="block truncate">
              <span className="lg:hidden">{formatTokenDisplaySymbol(row.asset)}</span>
              <span className="hidden lg:inline">{debtName}</span>
            </span>
          }
          caption={
            <>
              <span className="block truncate lg:hidden">
                <TokenTickerPriceLabel symbol={row.asset} noTicker />
              </span>
              <span className="hidden truncate lg:block">
                <TokenTickerPriceLabel
                  symbol={row.asset}
                  noTicker={nameRepeatsTicker(debtName, formatTokenDisplaySymbol(row.asset))}
                />
              </span>
            </>
          }
        />,
        cn("min-w-0 overflow-hidden", BORROWABLE_GAP),
      )}
    </td>
    <td className={cn("p-0", TABLE_ROW_HOVER_BG)}>
      {cell(<span className={LOOP_FIGURE}>{leverage}</span>, "justify-end")}
    </td>
    <td className={cn("p-0", TABLE_ROW_HOVER_BG)}>
      {cell(
        <WindowFigureCell
          tier={tier}
          phone={
            phoneFigure === "utilization" ? (
              <CapacityFilled value={row.capacityFilledPct} metricLabel={t("Utilization")} size="sm" />
            ) : phoneFigure === "leverage" ? (
              leverage
            ) : (
              apy
            )
          }
          desktop={<span className={LOOP_FIGURE}>{apy}</span>}
        />,
        "justify-end text-end",
      )}
    </td>
    <td className={cn("p-0", TABLE_ROW_HOVER_BG)}>
      {cell(
        // A 16px ring before the percent, at the row's figure size.
        <CapacityFilled
          value={row.capacityFilledPct}
          metricLabel={t("Utilization")}
          className="gap-2 [&>span]:text-[14px] [&>span]:leading-5 [&>svg]:size-4"
        />,
        "justify-end",
      )}
    </td>
    {/* The row ends on its action, as Earn's Deposit and Borrow's Pledge do: Leverage opens the market's Loop. */}
    {shownFrom(tier, "lg") ? (
    <td className={cn("hidden p-0 lg:table-cell", TABLE_ROW_HOVER_BG)} onClick={(event) => event.stopPropagation()}>
      <div className="flex h-[62px] items-center justify-end ps-3 pe-4">
        <button
          type="button"
          className={LOOP_ACTION_BUTTON}
          data-testid="loop-row-action"
          onClick={(event) => {
            event.stopPropagation()
            router.push(actionPagePath("loop", "loop", { market: loopRowMarketId(row) }))
          }}
        >
          <span className="min-w-0 truncate">{t("Leverage")}</span>
        </button>
        <RowMoreMenu
          label={t("More actions")}
          product="loop"
          className="ms-1.5"
          items={[...positionItems, { label: t("View details"), icon: "view", href: row.href, group: "navigate" }]}
        />
      </div>
    </td>
    ) : null}
    </tr>
  )
})

function useLoopPositionItems(row: LoopRow): RowMoreItem[] {
  const { t } = useTranslation()
  const positions = useLoopSessionContextOptional()?.positions
  const looped = positions?.find(
    (position) => position.marketSlug === row.poolSlug && !position.unpledged && position.debtValueUsd > 0,
  )
  // Deleverage and Close act on an open loop in this pool: a guest or a wallet with none is never offered them, as the phone bar's Manage.
  if (!looped) return []
  const params = { market: loopRowMarketId(row), position: looped.id, return: "/leverage" }
  return [
    { label: t("Deleverage"), icon: "deleverage", href: actionPagePath("loop", "deleverage", params) },
    { label: t("Close"), icon: "close", href: actionPagePath("loop", "close", params) },
  ]
}

function LoopDepositCell({ poolSlug }: { poolSlug?: string }) {
  const { t } = useTranslation()
  const { exact: exactUsd } = useCurrency()
  const showDollarAmounts = useShowDollarAmounts()
  const exact = (value: number) => (showDollarAmounts ? exactUsd(value) : "••••")
  const session = useLoopSessionContextOptional()
  const loading = session != null && !session.positionsLoaded
  const held = (session?.positions ?? []).filter((position) => poolSlug && position.marketSlug === poolSlug)
  // What the user has in the loop: collateral less what it owes, the equity Portfolio and Activity show.
  const usd = held.reduce((sum, position) => sum + Math.max(0, position.collateralValueUsd - position.debtValueUsd), 0)
  const unpledged = held.length > 0 && held.every((position) => position.unpledged)
  if (loading) return <Skeleton className="h-3.5 w-16" aria-hidden />
  if (usd <= 0) return <span className={cn(LOOP_FIGURE, "text-muted-foreground")}>—</span>
  return (
    <div className="min-w-0 max-w-full">
      {/* The whole figure, cents in grey; too wide for the column, it takes its compact form, the whole one on hover. */}
      <div className={cn(LOOP_FIGURE, "text-foreground")}>
        <FitFigure value={exact(usd)} render={withMutedCents} />
      </div>
      {unpledged ? <div className="truncate text-[12px] leading-4 text-muted-foreground">{t("Not pledged")}</div> : null}
    </div>
  )
}


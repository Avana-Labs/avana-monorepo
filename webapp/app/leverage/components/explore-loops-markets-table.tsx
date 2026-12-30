"use client"

import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import * as React from "react"
import type { CSSProperties } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { RowActionContent } from "@/app/components/row-action-content"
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
import { HoverFlip, TokenTickerPriceLabel } from "@/app/lib/ui/token-ticker-price-label"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useShowDollarAmounts } from "@/app/components/display-preferences"
import { localizeFigureLabel } from "@/app/lib/currency/format"
import { loopFeeModeLabel } from "@/app/lib/loop-system/detail"
import { LOOP_CATEGORIES, type LoopCategory } from "@/app/lib/loop-system/categories"
import type { LoopMarketRow, LoopPageData } from "@/app/lib/loop-system/types"
import { RevealSentinel, useProgressiveReveal } from "@/app/lib/ui/use-progressive-reveal"
import { useFirstPaintParts } from "@/app/lib/ui/use-first-paint-sections"
import { shownBelow, shownFrom, useWindowTier, type WindowTier } from "@/app/lib/ui/use-window-tier"
import { WindowFigureCell } from "@/app/lib/ui/window-figure-cell"
import { evenGapColWidths, type EvenGapColumn } from "@/app/lib/ui/even-column-gaps"
import { cn } from "@/lib/utils"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { MorphPart, morphIcon, useMorphSource } from "@/app/components/morph"
import { chainName } from "@/app/lib/chains"
import { CapacityFilled } from "@/app/components/capacity-filled"
import { formatMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { HoverActionGroup, PhoneFigureMenu, SortHeaderButton } from "@/app/components/market-table-primitives"
import {
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_INDEX,
  MARKET_TABLE_TIER_PX,
  TABLE_HEADER_ROW,
  TABLE_ROW_HOVER_BG,
  tableAriaSort,
} from "@/app/lib/ui/table-row-hover"
import { plainFigure } from "@/app/lib/currency/locale-digits"

type LoopRow = LoopPageData["rows"][number]
type LoopSortKey = "protocol" | "asset" | "leverage" | "apy" | "swapFeeApr" | "collateralFactor" | "capacityFilled"
type LoopPhoneFigure = "apy" | "leverage" | "utilization"

const isLoopCategory = (value: string): value is LoopCategory =>
  LOOP_CATEGORIES.some((category) => category.id === value)

type Translate = (key: string) => string

function loopCategoryLabel(t: Translate, category: LoopCategory) {
  switch (category) {
    case "stable":
      return t("Stable Leverage")
    case "blue-chip":
      return t("Blue-chip Leverage")
    default:
      return t("Smart Leverage")
  }
}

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

/** The Loop table's columns. */
const LOOP_INDEX_COL = "w-7 sm:w-12"
const LOOP_INDEX_PAD = "ps-1 pe-0 sm:ps-4 sm:pe-2"
const LOOP_EVEN_COL = "lg:w-[var(--loop-col-lg)] xl:w-[var(--loop-col-xl)]"

export const LOOP_COLUMN_CLASS = {
  collateral: "sm:w-[34%] md:w-[30%] lg:w-auto",
  deposit: `hidden lg:table-column ${LOOP_EVEN_COL}`,
  debt: `hidden sm:table-column sm:w-[148px] ${LOOP_EVEN_COL}`,
  leverage: `hidden sm:table-column ${LOOP_EVEN_COL}`,
  netApy: `w-[116px] sm:w-auto ${LOOP_EVEN_COL}`,
  utilization: `hidden md:table-column ${LOOP_EVEN_COL}`,
  action: "hidden lg:table-column lg:w-[150px]",
} as const

type LoopFigure = "deposit" | "debt" | "leverage" | "netApy" | "utilization"

const LOOP_CONTENT_PX = { index: 48, collateral: 195, deposit: 95, debt: 174, leverage: 77, netApy: 84, utilization: 96, action: 150 }

export function loopColumnVars(connected: boolean): Record<LoopFigure, CSSProperties> {
  const figures: LoopFigure[] = ["deposit", "debt", "leverage", "netApy", "utilization"]
  const shown = connected ? figures : figures.slice(1)
  const columns: EvenGapColumn[] = [
    { role: "fixed", width: LOOP_CONTENT_PX.index },
    { role: "identity", width: LOOP_CONTENT_PX.collateral },
    ...shown.map((id): EvenGapColumn => ({ role: "figure", width: LOOP_CONTENT_PX[id] })),
    { role: "fixed", width: LOOP_CONTENT_PX.action },
  ]
  const lg = evenGapColWidths(columns, MARKET_TABLE_TIER_PX.lg)
  const xl = evenGapColWidths(columns, MARKET_TABLE_TIER_PX.xl)
  return Object.fromEntries(
    figures.map((id) => {
      const at = shown.indexOf(id) + 2
      return [id, at < 2 ? {} : { "--loop-col-lg": lg[at], "--loop-col-xl": xl[at] }]
    }),
  ) as Record<LoopFigure, CSSProperties>
}
const LOOP_COLUMN_VARS = { connected: loopColumnVars(true), guest: loopColumnVars(false) }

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

/** A row's height, and where the first row starts down the page (figures, Featured cards, filters and column names above it), from md and on a phone (px). */
const LOOP_ROW_PX = 66
const LOOP_ROWS_START_PX = { desktop: 622, phone: 692 }
const loopRowsOnFirstScreen = () =>
  Math.max(1, Math.ceil((window.innerHeight - LOOP_ROWS_START_PX[window.innerWidth < 768 ? "phone" : "desktop"]) / LOOP_ROW_PX))
const LOOP_ROWS_STEP = 6

type ExploreLoopsMarketsTableProps = {
  rows: LoopPageData["rows"]
  pageSize: LoopPageData["pageSize"]
}

export function ExploreLoopsMarketsTable({ pageSize, rows }: ExploreLoopsMarketsTableProps) {
  const { t } = useTranslation()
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
  const columnVars = connected ? LOOP_COLUMN_VARS.connected : LOOP_COLUMN_VARS.guest
  const [sortKey, setSortKey] = React.useState<LoopSortKey>("apy")
  const [sortDirection, setSortDirection] = React.useState<"asc" | "desc">("desc")
  const [phoneFigure, setPhoneFigure] = React.useState<LoopPhoneFigure>("apy")
  const phoneFigures = [
    { id: "apy", label: t("Net APY") },
    { id: "leverage", label: t("Max leverage") },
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

  const sortedRows = React.useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1
    return [...filteredRows].sort((a, b) => {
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
  }, [filteredRows, sortDirection, sortKey])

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
  const bodyRows: React.ReactNode[] = []
  for (let index = 0; index < visibleRows.length; index += 1) {
    const row = visibleRows[index]!
    if (drawing.drawn(index)) {
      bodyRows.push(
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
    let end = index + 1
    while (end < visibleRows.length && !drawing.drawn(end)) end += 1
    bodyRows.push(
      <tr
        key={`room-${row.href}`}
        ref={drawing.watch(row.href)}
        aria-hidden
        data-testid="loop-rows-room"
        style={{ height: drawing.room(index, end) }}
      >
        {/* One cell: the room only holds height. A span wider than the table's columns (8 for a guest's 7) made a
            phantom column that took half the Collateral column until the rows were drawn, so the columns jumped. */}
        <td className="p-0" />
      </tr>,
    )
    index = end - 1
  }

  const toggleSort = (key: LoopSortKey) => {
    if (key === sortKey) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"))
      return
    }
    setSortKey(key)
    setSortDirection(key === "protocol" || key === "asset" ? "asc" : "desc")
  }
  const header = (key: LoopSortKey, label: string, className?: string) => (
    <th className={cn("px-3", className)} aria-sort={tableAriaSort(sortKey === key, sortDirection)}>
      <SortHeaderButton
        label={label}
        active={sortKey === key}
        direction={sortDirection}
        onClick={() => toggleSort(key)}
      />
    </th>
  )

  return (
    <section id="markets" className="mt-10 scroll-mt-24">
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

      {/* The same room under the filters as Borrow's first Spoke table (88px from the search), not jammed under them. */}
      <div className="mt-20 min-h-[60svh] max-md:mt-5">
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
          <table className="w-full table-fixed border-separate border-spacing-0 text-[15px]">
            {/* Separate borders: cells of a collapsed table ignore border-radius, which squared the header strip. */}
            <colgroup>
              <col className={LOOP_INDEX_COL} />
              {/* From lg the row ends on its Loop button, the figures have even gaps and Collateral takes
                  the rest (LOOP_COLUMN_CLASS). Phones drop the Debt and Leverage columns: the debt token
                  moves under the pair name and the leverage under the Net APY, whose column is sized to its
                  "Net APY · Leverage" header. */}
              <col className={LOOP_COLUMN_CLASS.collateral} />
              {connected ? <col className={LOOP_COLUMN_CLASS.deposit} style={columnVars.deposit} /> : null}
              <col className={LOOP_COLUMN_CLASS.debt} style={columnVars.debt} />
              <col className={LOOP_COLUMN_CLASS.leverage} style={columnVars.leverage} />
              <col className={LOOP_COLUMN_CLASS.netApy} style={columnVars.netApy} />
              <col className={LOOP_COLUMN_CLASS.utilization} style={columnVars.utilization} />
              <col className={LOOP_COLUMN_CLASS.action} />
            </colgroup>
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={LOOP_INDEX_PAD}>#</th>
                <th
                  className="px-3"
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
                {connected && shownFrom(tier, "lg") ? <th className="hidden px-3 lg:table-cell">{t("Your deposit")}</th> : null}
                {shownFrom(tier, "sm") ? header("asset", t("Borrowable"), "hidden sm:table-cell") : null}
                {shownFrom(tier, "sm") ? header("leverage", t("Max leverage"), "hidden text-end sm:table-cell lg:text-start") : null}
                {/* Phones: a menu picking the one figure every row shows; Net APY first. */}
                <th
                  className="px-3 text-end lg:text-start max-md:rounded-e-lg max-sm:overflow-hidden max-sm:px-2"
                  aria-sort={tableAriaSort(sortKey === "apy", sortDirection)}
                >
                  <PhoneFigureMenu
                    options={phoneFigures}
                    value={phoneFigure}
                    onChange={setPhoneFigure}
                    desktop={
                      <SortHeaderButton
                        label={t("Net APY")}
                        active={sortKey === "apy"}
                        direction={sortDirection}
                        onClick={() => toggleSort("apy")}
                        wrap
                      />
                    }
                  />
                </th>
                {shownFrom(tier, "md") ? header("capacityFilled", t("Utilization"), "hidden md:table-cell max-lg:rounded-e-lg") : null}
                {/* Names the action column for screen readers (an empty <th> is not a header), as on Lend and Borrow. */}
                {shownFrom(tier, "lg") ? (
                  <th className="hidden rounded-e-lg ps-3 pe-4 text-end lg:table-cell">
                    <span className="sr-only">{t("Quick actions")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {bodyRows}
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
  const subline = row.category ? loopCategoryLabel(t, row.category) : loopFeeModeLabel(row.fee, t)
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
      className={cn("flex items-center px-3", TABLE_BODY_ROW, className)}
    >
      {children}
    </Link>
  )
  const negative = isNegativeLoopApy(row.apy)
  const positionItems = useLoopPositionItems(row)
  const debtName = tokenDisplayName(row.asset) ?? formatTokenDisplaySymbol(row.asset)
  return (
    <tr ref={rowRef} className="group cursor-pointer transition-colors">
    <td className={cn("p-0", TABLE_CELL_INDEX, TABLE_ROW_HOVER_BG)}>{cell(index + 1, LOOP_INDEX_PAD)}</td>
    <td className={cn("p-0", TABLE_ROW_HOVER_BG)}>
      {cell(
        <AssetCell
          icon={
            <AssetPairIcons
              first={
                <MorphPart morphKey={morph.morphKey} part="icon" on={morph.on}>
                  <TokenIcon symbol={row.token0Symbol} size="md" eager={index < 4} />
                </MorphPart>
              }
              second={
                <MorphPart morphKey={morph.morphKey} part="icon-2" on={morph.on}>
                  {/* Bare like the Debt column's icon: a ring in the page colour showed as a line, and on a hovered row. */}
                  <TokenIcon symbol={row.token1Symbol} size="md" eager={index < 4} />
                </MorphPart>
              }
            />
          }
          name={
            <MorphPart morphKey={morph.morphKey} part="title" on={morph.on}>
              <span className="block truncate">{row.protocol}</span>
            </MorphPart>
          }
          caption={
            <>
              {/* The Max LTV ("73% Max LTV"), flipping to the loop type on row hover as the Debt cell's name
                  flips to its price; a touch screen keeps the Max LTV, which has no column of its own. */}
              {shownFrom(tier, "sm") ? (
                <span className="hidden truncate sm:block" data-collateral-subline="">
                  {collateralFactorLabel ? (
                    <HoverFlip front={collateralFactorLabel} back={subline} touch={collateralFactorLabel} />
                  ) : (
                    subline
                  )}
                </span>
              ) : null}
              {/* Phones have no Debt or Your deposit column: the debt token takes the sub-line, and the wallet's LP in
                  this pool joins it on that one line (a third line stacked the cell: never three lines). */}
              {shownBelow(tier, "sm") ? <LoopDepositCell poolSlug={row.poolSlug} phone debtSymbol={row.asset} /> : null}
            </>
          }
        />,
        undefined,
        `${row.protocol} · ${formatTokenDisplaySymbol(row.asset)}`,
      )}
    </td>
    {connected && shownFrom(tier, "lg") ? <td className={cn("hidden p-0 lg:table-cell", TABLE_ROW_HOVER_BG)}>{cell(<LoopDepositCell poolSlug={row.poolSlug} />)}</td> : null}
    {shownFrom(tier, "sm") ? (
    <td className={cn("hidden p-0 sm:table-cell", TABLE_ROW_HOVER_BG)}>
      {cell(
        <AssetCell
          className="w-full overflow-hidden"
          icon={<TokenIcon symbol={row.asset} size="md" eager={index < 4} />}
          // Below lg the narrow column cut long names ("Wrapped …"): it names the ticker, with the price under it.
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
        "min-w-0 overflow-hidden",
      )}
    </td>
    ) : null}
    {shownFrom(tier, "sm") ? (
    <td className={cn("hidden p-0 text-end tabular-nums sm:table-cell lg:text-start", TABLE_ROW_HOVER_BG)}>
      {cell(localizeFigureLabel(row.partnerRewards ?? "—"), "justify-end lg:justify-start")}
    </td>
    ) : null}
    <td className={cn("p-0 text-end tabular-nums lg:text-start", TABLE_ROW_HOVER_BG)}>
      {cell(
        <WindowFigureCell
          tier={tier}
          phone={
            phoneFigure === "utilization" ? (
              <CapacityFilled value={row.capacityFilledPct} metricLabel={t("Utilization")} size="sm" />
            ) : phoneFigure === "leverage" ? (
              localizeFigureLabel(row.partnerRewards ?? "—")

            ) : (
              <span className={negative ? "text-destructive" : "text-foreground"}>
                {localizeFigureLabel(row.apy ?? "—")}
              </span>
            )
          }
          desktop={
            <span className={cn("whitespace-nowrap", negative ? "text-destructive" : "text-foreground")}>
              {localizeFigureLabel(row.apy ?? "—")}
            </span>
          }
        />,
        "justify-end max-sm:px-2 lg:justify-start",
      )}
    </td>
    {shownFrom(tier, "md") ? (
    <td className={cn("hidden p-0 md:table-cell", TABLE_ROW_HOVER_BG)}>
      {cell(<CapacityFilled value={row.capacityFilledPct} metricLabel={t("Utilization")} />)}
    </td>
    ) : null}
    {/* The row ends on its action, as Lend's Deposit and Borrow's Pledge do: Loop opens the market's Loop. */}
    {shownFrom(tier, "lg") ? (
    <td className={cn("hidden p-0 lg:table-cell", TABLE_ROW_HOVER_BG)} onClick={(event) => event.stopPropagation()}>
      <div className={cn("flex items-center justify-end ps-3 pe-4", TABLE_BODY_ROW)}>
        <HoverActionGroup className="gap-2">
          <Button
            type="button"
            size="table"
            variant="table-primary"
            className={TABLE_ACTION_BUTTON}
            onClick={(event) => {
              event.stopPropagation()
              router.push(actionPagePath("loop", "loop", { market: loopRowMarketId(row) }))
            }}
          >
            <RowActionContent label={t("Leverage")} action="loop" />
          </Button>
          <RowMoreMenu
            label={t("More actions")}
            product="loop"
            items={[...positionItems, { label: t("View details"), icon: "view", href: row.href, group: "navigate" }]}
          />
        </HoverActionGroup>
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
  const params = { market: loopRowMarketId(row), ...(looped ? { position: looped.id } : {}), return: "/leverage" }
  return [
    { label: t("Deleverage"), icon: "deleverage", href: actionPagePath("loop", "deleverage", params) },
    { label: t("Close"), icon: "close", href: actionPagePath("loop", "close", params) },
  ]
}

function LoopDepositCell({
  poolSlug,
  phone = false,
  debtSymbol = "",
}: {
  poolSlug?: string
  phone?: boolean
  debtSymbol?: string
}) {
  const { t } = useTranslation()
  const { compact: compactUsd } = useCurrency()
  const showDollarAmounts = useShowDollarAmounts()
  const compact = (value: number) => (showDollarAmounts ? compactUsd(value) : "••••")
  const session = useLoopSessionContextOptional()
  const loading = session != null && !session.positionsLoaded
  const held = (session?.positions ?? []).filter((position) => poolSlug && position.marketSlug === poolSlug)
  // What the user has in the loop: collateral less what it owes, the equity Portfolio and Activity show.
  const usd = held.reduce((sum, position) => sum + Math.max(0, position.collateralValueUsd - position.debtValueUsd), 0)
  const unpledged = held.length > 0 && held.every((position) => position.unpledged)
  if (phone) {
    const ticker = formatTokenDisplaySymbol(debtSymbol)
    if (loading || usd <= 0) {
      // One line only (a second would stack the cell three lines): where the word is too long for a 375px phone
      // ("Disponível para empréstimo"), the word truncates and the ticker after it always shows.
      return (
        <span className="flex min-w-0 sm:hidden">
          <span className="min-w-0 truncate">{t("Borrowable")}</span>
          <span className="shrink-0 whitespace-pre">{` · ${ticker}`}</span>
        </span>
      )
    }
    return (
      <span className="block truncate sm:hidden">
        {/* The value right after the ticker: "GHO · Your deposi…" cut it off on a 375px phone (it never showed). */}
        {`${ticker} · ${compact(usd)}${unpledged ? ` · ${t("Not pledged")}` : ""}`}
      </span>
    )
  }
  if (loading) return <Skeleton className="h-3.5 w-16" aria-hidden />
  if (usd <= 0) return <span className="text-muted-foreground">—</span>
  return (
    <div className="min-w-0">
      <div className="tabular-nums text-foreground">{compact(usd)}</div>
      {unpledged ? <div className="text-[12px] text-muted-foreground">{t("Not pledged")}</div> : null}
    </div>
  )
}


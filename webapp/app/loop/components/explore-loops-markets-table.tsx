"use client"

import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ChevronDown, ChevronRight, Search } from "@/app/components/icons"
import { Button } from "@/components/ui/button"
import { RowActionContent } from "@/app/components/row-action-content"
import { RowMoreMenu, type RowMoreItem } from "@/app/components/row-more-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { useWalletConnected } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { TokenIcon } from "@/app/components/token-icon"
import { AssetCell, AssetPairIcons } from "@/app/components/asset-cell"
import { HowItWorks } from "@/app/components/how-it-works"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { CHAIN_OPTIONS, chainFilterId } from "@/app/lib/markets/filters"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { tokenDisplayName } from "@/app/lib/markets/token-names"
import { HoverFlip, TokenTickerPriceLabel } from "@/app/lib/ui/token-ticker-price-label"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { localizeFigureLabel } from "@/app/lib/currency/format"
import { loopFeeModeLabel } from "@/app/lib/loop-system/detail"
import { LOOP_CATEGORIES, type LoopCategory } from "@/app/lib/loop-system/categories"
import type { LoopPageData } from "@/app/lib/loop-system/types"
import { RevealSentinel, useProgressiveReveal } from "@/app/lib/ui/use-progressive-reveal"
import { RAIL_FADE_CLASS, useRailFade } from "@/app/lib/ui/use-rail-fade"
import { cn } from "@/lib/utils"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { MorphPart, morphIcon, useMorphSource } from "@/app/components/morph"
import { chainName } from "@/app/lib/chains"
import { CapacityFilled } from "@/app/components/capacity-filled"
import { formatLtvPct } from "@/app/lib/borrow-market-rows"
import {
  HoverActionGroup,
  PhoneFigureCell,
  PhoneFigureMenu,
  SortHeaderButton,
} from "@/app/components/market-table-primitives"
import {
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_INDEX,
  TABLE_HEADER_ROW,
  tableAriaSort,
} from "@/app/lib/ui/table-row-hover"

type LoopRow = LoopPageData["rows"][number]
type LoopTab = "all" | LoopCategory
type LoopSortKey = "protocol" | "asset" | "leverage" | "apy" | "borrowApy" | "swapFeeApr" | "collateralFactor" | "capacityFilled"
/** The one figure a phone row shows, picked in the column header's menu (C42, Josue 7 Dec 2026). Loop has no size
 * column, so it starts on Net APY. */
type LoopPhoneFigure = "apy" | "leverage" | "utilization"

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

/**
 * The Loop table's columns (C28). Collateral and Debt keep their widths, the row ends on its Loop button from lg, and
 * the figure columns share the rest evenly, Fee APR a little wider for its longer header ("Fee APR (24h)"). At the
 * 1120px table that leaves about 112px for each figure column. Phones (C42) keep the #, Collateral and one figure their
 * header's menu picks, as the Lend and Borrow tables do. Literal class names so Tailwind can see them.
 */
/** The # column: 28px on a phone (C42), 48px from sm. */
const LOOP_INDEX_COL = "w-7 sm:w-12"
const LOOP_INDEX_PAD = "pl-1 pr-0 sm:pl-4 sm:pr-2"

export const LOOP_COLUMN_CLASS = {
  // From lg every column has a measured width, so no auto column soaks up the spare room (a ~150px hole opened
  // between Borrowable and Max multiple). Collateral gets the most, as the pair name plus CF is the widest content.
  // Utilization's column shows from md, with its cells: hidden until xl, its ring sat under the Loop button at 1024.
  collateral: "sm:w-[34%] md:w-[30%] lg:w-[21%] xl:w-[22%]",
  deposit: "hidden lg:table-column lg:w-[11%] xl:w-[12%]",
  debt: "hidden sm:table-column sm:w-[148px] lg:w-[15%]",
  leverage: "hidden sm:table-column lg:w-[10%] xl:w-[11%]",
  netApy: "w-[116px] sm:w-auto lg:w-[10%]",
  utilization: "hidden md:table-column lg:w-[12%]",
  action: "hidden lg:table-column lg:w-[150px]",
} as const

/** A guest's columns: no Your deposit, and its share goes to the pair and the figures, so the row still fills to Loop. */
export const LOOP_GUEST_COLUMN_CLASS = {
  ...LOOP_COLUMN_CLASS,
  collateral: "sm:w-[34%] md:w-[30%] lg:w-[25%] xl:w-[26%]",
  debt: "hidden sm:table-column sm:w-[148px] lg:w-[18%]",
  leverage: "hidden sm:table-column lg:w-[12%] xl:w-[13%]",
  netApy: "w-[116px] sm:w-auto lg:w-[12%]",
  utilization: "hidden md:table-column lg:w-[12%] xl:w-[13%]",
} as const

/** A Loop market's id from its page link ("/loop/markets/usdc-gho--gho" opens "usdc-gho--gho"). */
export function loopMarketIdOf(href: string): string {
  const slug = href.slice(href.lastIndexOf("/") + 1)
  try {
    return decodeURIComponent(slug)
  } catch {
    return slug
  }
}

type ExploreLoopsMarketsTableProps = {
  rows: LoopPageData["rows"]
  pageSize: LoopPageData["pageSize"]
}

/**
 * The Loop markets: one table under category tabs (All, Stable, Blue-chip, Smart), with search and a chain filter on
 * the right. Each row links to the market's page, where the user loops.
 */
export function ExploreLoopsMarketsTable({ pageSize, rows }: ExploreLoopsMarketsTableProps) {
  const { t } = useTranslation()
  const searchParams = useSearchParams()
  // Deep links can preselect a tab via ?category=.
  const categoryParam = searchParams?.get("category") ?? ""
  const [tab, setTab] = React.useState<LoopTab>(isLoopCategory(categoryParam) ? categoryParam : "all")
  React.useEffect(() => {
    if (isLoopCategory(categoryParam)) setTab(categoryParam)
  }, [categoryParam])
  const [search, setSearch] = React.useState("")
  // Your deposit shows only to a connected wallet: a guest browsing the loops sees no empty column.
  const connected = useWalletConnected()
  const columns = connected ? LOOP_COLUMN_CLASS : LOOP_GUEST_COLUMN_CLASS
  const [chain, setChain] = React.useState("all")
  const [sortKey, setSortKey] = React.useState<LoopSortKey>("apy")
  const [sortDirection, setSortDirection] = React.useState<"asc" | "desc">("desc")
  const [phoneFigure, setPhoneFigure] = React.useState<LoopPhoneFigure>("apy")
  const phoneFigures = [
    { id: "apy", label: t("Net APY") },
    { id: "leverage", label: t("Max multiple") },
    { id: "utilization", label: t("Utilization") },
  ] as const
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
  const tabRail = useRailFade<HTMLDivElement>({ activeKey: tab, activeSelector: '[role="tab"][aria-selected="true"]' })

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
      {/* From md the tabs, "How it works" and the search share one line, as the Earn and Borrow filter rows do; the
          search gives up width (down to 120px) before anything wraps. */}
      <div className="flex flex-wrap items-center justify-between gap-3 md:flex-nowrap">
        {/* Phones: the tabs stay on one line and scroll sideways, edge to edge of the screen, instead of wrapping;
            each edge with more tabs past it fades, and the selected tab scrolls into view (M2). From sm they wrap. */}
        {/* MB5: the mask's fade alone read as tabs cut off at the screen edge, so the edge with more tabs past it also
            shows a chevron over a fade to the page colour; it is decoration, the tabs stay reachable by scroll. */}
        <div className="relative w-full min-w-0 sm:w-auto">
        <div
          ref={tabRail.ref}
          data-fade={tabRail.fade}
          className={cn(
            "flex w-full min-w-0 flex-nowrap items-center gap-1 overflow-x-auto [scrollbar-width:none] sm:w-auto sm:flex-wrap sm:overflow-visible md:flex-nowrap [&::-webkit-scrollbar]:hidden",
            "max-sm:-mx-3 max-sm:w-[calc(100%+24px)] max-sm:overscroll-x-contain max-sm:px-3",
            RAIL_FADE_CLASS.sm,
          )}
          role="tablist"
          aria-label={t("Loop categories")}
        >
          {tabs.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                // The active fill and the label colour change together over one short step (as the shared pill
                // tabs do); a fill that snapped while the label faded read as a colour flicker on every switch.
                "shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[14px] transition-[color,background-color] duration-150 ease-out motion-reduce:transition-none sm:px-3.5 sm:text-[15px]",
                tab === id ? "bg-field-bottom text-foreground" : "bg-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {id === "all" ? t("All") : loopCategoryLabel(t, id)}
            </button>
          ))}
        </div>
        {tabRail.fade === "right" || tabRail.fade === "both" ? (
          <span
            aria-hidden
            data-testid="loop-tabs-more"
            className="pointer-events-none absolute inset-y-0 -right-3 flex w-12 items-center justify-end bg-gradient-to-l from-background via-background/80 to-transparent pr-1 text-muted-foreground sm:hidden"
          >
            <ChevronRight className="size-4" />
          </span>
        ) : null}
        </div>
        {/* "How it works" just before the search, as Lend's and Borrow's filter rows have it; on phones the row takes
            the full width and the search the room left. */}
        <div className="flex w-full items-center gap-2 sm:w-auto md:min-w-0 md:flex-1 md:justify-end">
          <HowItWorks topic="loop" />
          <label className="relative flex h-9 min-w-0 flex-1 items-center sm:flex-none md:min-w-[120px] md:max-w-[200px] md:flex-1">
            <span className="sr-only">{t("Search loops")}</span>
            <Search aria-hidden className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("Search loops")}
              className="h-9 w-full rounded-full border border-border bg-transparent pl-9 pr-3 text-[14px] outline-none placeholder:text-muted-foreground focus:border-foreground/40 sm:w-[200px] md:w-full"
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
        {rows.length === 0 ? (
          // Nothing listed on this network (a deployment without Loop pools yet), not a filter that hid every row.
          <div className="flex flex-col items-center gap-3 py-16 text-[14px] text-muted-foreground">
            {t("No liquidity pools are listed yet.")}
          </div>
        ) : sortedRows.length === 0 ? (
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
          <table className="w-full table-fixed border-separate border-spacing-0 text-[15px]">
            {/* Separate borders: cells of a collapsed table ignore border-radius, which squared the header strip. */}
            <colgroup>
              <col className={LOOP_INDEX_COL} />
              {/* Collateral and Debt keep fixed widths side by side, and from lg the row ends on its Loop button
                  (C28); the figure columns between share the rest evenly, so no empty band is left at the right
                  edge (Utilization's ring used to end the row well short of it). Fee APR keeps room for its
                  longer header. Phones drop the Debt and Leverage columns: the debt token moves under the pair
                  name and the leverage under the Net APY, whose column is sized to its "Net APY · Leverage"
                  header (M1). */}
              <col className={columns.collateral} />
              {connected ? <col className={columns.deposit} /> : null}
              <col className={columns.debt} />
              <col className={columns.leverage} />
              <col className={columns.netApy} />
              <col className={columns.utilization} />
              <col className={columns.action} />
            </colgroup>
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={LOOP_INDEX_PAD}>#</th>
                <th
                  className="px-3"
                  aria-sort={tableAriaSort(sortKey === "protocol" || sortKey === "collateralFactor", sortDirection)}
                >
                  {/* CF has no column: it is the Collateral sub-line's figure, so it sorts from this header. */}
                  <span className="inline-flex items-center gap-1.5">
                    <SortHeaderButton
                      label={t("Collateral")}
                      active={sortKey === "protocol"}
                      direction={sortDirection}
                      onClick={() => toggleSort("protocol")}
                    />
                    <span aria-hidden className="hidden text-muted-foreground/50 sm:inline">
                      ·
                    </span>
                    <span className="hidden sm:inline-flex">
                      <SortHeaderButton
                        label={t("CF")}
                        active={sortKey === "collateralFactor"}
                        direction={sortDirection}
                        onClick={() => toggleSort("collateralFactor")}
                      />
                    </span>
                  </span>
                </th>
                {connected ? <th className="hidden px-3 lg:table-cell">{t("Your deposit")}</th> : null}
                {header("asset", t("Borrowable"), "hidden sm:table-cell")}
                {header("leverage", t("Max multiple"), "hidden text-right sm:table-cell lg:text-left")}
                {/* Phones: a menu picking the one figure every row shows (C42); Net APY first. */}
                <th
                  className="px-3 text-right lg:text-left max-md:rounded-r-lg max-sm:overflow-hidden max-sm:px-2"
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
                        truncate
                      />
                    }
                  />
                </th>
                {header("capacityFilled", t("Utilization"), "hidden md:table-cell max-lg:rounded-r-lg")}
                {/* Names the action column for screen readers (an empty <th> is not a header), as on Lend and Borrow. */}
                <th className="hidden rounded-r-lg pl-3 pr-4 text-right lg:table-cell">
                  <span className="sr-only">{t("Quick actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, index) => (
                <LoopTableRow key={row.href} row={row} index={index} phoneFigure={phoneFigure} connected={connected} />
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
const LoopTableRow = React.memo(function LoopTableRow({
  row,
  index,
  phoneFigure,
  connected,
}: {
  row: LoopRow
  index: number
  phoneFigure: LoopPhoneFigure
  connected: boolean
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const subline = row.category ? loopCategoryLabel(t, row.category) : loopFeeModeLabel(row.fee, t)
  const collateralFactorLabel =
    row.collateralFactor != null ? `${formatLtvPct(row.collateralFactor * 100)} ${t("CF")}` : null
  const morph = useMorphSource({
    href: row.href,
    // The detail hero's own title, so the hero-first loading state already shows the final text.
    title: translateLoopMarketTitle(t, row.protocol, row.asset),
    icons: [morphIcon(row.token0Symbol), morphIcon(row.token1Symbol)],
    // T4: the hero's chips as MarketHero derives them (every Loop pool is a Uniswap v4 pool with the LoopHook) and
    // its figure as a number, for the detail page's loading shell on a first visit.
    ...(row.tvlUsd !== undefined ? { figureUsd: row.tvlUsd } : {}),
    identity: {
      // The page's row is the network and the address only (UX19); venue and fee tier are in About.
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
  return (
    <tr className="group cursor-pointer transition-colors hover:bg-muted/40">
    <td className={cn("p-0", TABLE_CELL_INDEX)}>{cell(index + 1, LOOP_INDEX_PAD)}</td>
    <td className="p-0">
      {cell(
        // DS1's asset cell (this table's sizes are every table's): the overlapped 32px pair, the protocol over the
        // collateral factor.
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
              {/* The collateral factor ("73% CF"), flipping to the loop type on row hover as the Debt cell's name
                  flips to its price; a touch screen keeps the CF, which has no column of its own. */}
              <span className="hidden truncate sm:block" data-collateral-subline="">
                {collateralFactorLabel ? (
                  <HoverFlip front={collateralFactorLabel} back={subline} touch={collateralFactorLabel} />
                ) : (
                  subline
                )}
              </span>
              {/* Phones have no Debt or Your deposit column: the debt token takes the sub-line, and the wallet's LP in
                  this pool joins it on that one line (a third line stacked the cell: never three lines). */}
              <LoopDepositCell poolSlug={row.poolSlug} phone debtSymbol={row.asset} />
            </>
          }
        />,
        undefined,
        `${row.protocol} · ${formatTokenDisplaySymbol(row.asset)}`,
      )}
    </td>
    {connected ? <td className="hidden p-0 lg:table-cell">{cell(<LoopDepositCell poolSlug={row.poolSlug} />)}</td> : null}
    <td className="hidden p-0 sm:table-cell">
      {cell(
        // The token's name, and under it the ticker flipping to the live price on hover, as on the Earn table (Josue:
        // name big, ticker small). A long name is cut on its one line.
        <AssetCell
          icon={<TokenIcon symbol={row.asset} size="md" eager={index < 4} />}
          name={<span className="block truncate">{tokenDisplayName(row.asset) ?? formatTokenDisplaySymbol(row.asset)}</span>}
          caption={<TokenTickerPriceLabel symbol={row.asset} />}
        />,
      )}
    </td>
    <td className="hidden p-0 text-right tabular-nums sm:table-cell lg:text-left">
      {cell(localizeFigureLabel(row.partnerRewards ?? "—"), "justify-end lg:justify-start")}
    </td>
    <td className="p-0 text-right tabular-nums lg:text-left">
      {cell(
        <PhoneFigureCell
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
    <td className="hidden p-0 md:table-cell">
      {cell(<CapacityFilled value={row.capacityFilledPct} metricLabel={t("Utilization")} />)}
    </td>
    {/* The row ends on its action, as Lend's Deposit and Borrow's Pledge do: Loop opens the market's Loop. */}
    <td className="hidden p-0 lg:table-cell" onClick={(event) => event.stopPropagation()}>
      <div className={cn("flex items-center justify-end pl-3 pr-4", TABLE_BODY_ROW)}>
        <HoverActionGroup className="gap-2">
          <Button
            type="button"
            size="table"
            variant="table-primary"
            className={TABLE_ACTION_BUTTON}
            onClick={(event) => {
              event.stopPropagation()
              router.push(actionPagePath("loop", "loop", { market: loopMarketIdOf(row.href) }))
            }}
          >
            <RowActionContent label={t("Loop")} action="loop" />
          </Button>
          <RowMoreMenu
            label={t("More actions")}
            product="loop"
            items={[...positionItems, { label: t("View details"), icon: "view", href: row.href, group: "navigate" }]}
          />
        </HoverActionGroup>
      </div>
    </td>
    </tr>
  )
})

/** Deleverage and Close, as the phone's Manage sheet: on the wallet's loop in this market when it has one. */
function useLoopPositionItems(row: LoopRow): RowMoreItem[] {
  const { t } = useTranslation()
  const positions = useLoopSessionContextOptional()?.positions
  const looped = positions?.find(
    (position) => position.marketSlug === row.poolSlug && !position.unpledged && position.debtValueUsd > 0,
  )
  const params = { market: loopMarketIdOf(row.href), ...(looped ? { position: looped.id } : {}), return: "/loop" }
  return [
    { label: t("Deleverage"), icon: "deleverage", href: actionPagePath("loop", "deleverage", params) },
    { label: t("Close"), icon: "close", href: actionPagePath("loop", "close", params) },
  ]
}

/**
 * The wallet's LP in this pool (Your deposit), from the Loop session's positions (Sandbox's engine or the chain read
 * the session already makes): its USD value, with a muted "Not pledged" line when it is still in the wallet. A dash
 * with none or no wallet; a skeleton while the positions load. `phone`: one muted line under the pair, only when held.
 */
function LoopDepositCell({
  poolSlug,
  phone = false,
  debtSymbol = "",
}: {
  poolSlug?: string
  phone?: boolean
  /** The phone sub-line's debt token: "Borrowable · USDT", or "USDT · Your deposit $1.2K" with an LP in the pool. */
  debtSymbol?: string
}) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const session = useLoopSessionContextOptional()
  const loading = session != null && !session.positionsLoaded
  const held = (session?.positions ?? []).filter((position) => poolSlug && position.marketSlug === poolSlug)
  const usd = held.reduce((sum, position) => sum + position.collateralValueUsd, 0)
  const unpledged = held.length > 0 && held.every((position) => position.unpledged)
  if (phone) {
    const ticker = formatTokenDisplaySymbol(debtSymbol)
    return (
      <span className="block truncate sm:hidden">
        {loading || usd <= 0
          ? `${t("Borrowable")} · ${ticker}`
          : `${ticker} · ${t("Your deposit")} ${compact(usd)}${unpledged ? ` · ${t("Not pledged")}` : ""}`}
      </span>
    )
  }
  if (loading) {
    return (
      <div className="space-y-1.5" aria-hidden>
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-3 w-12" />
      </div>
    )
  }
  if (usd <= 0) return <span className="text-muted-foreground">—</span>
  return (
    <div className="min-w-0">
      <div className="tabular-nums text-foreground">{compact(usd)}</div>
      {unpledged ? <div className="text-[12px] text-muted-foreground">{t("Not pledged")}</div> : null}
    </div>
  )
}


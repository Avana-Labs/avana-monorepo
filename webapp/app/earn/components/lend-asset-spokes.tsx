"use client"

import { HowItWorks } from "@/app/components/how-it-works"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { CapacityFilled } from "@/app/components/capacity-filled"
import { useRouter, useSearchParams } from "next/navigation"
import { memo, useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { RowActionContent } from "@/app/components/row-action-content"
import { RowMoreMenu, type RowMoreItem } from "@/app/components/row-more-menu"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import {
  TableWalletBalanceCell,
  repayDebtHref,
  swapFromHref,
  useDetailWalletBalances,
  useWalletConnected,
} from "@/app/borrow/_detail/ui/detail-wallet-balances"
import {
  DesktopTableSurface,
  HoverActionGroup,
  PhoneFigureCell,
  PhoneFigureMenu,
  ScrollableTable,
  SortHeaderButton,
} from "@/app/components/market-table-primitives"
import { TokenIcon } from "@/app/components/token-icon"
import type { LendPageData } from "@/app/lib/data/providers/lend"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { cn } from "@/lib/utils"
import {
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_INDEX,
  TABLE_CELL_NUMERIC,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_LEADING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_CELL_SECONDARY,
  TABLE_CELL_SECONDARY_UNCOLORED,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
  TABLE_PHONE_FIGURE_CELL,
  TABLE_PHONE_INDEX_CELL,
  tableAriaSort,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  fittedTableLayouts,
  tableStickyCell,
  SECTION_STICKY_BAR_CLASS,
} from "@/app/lib/ui/table-row-hover"
import { TokenTickerPriceLabel } from "@/app/lib/ui/token-ticker-price-label"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { formatTokenQuantity } from "@/app/lib/lend-system/read-model"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { MarketFiltersBar, MarketFiltersEmptyState } from "@/app/lib/ui/market-filters"
import {
  EMPTY_MARKET_FILTERS,
  LEND_MARKET_OPTIONS,
  buildAssetOptions,
  lendFilterItem,
  matchesMarketFilters,
  type MarketFilterState,
} from "@/app/lib/markets/filters"

const isLendCategory = (value: string) => LEND_MARKET_OPTIONS.some((option) => option.id === value)
import { useCurrency } from "@/app/lib/currency/use-currency"
import { RevealSentinel, useProgressiveReveal } from "@/app/lib/ui/use-progressive-reveal"
import {
  groupedRowsOnFirstScreen,
  groupedRowsReserve,
  useAfterFirstFrame,
  type GroupedRowsLayout,
} from "@/app/lib/navigation/first-screen"
import { formatCompactCurrency, localizeFigureLabel, serverCompactUsd } from "@/app/lib/currency/format"
import { localIconSrc } from "@/app/lib/local-asset-icons"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { MorphPart, morphIcon, useMorphSource } from "@/app/components/morph"
import { chainName } from "@/app/lib/chains"
import { AssetCell } from "@/app/components/asset-cell"
import { ASSET_ICON_CLASS, ASSET_ICON_PX, SECTION_COUNT_CLASS, SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

type AssetRow = LendPageData["assetGroups"][number]["rows"][number] & {
  marketId?: string
  href?: string
  supplyApyLabel?: string
  rewardsApyLabel?: string
  totalApyLabel?: string
  supplyApyValue?: number
  /** What borrowers' collateral risk premiums add to the APY (percentage points): the green "+X%" under it. */
  riskPremiumApyPct?: number
  rewardsApyValue?: number
  totalDepositsLabel?: string
  totalDepositsSecondaryLabel?: string
  totalDepositsSortValue?: number
  totalDepositsTokens?: number
  availableLiquidityTokens?: number
  utilizationLabel?: string
  utilizationValue?: number
  availableLiquidityLabel?: string
  availableLiquiditySecondaryLabel?: string
  availableLiquiditySortValue?: number
}
type AssetGroup = LendPageData["assetGroups"][number]
const LEND_PAGE_SIZE = 12

/**
 * Sort each group's rows by the table's default order (asset name) BEFORE the progressive reveal
 * slices them. Slicing unsorted rows and letting the table sort them put newly revealed rows above
 * rows already on screen, so the list jumped as it grew.
 */
export function orderLendGroupsForReveal(groups: AssetGroup[]): AssetGroup[] {
  return groups.map((group) => ({ ...group, rows: [...group.rows].sort((a, b) => a.name.localeCompare(b.name)) }))
}

/**
 * One naming scheme: each row sits under the Markets filter option it counts toward (BTC Based,
 * ETH Based, Forex Based, …), so a heading's row count always equals that option's count.
 */
export function groupLendRowsByCategory(groups: readonly AssetGroup[]): AssetGroup[] {
  const byCategory = new Map<string, AssetGroup["rows"]>()
  for (const row of groups.flatMap((group) => group.rows)) {
    const id = lendFilterItem(row).markets[0] ?? "utility"
    byCategory.set(id, [...(byCategory.get(id) ?? []), row])
  }
  return LEND_MARKET_OPTIONS.flatMap((option) => {
    const rows = byCategory.get(option.id)
    return rows && rows.length > 0 ? [{ title: option.label, rows } as AssetGroup] : []
  })
}

export function paginateLendAssetGroups(groups: AssetGroup[], page: number, pageSize = LEND_PAGE_SIZE) {
  const start = Math.max(0, page) * pageSize
  const end = start + pageSize
  let cursor = 0
  return groups
    .map((group) => {
      const groupStart = cursor
      const groupEnd = cursor + group.rows.length
      cursor = groupEnd
      const sliceStart = Math.max(0, start - groupStart)
      const sliceEnd = Math.min(group.rows.length, end - groupStart)
      return { ...group, rows: sliceEnd > sliceStart ? group.rows.slice(sliceStart, sliceEnd) : [] }
    })
    .filter((group) => group.rows.length > 0)
}
const DEFAULT_ASSET_GROUPS: AssetGroup[] = []

function AssetIcon({ row, eager = false }: { row: AssetRow; eager?: boolean }) {
  if (row.logoSrc) {
    return (
      <span className={cn("relative flex shrink-0 items-center justify-center bg-transparent", ASSET_ICON_CLASS)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a local icon already at its size */}
        <img
          alt={row.logoAlt ?? `${row.symbol} logo`}
          src={localIconSrc(row.logoSrc)}
          width={ASSET_ICON_PX}
          height={ASSET_ICON_PX}
          className="h-full w-full object-contain"
          // In the same frame as its row, not one later: the file is small and shared by every place that draws the token.
          decoding="sync"
          fetchPriority={eager ? "high" : undefined}
        />
      </span>
    )
  }

  return <TokenIcon symbol={row.symbol} size="md" eager={eager} />
}

/**
 * A row's token amounts at the unit price its caption shows. The USD totals are the reported figures; the server
 * divided them by its own price, and a live quote that lands later (a tokenized stock's) left 15.76K GOOGL at $289
 * reading $5.2M. Dividing by the shown price keeps amount × price = USD on every row.
 */
export function rowTokenAmounts(
  row: Pick<
    AssetRow,
    | "symbol"
    | "unitPriceUsd"
    | "usdTotals"
    | "totalDepositsLabel"
    | "totalDepositsPrimary"
    | "totalDepositsValue"
    | "totalDepositsSortValue"
    | "availableLiquidityLabel"
    | "availableLiquidityPrimary"
    | "availableLiquidityValue"
    | "availableLiquiditySortValue"
    | "totalDepositsTokens"
    | "availableLiquidityTokens"
  >,
  shownPriceUsd: number | undefined,
): { deposits: string; available: string; depositsUsd?: number; availableUsd?: number } {
  const deposits = row.totalDepositsLabel ?? row.totalDepositsPrimary
  const available = row.availableLiquidityLabel ?? row.availableLiquidityPrimary
  const repriced =
    shownPriceUsd !== undefined &&
    Number.isFinite(shownPriceUsd) &&
    shownPriceUsd > 0 &&
    row.unitPriceUsd !== undefined &&
    shownPriceUsd !== row.unitPriceUsd
  if (!repriced) return { deposits, available }
  // The chain's token amounts, valued at the shown price: the detail page's figure (list $898.3K, page $896.63K).
  if (!row.usdTotals && Number.isFinite(row.totalDepositsTokens) && Number.isFinite(row.availableLiquidityTokens)) {
    return {
      deposits,
      available,
      depositsUsd: row.totalDepositsTokens! * shownPriceUsd,
      availableUsd: row.availableLiquidityTokens! * shownPriceUsd,
    }
  }
  const depositsUsd = row.totalDepositsSortValue ?? row.totalDepositsValue
  const availableUsd = row.availableLiquiditySortValue ?? row.availableLiquidityValue
  return {
    deposits: Number.isFinite(depositsUsd) ? formatTokenQuantity(depositsUsd / shownPriceUsd, row.symbol) : deposits,
    available: Number.isFinite(availableUsd)
      ? formatTokenQuantity(availableUsd / shownPriceUsd, row.symbol)
      : available,
  }
}

function useRowTokenAmounts(row: AssetRow) {
  const priceFor = useCanonicalPriceFor()
  return rowTokenAmounts(row, priceFor(row.symbol) ?? row.unitPriceUsd)
}

/** The one figure a phone row shows, picked in the column header's menu (C42). */
type EarnPhoneFigure = "deposits" | "apy" | "available" | "utilization"

function AssetRowView({
  row,
  index,
  delay,
  onDeposit,
  phoneFigure,
}: {
  row: AssetRow
  index: number
  delay: number
  onDeposit?: (marketId: string) => void
  phoneFigure: EarnPhoneFigure
}) {
  const { t } = useTranslation()
  const { ctx } = useCurrency()
  const router = useRouter()
  const wallet = useDetailWalletBalances()
  const marketId = "marketId" in row && typeof row.marketId === "string" ? row.marketId : row.symbol.toLowerCase()
  const detailHref = row.href ?? `/earn/assets/${marketId}`
  const amounts = useRowTokenAmounts(row)
  const depositsUsd =
    amounts.depositsUsd !== undefined ? formatCompactCurrency(amounts.depositsUsd, ctx) : serverCompactUsd(row.totalDepositsSecondaryLabel ?? row.totalDepositsSecondary, ctx)
  const availableUsdLabel =
    amounts.availableUsd !== undefined
      ? formatCompactCurrency(amounts.availableUsd, ctx)
      : serverCompactUsd(row.availableLiquiditySecondaryLabel ?? row.availableLiquiditySecondary, ctx)
  // The green "+X%" under the APY: the part of it borrowers' collateral risk premiums pay (hidden at none).
  const premiumLabel = riskPremiumLabel(row.riskPremiumApyPct)
  const premium = premiumLabel ? (
    <div className={cn(TABLE_CELL_SECONDARY_UNCOLORED, "tabular-nums text-success rtl:text-right")} data-testid="risk-premium-label">
      {premiumLabel}
    </div>
  ) : null
  const morph = useMorphSource({
    href: detailHref,
    title: row.name,
    subtitle: row.symbol,
    icons: [morphIcon(row.symbol, row.logoSrc)],
    figure: depositsUsd,
    // T4: the hero's figure as a number and its chips (network and venue as the page derives them), so the detail
    // page's loading shell draws them as the page does on a first visit.
    figureUsd: row.totalDepositsValue,
    identity: {
      // The page's row is the network and the address only (UX19).
      chainLabel: row.chainId ? (chainName(row.chainId) ?? `Chain ${row.chainId}`) : "—",
    },
  })
  return (
    <tr
    className={`${TABLE_BODY_ROW} asset-swap group cursor-pointer transition-colors`}
    style={{ animationDelay: `${delay}ms` }}
    {...morph.handlers}
    onClick={() => router.push(detailHref, { transitionTypes: [NAV_FORWARD] })}
    >
    <td
      className={cn(
        TABLE_CELL_PADDING_LEADING,
        TABLE_CELL_INDEX,
        TABLE_PHONE_INDEX_CELL,
        LEND_TABLE_LAYOUT.cell.index,
        TABLE_ROW_HOVER_BG,
      )}
    >
      {index + 1}
    </td>
    <td className={cn(TABLE_CELL_PADDING, tableStickyCell("body"))}>
      {/* DS1's asset cell: the 32px icon, the name over the ticker (flipping to the price on hover). */}
      <AssetCell
        icon={
          <MorphPart morphKey={morph.morphKey} part="icon" on={morph.on}>
            <AssetIcon row={row} eager={index < 2} />
          </MorphPart>
        }
        name={
          <MarketDetailLink
            href={detailHref}
            onClick={(event) => event.stopPropagation()}
            className="block rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
          >
            <MorphPart morphKey={morph.morphKey} part="title" on={morph.on}>
              <span className="block truncate">{row.name}</span>
            </MorphPart>
          </MarketDetailLink>
        }
        caption={<TokenTickerPriceLabel symbol={row.symbol} unitPriceUsd={row.unitPriceUsd} />}
        // DS1: a long name ("Coinbase Wrapped ETH") stays whole on one line; the column widens rather than stack 3 lines.
        wrap
      />
    </td>

    {wallet.connected ? (
      <td className={cn(TABLE_CELL_PADDING, LEND_TABLE_LAYOUT.cell.wallet, TABLE_ROW_HOVER_BG)}>
        <TableWalletBalanceCell wallet={wallet} symbol={row.symbol} />
      </td>
    ) : null}

    {/* The APY; a phone shows the one figure its header's menu picks instead (C42). */}
    <td className={cn(TABLE_CELL_PADDING, TABLE_CELL_NUMERIC, TABLE_PHONE_FIGURE_CELL, TABLE_ROW_HOVER_BG)}>
      <PhoneFigureCell
        phone={
          phoneFigure === "utilization" ? (
            <CapacityFilled
              value={row.utilizationValue === undefined ? undefined : row.utilizationValue * 100}
              metricLabel={t("Utilization")}
              size="sm"
            />
          ) : phoneFigure === "apy" ? (
            <>
              {localizeFigureLabel(row.supplyApyLabel ?? row.apy)}
              {premium}
            </>
          ) : phoneFigure === "available" ? (
            availableUsdLabel
          ) : (
            depositsUsd
          )
        }
        desktop={
          <>
            {localizeFigureLabel(row.supplyApyLabel ?? row.apy)}
            {premium}
          </>
        }
      />
    </td>

    <td className={cn(TABLE_CELL_PADDING, LEND_TABLE_LAYOUT.cell.deposits, TABLE_ROW_HOVER_BG)}>
      <div className={TABLE_CELL_NUMERIC}>{localizeFigureLabel(amounts.deposits)}</div>
      <MorphPart morphKey={morph.morphKey} part="figure" on={morph.on}>
        <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>{depositsUsd}</div>
      </MorphPart>
    </td>

    <td className={cn(TABLE_CELL_PADDING, LEND_TABLE_LAYOUT.cell.utilization, TABLE_ROW_HOVER_BG)}>
      <CapacityFilled
        value={row.utilizationValue === undefined ? undefined : row.utilizationValue * 100}
        metricLabel={t("Utilization")}
      />
    </td>

    <td className={cn(TABLE_CELL_PADDING, LEND_TABLE_LAYOUT.cell.available, TABLE_ROW_HOVER_BG)}>
      <div className={TABLE_CELL_NUMERIC}>{localizeFigureLabel(amounts.available)}</div>
      <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>
        {availableUsdLabel}
      </div>
    </td>

    <td
      className={cn(TABLE_CELL_PADDING_TRAILING, "text-right", LEND_TABLE_LAYOUT.cell.action, TABLE_ROW_HOVER_RIGHT)}
      onClick={(event) => event.stopPropagation()}
    >
      {onDeposit ? (
        <HoverActionGroup className="gap-2">
        <Button
          type="button"
          size="table"
          variant="table-primary"
          className={TABLE_ACTION_BUTTON}
          onClick={(e) => {
            e.stopPropagation()
            onDeposit(marketId)
          }}
        >
          <RowActionContent label={t("Deposit")} action="deposit" />
        </Button>
        <RowMoreMenu label={t("More actions")} product="earn" items={lendRowMenu(t, wallet, row.symbol, marketId, detailHref)} />
        </HoverActionGroup>
      ) : null}
    </td>
    </tr>
  )
}

/**
 * An Earn row's "⋯" menu: the phone's Manage actions (Withdraw, and Repay with a debt in the asset), then its pages
 * (View details, Swap). Deposit is the row's button, so it is not repeated.
 */
function lendRowMenu(
  t: (key: string) => string,
  wallet: ReturnType<typeof useDetailWalletBalances>,
  symbol: string,
  marketId: string,
  detailHref: string,
): RowMoreItem[] {
  const debt = wallet.debtIn(symbol)
  const swap = swapFromHref(symbol, "/earn")
  return [
    { label: t("Withdraw"), icon: "withdraw", href: actionPagePath("lend", "withdraw", { market: marketId, return: "/earn" }) },
    ...(debt ? [{ label: `${t("Repay")} ${symbol}`, icon: "repay", href: repayDebtHref(debt, "/earn") }] : []),
    { label: t("View details"), icon: "view", href: detailHref, group: "navigate" },
    ...(swap ? [{ label: `${t("Swap")} ${symbol}`, icon: "swap", group: "navigate" as const, href: swap }] : []),
  ]
}

/**
 * The Lend table's columns (M1, C42): the full table from xl, and below it only what fits whole. Phones keep the #, the
 * asset and one figure their header's menu picks (APY first, as Loop opens on Net APY, or Total Deposits, Available, Utilization); sm adds Total
 * deposits, md the Deposit action, lg Utilization and Available. A phone reaches Deposit on the asset's page.
 */
const LEND_LAYOUTS = fittedTableLayouts(
  {
    index: { kind: "index", phonePx: 28 },
    asset: { kind: "identityMarket", contentPx: 221 },
    wallet: { kind: "metric", from: "xl", contentPx: 122 },
    apy: { kind: "rate", phonePx: 116, contentPx: 76 },
    deposits: { kind: "amount", from: "sm", contentPx: 140 },
    utilization: { kind: "ring", from: "lg", contentPx: 104 },
    available: { kind: "amount", from: "lg", contentPx: 133 },
    action: { kind: "actionMore", from: "md" },
  },
  // Wallet balance shows only to a connected wallet; a guest's table shares its room among the rest.
  "wallet",
)
export const LEND_TABLE_LAYOUT = LEND_LAYOUTS.full

type SectionSortKey = "asset" | "supplyApy" | "totalDeposits" | "utilization" | "availableLiquidity"
/** How one group's table is sorted and which figure its phone rows show. Held by the list, so it outlives the group's rows. */
type SectionView = { sortKey: SectionSortKey; sortDirection: "asc" | "desc"; phoneFigure: EarnPhoneFigure }
const DEFAULT_SECTION_VIEW: SectionView = { sortKey: "asset", sortDirection: "asc", phoneFigure: "apy" }

/**
 * The groups as a click's first frame measures them (first-screen.tsx): the first title starts no higher than this,
 * then each group is its title and column names, its rows, and the gap to the next.
 */
const EARN_GROUPS_LAYOUT: GroupedRowsLayout = { abovePx: 440, headPx: 101, rowPx: 66, gapPx: 56 }

const AssetSection = memo(function AssetSection({
  title,
  subtitle,
  rows,
  limit,
  view,
  onViewChange,
  onDeposit,
}: {
  title: string
  subtitle?: string
  rows: AssetRow[]
  /** How many of the sorted rows to draw (a click's first frame draws those on screen); all without it. */
  limit?: number
  view: SectionView
  onViewChange: (title: string, view: SectionView) => void
  onDeposit?: (marketId: string) => void
}) {
  const { t } = useTranslation()
  const { sortKey, sortDirection, phoneFigure } = view
  const setPhoneFigure = (next: EarnPhoneFigure) => onViewChange(title, { ...view, phoneFigure: next })
  const connected = useWalletConnected()
  const layout = connected ? LEND_LAYOUTS.full : LEND_LAYOUTS.without
  const phoneFigures = [
    { id: "apy", label: t("APY") },
    { id: "deposits", label: t("Total Deposits") },
    { id: "available", label: t("Available") },
    { id: "utilization", label: t("Utilization") },
  ] as const

  const toggleSort = (nextKey: typeof sortKey) => {
    if (sortKey === nextKey) {
      onViewChange(title, { ...view, sortDirection: sortDirection === "asc" ? "desc" : "asc" })
      return
    }
    onViewChange(title, { ...view, sortKey: nextKey, sortDirection: nextKey === "asset" ? "asc" : "desc" })
  }

  const sortedRows = useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1

    return [...rows].sort((a, b) => {
      switch (sortKey) {
        case "supplyApy":
          return ((a.supplyApyValue ?? a.apyValue / 100) - (b.supplyApyValue ?? b.apyValue / 100)) * direction
        case "totalDeposits":
          return (
            ((a.totalDepositsSortValue ?? a.totalDepositsValue ?? 0) -
              (b.totalDepositsSortValue ?? b.totalDepositsValue ?? 0)) *
            direction
          )
        case "utilization":
          return ((a.utilizationValue ?? 0) - (b.utilizationValue ?? 0)) * direction
        case "availableLiquidity":
          return (
            ((a.availableLiquiditySortValue ?? a.availableLiquidityValue ?? 0) -
              (b.availableLiquiditySortValue ?? b.availableLiquidityValue ?? 0)) *
            direction
          )
        case "asset":
        default:
          return a.name.localeCompare(b.name) * direction
      }
    })
  }, [rows, sortDirection, sortKey])

  const sortHeader = (key: typeof sortKey, label: string, hint?: string, truncate?: boolean) => (
    <SortHeaderButton
      label={label}
      hint={hint}
      active={sortKey === key}
      direction={sortDirection}
      onClick={() => toggleSort(key)}
      truncate={truncate}
    />
  )

  // Every group renders its rows right away: the page reveal already limits how many rows mount, and
  // a lazily mounted group showed only its heading over a tall blank placeholder until scrolled to.
  return (
    <section className="space-y-5">
      {/* Sticky like the Borrow spoke headers: each asset-group title hangs flush under the
          site header while its own table scrolls under it, then the next group's title takes over. */}
      <div className={cn(SECTION_STICKY_BAR_CLASS, "flex flex-col gap-3 py-2 md:flex-row md:items-end md:justify-between")}>
        <div>
          <h2 className={SECTION_TITLE_CLASS}>{t(title)}</h2>
          {subtitle ? <p className={SECTION_COUNT_CLASS}>{t(subtitle)}</p> : null}
        </div>
      </div>

      <DesktopTableSurface className="!rounded-none">
        {/* One set of column positions for every group's table (APY at 681/714/674/689px at 1920). */}
        <ScrollableTable layout={layout}>
          <thead>
            <tr className={TABLE_HEADER_ROW}>
              <th className={cn(TABLE_HEADER_CELL, "pl-6 pr-3", TABLE_PHONE_INDEX_CELL, LEND_TABLE_LAYOUT.header.index)}>
                #
              </th>
              <th
                className={cn(TABLE_HEADER_CELL, "px-4", tableStickyCell("header"), LEND_TABLE_LAYOUT.header.asset)}
                aria-sort={tableAriaSort(sortKey === "asset", sortDirection)}
              >
                {sortHeader("asset", t("Asset"), t("The token you can deposit to earn yield."))}
              </th>
              {connected ? (
                <th className={cn(TABLE_HEADER_CELL, "px-4", LEND_TABLE_LAYOUT.header.wallet)}>
                  {t("Wallet balance")}
                </th>
              ) : null}
              <th
                className={cn(TABLE_HEADER_CELL, "px-4", TABLE_PHONE_FIGURE_CELL, LEND_TABLE_LAYOUT.header.apy)}
                aria-sort={tableAriaSort(sortKey === "supplyApy", sortDirection)}
              >
                {/* Phones: a menu picking the one figure every row shows (C42); APY first (SM-16). */}
                <PhoneFigureMenu
                  options={phoneFigures}
                  value={phoneFigure}
                  onChange={setPhoneFigure}
                  desktop={sortHeader(
                    "supplyApy",
                    t("APY"),
                    t("Annual percentage yield you earn by depositing this asset. The green figure under it is the risk premium, paid on top."),
                    true,
                  )}
                />
              </th>
              <th
                className={cn(TABLE_HEADER_CELL, "px-4", LEND_TABLE_LAYOUT.header.deposits)}
                aria-sort={tableAriaSort(sortKey === "totalDeposits", sortDirection)}
              >
                {sortHeader(
                  "totalDeposits",
                  t("Total Deposits"),
                  t("Total amount deposited to this market by all users."),
                )}
              </th>
              <th
                className={cn(TABLE_HEADER_CELL, "px-4", LEND_TABLE_LAYOUT.header.utilization)}
                aria-sort={tableAriaSort(sortKey === "utilization", sortDirection)}
              >
                {sortHeader(
                  "utilization",
                  t("Utilization"),
                  t(
                    "Share of supplied funds currently borrowed. Higher usage raises rates and can delay withdrawals.",
                  ),
                )}
              </th>
              <th
                className={cn(TABLE_HEADER_CELL, "px-4", LEND_TABLE_LAYOUT.header.available)}
                aria-sort={tableAriaSort(sortKey === "availableLiquidity", sortDirection)}
              >
                {sortHeader(
                  "availableLiquidity",
                  t("Available"),
                  t("Funds not currently borrowed, available to withdraw or borrow."),
                )}
              </th>
              <th className={cn(TABLE_HEADER_CELL, "px-4 pr-5 text-right", LEND_TABLE_LAYOUT.header.action)}>
                {/* Names the action column for screen readers (an empty <th> isn't a header). */}
                <span className="sr-only">{t("Quick actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody key={`${title}-${sortKey}-${sortDirection}`} className="divide-y divide-border dark:divide-white/6">
            {sortedRows.length > 0 ? (
              (limit === undefined ? sortedRows : sortedRows.slice(0, limit)).map((row, index) => (
                <AssetRowView
                  key={row.market}
                  row={row}
                  index={index}
                  delay={index * 40}
                  onDeposit={onDeposit}
                  phoneFigure={phoneFigure}
                />
              ))
            ) : (
              <tr>
                <td
                  className="px-6 py-10 text-[12px] text-muted-foreground dark:text-white/60"
                  colSpan={layout.widths.length}
                >
                  {t("No assets match these filters.")}
                </td>
              </tr>
            )}
          </tbody>
        </ScrollableTable>
      </DesktopTableSurface>
    </section>
  )
})

export function LendAssetSpokes({
  groups = DEFAULT_ASSET_GROUPS,
  onDeposit,
}: {
  groups?: LendPageData["assetGroups"]
  onDeposit?: (marketId: string) => void
}) {
  const { t } = useTranslation()
  const searchParams = useSearchParams()
  const [search, setSearch] = useState("")
  // Deep links (e.g. the header mega-menu's "View all") can preselect a Markets category via ?category=.
  const [filters, setFilters] = useState<MarketFilterState>(() => {
    const param = searchParams?.get("category")
    return { ...EMPTY_MARKET_FILTERS, markets: param && isLendCategory(param) ? [param] : [] }
  })

  // Deep links from the header mega-menu ("View all") keep the Markets filter in sync when the
  // query changes on this same page; the #markets hash on the link handles scrolling here.
  const categoryParam = searchParams?.get("category")
  useEffect(() => {
    if (categoryParam && isLendCategory(categoryParam)) {
      setFilters((current) => ({ ...current, markets: [categoryParam] }))
    }
  }, [categoryParam])

  const allRows = useMemo(() => groups.flatMap((group) => group.rows), [groups])
  const filterItems = useMemo(() => allRows.map((row) => lendFilterItem(row)), [allRows])
  const assetOptions = useMemo(() => buildAssetOptions(allRows), [allRows])
  // Only the categories this network lists: an option that can never match reads as broken ("Smart Lend 0").
  const lendMarketOptions = useMemo(() => {
    const present = new Set(filterItems.flatMap((item) => item.markets))
    return LEND_MARKET_OPTIONS.filter((option) => present.has(option.id))
  }, [filterItems])

  const filteredGroups = useMemo(() => {
    const query = search.trim().toLowerCase()

    const filtered = groupLendRowsByCategory(groups)
      .map((group) => {
        const rows = group.rows.filter((row) => {
          const matchesSearch =
            query.length === 0 || row.name.toLowerCase().includes(query) || row.symbol.toLowerCase().includes(query)
          return matchesSearch && matchesMarketFilters(lendFilterItem(row), filters)
        })

        return { ...group, rows }
      })
      .filter((group) => group.rows.length > 0)
    return orderLendGroupsForReveal(filtered)
  }, [groups, search, filters])
  const totalRows = filteredGroups.reduce((sum, group) => sum + group.rows.length, 0)

  // Reveal assets on scroll instead of paginating: only the first chunk of rows
  // (sliced across the ordered groups) renders up front, then the sentinel eases
  // in the rest as the user scrolls down.
  const { visibleCount, hasMore, isRevealing, sentinelRef } = useProgressiveReveal({
    total: totalRows,
    chunkSize: LEND_PAGE_SIZE,
    resetKey: `${JSON.stringify(filters)}|${search.trim().toLowerCase()}`,
  })
  const revealedGroups = useMemo(
    () => paginateLendAssetGroups(filteredGroups, 0, visibleCount),
    [filteredGroups, visibleCount],
  )
  // A click's first frame draws the rows on screen; the rest follow it, in the room held for them.
  const whole = useAfterFirstFrame()
  const firstFrame = useMemo(() => {
    if (whole) return null
    const sizes = revealedGroups.map((group) => group.rows.length)
    const drawn = groupedRowsOnFirstScreen(sizes, EARN_GROUPS_LAYOUT)
    // Less one gap: the box that holds the room is itself set one gap below the last group.
    return { drawn, reservePx: groupedRowsReserve(sizes, drawn, EARN_GROUPS_LAYOUT) - EARN_GROUPS_LAYOUT.gapPx }
  }, [revealedGroups, whole])
  const [views, setViews] = useState<Record<string, SectionView>>({})
  const setView = useCallback((title: string, view: SectionView) => setViews((current) => ({ ...current, [title]: view })), [])

  return (
    <section
      id="markets"
      className="mt-6 scroll-mt-24 space-y-8 sm:mt-[38px] sm:space-y-[58px]"
      style={{ overflowAnchor: "none" }}
    >
      <div className="py-2.5">
        <MarketFiltersBar
          items={filterItems}
          value={filters}
          onChange={setFilters}
          marketOptions={lendMarketOptions}
          assetOptions={assetOptions}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder={t("Search assets")}
          trailing={<HowItWorks topic="lend" />}
        />
      </div>

      {/* At least one screen tall, so narrowing the filters never shortens the page enough to
          force the browser to pull the scroll position back. */}
      <div className="min-h-[100svh] space-y-14">
        {revealedGroups.length > 0 ? (
          revealedGroups.map((group, index) => firstFrame && !firstFrame.drawn[index] ? null : (
            <div key={group.title} className="space-y-8">
              <AssetSection
                title={group.title}
                subtitle={group.subtitle}
                rows={group.rows}
                limit={firstFrame?.drawn[index]}
                view={views[group.title] ?? DEFAULT_SECTION_VIEW}
                onViewChange={setView}
                onDeposit={onDeposit}
              />
              {group.title === "ETH Based" ? (
                <div className="flex justify-center">
                  <div className="h-px w-full max-w-[980px] bg-gradient-to-r from-transparent via-border/80 to-transparent dark:via-white/10" />
                </div>
              ) : null}
            </div>
          ))
        ) : allRows.length === 0 ? (
          // Nothing listed on this network yet, not a filter that hid every asset.
          <div role="status" className="py-16 text-center text-[14px] text-muted-foreground">
            {t("No data available yet.")}
          </div>
        ) : (
          <MarketFiltersEmptyState
            message={t("No assets match these filters.")}
            onClear={() => {
              setFilters(EMPTY_MARKET_FILTERS)
              setSearch("")
            }}
          />
        )}
        {firstFrame && firstFrame.reservePx > 0 ? <div aria-hidden style={{ height: firstFrame.reservePx }} /> : null}
      </div>

      {hasMore ? <RevealSentinel sentinelRef={sentinelRef} active={isRevealing} /> : null}
    </section>
  )
}

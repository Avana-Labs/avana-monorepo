"use client"

import { HowItWorks } from "@/app/components/how-it-works"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { CapacityFilled } from "@/app/components/capacity-filled"
import { useRouter, useSearchParams } from "next/navigation"
import { memo, useCallback, useEffect, useMemo, useState } from "react"
import { RowMoreMenu, type RowMoreItem } from "@/app/components/row-more-menu"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { resolveLendMarketId } from "@/app/lib/lend-system/market-ids"
import {
  TableWalletBalanceCell,
  repayDebtHref,
  swapFromHref,
  useDetailWalletBalances,
  type DetailWalletBalances,
} from "@/app/borrow/_detail/ui/detail-wallet-balances"
import {
  DesktopTableSurface,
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
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
  TABLE_PHONE_FIGURE_CELL,
  tableAriaSort,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  fittedTableLayouts,
  tableStickyCell,
  SECTION_STICKY_BAR_CLASS,
} from "@/app/lib/ui/table-row-hover"
import {
  LIST_ACTION_BUTTON,
  LIST_ACTIONS,
  LIST_CAPTION,
  LIST_FIGURE,
  LIST_FIGURE_CELL,
  LIST_FIGURE_SUB,
  LIST_FIGURE_SUB_UNCOLORED,
  LIST_MORE,
  LIST_NAME,
  LIST_RING,
  LIST_ROW,
  listCents,
} from "@/app/lib/ui/market-list-table"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { TokenTickerPriceLabel } from "@/app/lib/ui/token-ticker-price-label"
import { nameRepeatsTicker } from "@/app/lib/markets/token-names"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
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
import { ASSET_ICON_CLASS, ASSET_ICON_PX, SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { knownMarketHref, marketHref } from "@/app/lib/market-address/book"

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

export function orderLendGroupsForReveal(groups: AssetGroup[]): AssetGroup[] {
  return groups.map((group) => ({ ...group, rows: [...group.rows].sort((a, b) => a.name.localeCompare(b.name)) }))
}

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
          decoding="sync"
          fetchPriority={eager ? "high" : "low"}
        />
      </span>
    )
  }

  return <TokenIcon symbol={row.symbol} size="md" eager={eager} />
}

/** A row's token amounts at the unit price its caption shows. */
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

/** A row's Total Deposits in USD, at the unit price its caption shows. */
function rowDepositsUsd(row: AssetRow, shownPriceUsd: number | undefined): number {
  const usd = rowTokenAmounts(row, shownPriceUsd).depositsUsd ?? row.totalDepositsSortValue ?? row.totalDepositsValue
  return Number.isFinite(usd) ? usd : 0
}

function useRowTokenAmounts(row: AssetRow) {
  const priceFor = useCanonicalPriceFor()
  return rowTokenAmounts(row, priceFor(row.symbol) ?? row.unitPriceUsd)
}

type EarnPhoneFigure = "deposits" | "apy" | "available" | "utilization"

function AssetRowView({
  row,
  index,
  delay,
  onDeposit,
  phoneFigure,
  wallet,
}: {
  row: AssetRow
  index: number
  delay: number
  onDeposit?: (marketId: string) => void
  phoneFigure: EarnPhoneFigure
  /** The wallet its list read once: rows never each read it again. */
  wallet: DetailWalletBalances
}) {
  const { t } = useTranslation()
  const { ctx } = useCurrency()
  const router = useRouter()
  const marketId = "marketId" in row && typeof row.marketId === "string" ? row.marketId : row.symbol.toLowerCase()
  const detailHref = knownMarketHref("earn", marketId) ?? row.href ?? marketHref("earn", marketId)
  const amounts = useRowTokenAmounts(row)
  const depositsUsd =
    amounts.depositsUsd !== undefined ? formatCompactCurrency(amounts.depositsUsd, ctx) : serverCompactUsd(row.totalDepositsSecondaryLabel ?? row.totalDepositsSecondary, ctx)
  const availableUsdLabel =
    amounts.availableUsd !== undefined
      ? formatCompactCurrency(amounts.availableUsd, ctx)
      : serverCompactUsd(row.availableLiquiditySecondaryLabel ?? row.availableLiquiditySecondary, ctx)
  const premiumLabel = riskPremiumLabel(row.riskPremiumApyPct)
  const premium = premiumLabel ? (
    <div className={cn(LIST_FIGURE_SUB_UNCOLORED, "text-success")} data-testid="risk-premium-label">
      {premiumLabel}
    </div>
  ) : null
  const morph = useMorphSource({
    href: detailHref,
    title: row.name,
    subtitle: row.symbol,
    icons: [morphIcon(row.symbol, row.logoSrc)],
    figure: depositsUsd,
    figureUsd: row.totalDepositsValue,
    identity: {
      chainLabel: row.chainId ? (chainName(row.chainId) ?? `Chain ${row.chainId}`) : "—",
    },
  })
  const apy = localizeFigureLabel(row.supplyApyLabel ?? row.apy)
  return (
    <tr
    className={`${LIST_ROW} asset-swap group cursor-pointer transition-colors`}
    style={{ animationDelay: `${delay}ms` }}
    {...morph.handlers}
    onClick={() => router.push(detailHref, { transitionTypes: [NAV_FORWARD] })}
    >
    <td className={cn(TABLE_CELL_PADDING, tableStickyCell("body"))}>
      {/* The shared asset cell: the 32px icon, the name over the ticker (flipping to the price on hover). */}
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
        // A name that is its ticker ("GHO") is not printed twice: the line under it is the price, as on Leverage.
        caption={
          <TokenTickerPriceLabel
            symbol={row.symbol}
            unitPriceUsd={row.unitPriceUsd}
            noTicker={nameRepeatsTicker(row.name, formatTokenDisplaySymbol(row.symbol))}
          />
        }
        nameClassName={LIST_NAME}
        captionClassName={LIST_CAPTION}
        wrap
      />
    </td>

    {wallet.connected ? (
      <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE_CELL, LEND_TABLE_LAYOUT.cell.wallet, TABLE_ROW_HOVER_BG)}>
        <TableWalletBalanceCell wallet={wallet} symbol={row.symbol} look="list" />
      </td>
    ) : null}

    {/* The APY; a phone shows the one figure its header's menu picks instead. */}
    <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE, LIST_FIGURE_CELL, TABLE_PHONE_FIGURE_CELL, TABLE_ROW_HOVER_BG)}>
      <PhoneFigureCell
        phone={
          phoneFigure === "utilization" ? (
            <CapacityFilled
              value={row.utilizationValue === undefined ? undefined : row.utilizationValue * 100}
              metricLabel={t("Utilization")}
              size="sm"
              className={LIST_RING}
            />
          ) : phoneFigure === "apy" ? (
            <>
              {apy}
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
            <FitFigure value={apy} />
            {premium}
          </>
        }
      />
    </td>

    <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE_CELL, LEND_TABLE_LAYOUT.cell.deposits, TABLE_ROW_HOVER_BG)}>
      <div className={LIST_FIGURE}>
        <FitFigure value={localizeFigureLabel(amounts.deposits)} />
      </div>
      <MorphPart morphKey={morph.morphKey} part="figure" on={morph.on}>
        <div className={LIST_FIGURE_SUB}>
          <FitFigure value={depositsUsd} />
        </div>
      </MorphPart>
    </td>

    <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE_CELL, LEND_TABLE_LAYOUT.cell.utilization, TABLE_ROW_HOVER_BG)}>
      <CapacityFilled
        value={row.utilizationValue === undefined ? undefined : row.utilizationValue * 100}
        metricLabel={t("Utilization")}
        className={LIST_RING}
      />
    </td>

    <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE_CELL, LEND_TABLE_LAYOUT.cell.available, TABLE_ROW_HOVER_BG)}>
      <div className={LIST_FIGURE}>
        <FitFigure value={localizeFigureLabel(amounts.available)} />
      </div>
      <div className={LIST_FIGURE_SUB}>
        <FitFigure value={availableUsdLabel} />
      </div>
    </td>

    <td
      className={cn(TABLE_CELL_PADDING_TRAILING, LEND_TABLE_LAYOUT.cell.action, TABLE_ROW_HOVER_RIGHT)}
      onClick={(event) => event.stopPropagation()}
    >
      {onDeposit ? (
        <div className={LIST_ACTIONS}>
          <button
            type="button"
            className={LIST_ACTION_BUTTON}
            onClick={(e) => {
              e.stopPropagation()
              onDeposit(marketId)
            }}
          >
            {t("Deposit")}
          </button>
          <RowMoreMenu
            label={t("More actions")}
            product="earn"
            className={LIST_MORE}
            items={lendRowMenu(t, wallet, row.symbol, marketId, detailHref)}
          />
        </div>
      ) : null}
    </td>
    </tr>
  )
}

export function lendRowMenu(
  t: (key: string) => string,
  wallet: ReturnType<typeof useDetailWalletBalances>,
  symbol: string,
  marketId: string,
  detailHref: string,
): RowMoreItem[] {
  const debt = wallet.debtIn(symbol)
  const swap = swapFromHref(symbol, "/earn")
  // Withdraw only with a deposit here, as the phone bar's Manage: a guest or an empty wallet has nothing to take out.
  const deposited = wallet.hasDeposit(marketId) || wallet.hasDeposit(resolveLendMarketId(marketId))
  return [
    ...(deposited
      ? [{ label: t("Withdraw"), icon: "withdraw", href: actionPagePath("lend", "withdraw", { market: marketId, return: "/earn" }) }]
      : []),
    ...(debt ? [{ label: `${t("Repay")} ${symbol}`, icon: "repay", href: repayDebtHref(debt, "/earn") }] : []),
    { label: t("View details"), icon: "view", href: detailHref, group: "navigate" },
    ...(swap ? [{ label: `${t("Swap")} ${symbol}`, icon: "swap", group: "navigate" as const, href: swap }] : []),
  ]
}

const LEND_LAYOUTS = fittedTableLayouts(
  {
    asset: { kind: "identityMarket", contentPx: 221 },
    wallet: { kind: "metric", from: "xl", contentPx: 122 },
    apy: { kind: "rate", phonePx: 116, contentPx: 76 },
    deposits: { kind: "amount", from: "sm", contentPx: 140 },
    utilization: { kind: "ring", from: "lg", contentPx: 104 },
    available: { kind: "amount", from: "lg", contentPx: 133 },
    // Below lg the page acts from its one pinned bar: no row buttons.
    action: { kind: "actionMore", from: "lg" },
  },
  "wallet",
)
export const LEND_TABLE_LAYOUT = LEND_LAYOUTS.full

type SectionSortKey = "asset" | "wallet" | "supplyApy" | "totalDeposits" | "utilization" | "availableLiquidity"
type SectionView = { sortKey: SectionSortKey; sortDirection: "asc" | "desc"; phoneFigure: EarnPhoneFigure }
const DEFAULT_SECTION_VIEW: SectionView = { sortKey: "asset", sortDirection: "asc", phoneFigure: "apy" }

const EARN_GROUPS_LAYOUT: GroupedRowsLayout = { abovePx: 440, headPx: 101, rowPx: 62, gapPx: 56 }

const AssetSection = memo(function AssetSection({
  title,
  totalUsd,
  rows,
  limit,
  view,
  onViewChange,
  onDeposit,
}: {
  title: string
  /** What the group's rows hold in all (their Total Deposits), beside its title. */
  totalUsd: number
  rows: AssetRow[]
  limit?: number
  view: SectionView
  onViewChange: (title: string, view: SectionView) => void
  onDeposit?: (marketId: string) => void
}) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const { sortKey, sortDirection, phoneFigure } = view
  const setPhoneFigure = (next: EarnPhoneFigure) => onViewChange(title, { ...view, phoneFigure: next })
  const wallet = useDetailWalletBalances()
  const connected = wallet.connected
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
        case "wallet":
          // A wallet that left takes the column with it: the rows fall back to their names.
          if (!wallet.connected) return a.name.localeCompare(b.name) * direction
          return ((wallet.token(a.symbol).usd ?? 0) - (wallet.token(b.symbol).usd ?? 0)) * direction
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
  }, [rows, sortDirection, sortKey, wallet])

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

  // Every group renders its rows right away: the page reveal already limits how many rows mount, and a lazily mounted group showed only its heading over a tall blank placeholder until scrolled to.
  return (
    <section className="space-y-5">
      {/* Sticky like the Borrow spoke headers: each asset-group title hangs flush under the
          site header while its own table scrolls under it, then the next group's title takes over. */}
      <div className={cn(SECTION_STICKY_BAR_CLASS, "flex flex-col gap-3 py-2 md:flex-row md:items-end md:justify-between")}>
        <h2 className={SECTION_TITLE_CLASS}>
          {/* Its own run, and the dot outside the figure, so in a right-to-left page a Latin end ("BTC") never joins the figure. */}
          <bdi>{t(title)}</bdi>
          {" · "}
          <span className="tabular-nums">{listCents(compact(totalUsd))}</span>
        </h2>
      </div>

      <DesktopTableSurface className="!rounded-none">
        {/* One set of column positions for every group's table (APY at 681/714/674/689px at 1920). */}
        <ScrollableTable layout={layout}>
          <thead>
            <tr className={TABLE_HEADER_ROW}>
              <th
                className={cn(TABLE_HEADER_CELL, "px-4", tableStickyCell("header"), LEND_TABLE_LAYOUT.header.asset)}
                aria-sort={tableAriaSort(sortKey === "asset", sortDirection)}
              >
                {sortHeader("asset", t("Asset"), t("The token you can deposit to earn yield."))}
              </th>
              {connected ? (
                <th
                  className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, LEND_TABLE_LAYOUT.header.wallet)}
                  aria-sort={tableAriaSort(sortKey === "wallet", sortDirection)}
                >
                  {sortHeader("wallet", t("Wallet balance"))}
                </th>
              ) : null}
              <th
                className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, TABLE_PHONE_FIGURE_CELL, LEND_TABLE_LAYOUT.header.apy)}
                aria-sort={tableAriaSort(sortKey === "supplyApy", sortDirection)}
              >
                {/* Phones: a menu picking the one figure every row shows; APY first. */}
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
                className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, LEND_TABLE_LAYOUT.header.deposits)}
                aria-sort={tableAriaSort(sortKey === "totalDeposits", sortDirection)}
              >
                {sortHeader(
                  "totalDeposits",
                  t("Total Deposits"),
                  t("Total amount deposited to this market by all users."),
                )}
              </th>
              <th
                className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, LEND_TABLE_LAYOUT.header.utilization)}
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
                className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, LEND_TABLE_LAYOUT.header.available)}
                aria-sort={tableAriaSort(sortKey === "availableLiquidity", sortDirection)}
              >
                {sortHeader(
                  "availableLiquidity",
                  t("Available"),
                  t("Funds not currently borrowed, available to withdraw or borrow."),
                )}
              </th>
              <th className={cn(TABLE_HEADER_CELL, "px-4 pe-5 text-end", LEND_TABLE_LAYOUT.header.action)}>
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
                  wallet={wallet}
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
  const [filters, setFilters] = useState<MarketFilterState>(() => {
    const param = searchParams?.get("category")
    return { ...EMPTY_MARKET_FILTERS, markets: param && isLendCategory(param) ? [param] : [] }
  })

  // Deep links from the header mega-menu ("View all") keep the Markets filter in sync when the query changes on this same page; the #markets hash on the link handles scrolling here.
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
  // Each group's total beside its title: the sum of the Total Deposits its rows show (at the price they show).
  const priceFor = useCanonicalPriceFor()
  const groupTotals = useMemo(
    () =>
      new Map(
        filteredGroups.map((group) => [
          group.title,
          group.rows.reduce((sum, row) => sum + rowDepositsUsd(row, priceFor(row.symbol) ?? row.unitPriceUsd), 0),
        ]),
      ),
    [filteredGroups, priceFor],
  )

  const { visibleCount, hasMore, isRevealing, sentinelRef } = useProgressiveReveal({
    total: totalRows,
    chunkSize: LEND_PAGE_SIZE,
    resetKey: `${JSON.stringify(filters)}|${search.trim().toLowerCase()}`,
  })
  const revealedGroups = useMemo(
    () => paginateLendAssetGroups(filteredGroups, 0, visibleCount),
    [filteredGroups, visibleCount],
  )
  const whole = useAfterFirstFrame()
  const firstFrame = useMemo(() => {
    if (whole) return null
    const sizes = revealedGroups.map((group) => group.rows.length)
    const drawn = groupedRowsOnFirstScreen(sizes, EARN_GROUPS_LAYOUT)
    return { drawn, reservePx: groupedRowsReserve(sizes, drawn, EARN_GROUPS_LAYOUT) - EARN_GROUPS_LAYOUT.gapPx }
  }, [revealedGroups, whole])
  const [views, setViews] = useState<Record<string, SectionView>>({})
  const setView = useCallback((title: string, view: SectionView) => setViews((current) => ({ ...current, [title]: view })), [])

  return (
    <>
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
                  totalUsd={groupTotals.get(group.title) ?? 0}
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
    </>
  )
}

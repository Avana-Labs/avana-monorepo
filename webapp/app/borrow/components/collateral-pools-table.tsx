"use client"

import { memo, useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  DesktopTableSurface,
  HoverActionGroup,
  PhoneFigureMenu,
  ScrollableTable,
  SortHeaderButton,
} from "@/app/components/market-table-primitives"
import {
  type BorrowPoolRow,
  type BorrowSpoke,
  type BorrowableAsset,
  type DexGroup,
  type PendingMarketRow,
} from "@/app/lib/data/borrow-domain"
import { borrowMarketDetailPath } from "@/app/lib/borrow-routes"
import { formatBorrowPairLabel, formatLtvPct } from "@/app/lib/borrow-market-rows"
import { liquidationThresholdPctFromMaxLtvPct } from "@/app/lib/borrow-system/liquidation-threshold"
import { BorrowableAssetsPanel } from "./borrowable-assets-table"
import { TokenBubble } from "./atoms"
import { formatApy, fixedDigits, localizeFigureLabel } from "@/app/lib/format"
import { cn } from "@/lib/utils"
import { HoverFlip } from "@/app/lib/ui/token-ticker-price-label"
import { Button } from "@/components/ui/button"
import { RowActionContent } from "@/app/components/row-action-content"
import { RowMoreMenu } from "@/app/components/row-more-menu"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { venuePoolsPageHref } from "@/app/lib/borrow-system/lp-source"
import { TableWalletBalanceCell, useDetailWalletBalances, useWalletConnected } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { CapacityFilled } from "@/app/components/capacity-filled"

import {
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_CAPTION,
  TABLE_CELL_INDEX,
  TABLE_CELL_NUMERIC,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_LEADING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
  TABLE_PHONE_FIGURE_CELL,
  tableAriaSort,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  fittedTableLayouts,
  type TableColumnSpec,
  tableStickyCell,
  SECTION_STICKY_BAR_CLASS,
  TABLE_PHONE_INDEX_CELL,
} from "@/app/lib/ui/table-row-hover"
import { MorphPart, useMorphSource, type MorphIcon } from "@/app/components/morph"
import { heroVenueLabel } from "@/app/components/hero-contract-line"
import { AssetCell, AssetPairIcons } from "@/app/components/asset-cell"
import { ASSET_ICON_CLASS, SECTION_TITLE_CLASS, TAB_CLASS } from "@/app/lib/ui/type-scale"
import { VenueIcon } from "@/app/portfolio-2/tabs/group-primitives"
import { sectionsForRows, useFirstPaintParts } from "@/app/lib/ui/use-first-paint-sections"
import { groupedRowsOnFirstScreen } from "@/app/lib/navigation/first-screen"
import { shownFrom, useWindowTier, type WindowTier } from "@/app/lib/ui/use-window-tier"
import { WindowFigureCell } from "@/app/lib/ui/window-figure-cell"

type CollateralPoolsTableProps = {
  groups: ReadonlyArray<DexGroup>
  borrowAssetsBySpoke: Readonly<Record<string, BorrowableAsset[]>>
  pending?: ReadonlyArray<PendingMarketRow>
  onViewMarket: (pool: BorrowPoolRow) => void
  onUseAsCollateral: (pool: BorrowPoolRow) => void
  /** Borrowable-tab row action (the workspace picks the desktop or phone behaviour). */
  onBorrowAsset: (asset: BorrowableAsset) => void
}

type SectionTabId = "collateral" | "borrow"

/** The rows the server's HTML lists in full: over two phone screens of them. All ~97 were 870 KB of the page's HTML. */
const FIRST_PAINT_ROWS = 20

/** A row's height, the gap between two Spokes, and a Spoke's bar with its column names from md and on a phone (px). */
const ROW_PX = 66
const SPOKE_GAP_PX = 40
const SPOKE_HEAD_PX = { desktop: 93, phone: 85 }
/** The least the first Spoke starts down the page (its figures, Trending cards and filters above it), from md and on a phone. */
const SPOKES_START_PX = { desktop: 540, phone: 680 }
const windowLayout = () => (typeof window !== "undefined" && window.innerWidth < 768 ? "phone" : "desktop")

/** How many leading Spokes start on the first screen of a window this tall. */
function spokesOnFirstScreen(rowCounts: readonly number[]): number {
  const layout = windowLayout()
  const rows = groupedRowsOnFirstScreen(rowCounts, {
    abovePx: SPOKES_START_PX[layout],
    headPx: SPOKE_HEAD_PX[layout],
    rowPx: ROW_PX,
    gapPx: SPOKE_GAP_PX,
  })
  const below = rows.findIndex((count) => count === 0)
  return Math.max(1, below < 0 ? rows.length : below)
}

const NO_ASSETS: BorrowableAsset[] = []
const NO_PENDING: PendingMarketRow[] = []

type CollateralSortKey = "asset" | "apy" | "deposits" | "cf" | "capacityFilled"

/** The figure a phone's Collateral table shows beside each pair (C41). */
type CollateralPhoneFigure = "pledged" | "apr" | "ltv" | "utilization"

/** How a Spoke's Collateral table is sorted and which figure its phone rows show. */
type CollateralView = { sortKey: CollateralSortKey; sortDirection: "asc" | "desc"; phoneFigure: CollateralPhoneFigure }
const DEFAULT_COLLATERAL_VIEW: CollateralView = { sortKey: "asset", sortDirection: "asc", phoneFigure: "pledged" }

/**
 * What a visitor picked on one Spoke: its own tab once used (desktop), and its Collateral table's view. Held by the
 * list, so the picks outlive a section that is not drawn while its page is kept behind another.
 */
type SpokePicks = { tab: SectionTabId | null; view: CollateralView }
const DEFAULT_SPOKE_PICKS: SpokePicks = { tab: null, view: DEFAULT_COLLATERAL_VIEW }

function SectionTabs({
  activeTab,
  onTabChange,
}: {
  activeTab: SectionTabId
  onTabChange: (tab: SectionTabId) => void
}) {
  const { t } = useTranslation()
  return (
    // Phones: two equal tabs across the spoke's card (C41, as Portfolio's equal tabs); from md, side by side.
    <div className="grid shrink-0 grid-cols-2 border-b border-border/50 md:flex md:flex-wrap md:gap-8 md:border-b-0">
      {[
        // UI labels only. The tab `id`s are the backend/routing terms and MUST stay
        // "collateral" / "borrow": the "collateral" tab lists the LP *markets* (see
        // CollateralDesktopTable) and the "borrow" tab lists the *borrowable* assets
        // (see BorrowableAssetsPanel / borrowAssetsBySpoke). If you're looking for the
        // "Borrowable" assets, that's the `id: "borrow"` tab below.
        { id: "collateral", label: t("Collateral") },
        { id: "borrow", label: t("Borrowable") },
      ].map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onTabChange(tab.id as SectionTabId)}
          className={[
            cn("tap-area-y relative border-b-2 pb-2 text-center transition-colors md:text-left", TAB_CLASS),
            activeTab === tab.id
              ? // The active underline in Avana cyan, as the shared underline tabs' (P34b).
                "border-brand text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          ].join(" ")}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

function CollateralAssetCell({ pool, morph }: { pool: BorrowPoolRow; morph?: { on: boolean; morphKey: string } }) {
  const { t } = useTranslation()
  // DS1's asset cell: the overlapped 32px pair, the pair's name over its fee tier ("0.05%"), flipping to the risk
  // premium on desktop row hover (the premium has no column of its own). The venue is not repeated: the table sits in
  // its Spoke's section, whose header names it ("Uniswap v3 Stable LPs"), so each row keeps to two lines. The pledged
  // total has its own column (Total Pledged; the phone figure's sub-line).
  // A pool whose hook sets its fee has no tier: its caption says so, next to a plain pool of the same pair.
  const venue = (pool.feeTier && localizeFigureLabel(t(pool.feeTier))) || (pool.loopPool ? t("Dynamic fee") : "")
  // Every row with a fee tier flips on hover, as Earn's rows do: a zero premium shows as "Premium: 0.00%" (Sepolia's
  // pools all have one), never a row that stays still beside rows that move.
  const premium =
    Number.isFinite(pool.riskPremiumBps)
        ? `${t("Premium")}: ${fixedDigits((pool.riskPremiumBps / 100), 2)}%`
        : `${t("Premium")}: —`
  const icon = (visual: BorrowPoolRow["visuals"][number]) => (
    // Only a real logo sits bare: a token with none (MOG) keeps its letter avatar's colored circle.
    <TokenBubble visual={visual} size="lg" ring={false} className={cn(visual.iconUrl && "bg-transparent", ASSET_ICON_CLASS)} />
  )
  return (
    <AssetCell
      icon={
        <AssetPairIcons
          first={
            <MorphPart morphKey={morph?.morphKey ?? ""} part="icon" on={morph?.on ?? false}>
              {icon(pool.visuals[0])}
            </MorphPart>
          }
          second={
            <MorphPart morphKey={morph?.morphKey ?? ""} part="icon-2" on={morph?.on ?? false}>
              {icon(pool.visuals[1])}
            </MorphPart>
          }
        />
      }
      name={
        <MorphPart morphKey={morph?.morphKey ?? ""} part="title" on={morph?.on ?? false}>
          <span className="block min-w-0 truncate">{formatBorrowPairLabel(pool)}</span>
        </MorphPart>
      }
      // A zero premium is only ever the back of the flip: alone it would caption a row with nothing worth saying.
      caption={
        venue && premium ? (
          <HoverFlip front={venue} back={premium} touch={venue} />
        ) : (
          venue || (pool.riskPremiumBps === 0 ? "" : premium)
        )
      }
      // DS1: a long pair's name is never cut ("crvUSD / US…"): it wraps.
      wrap
    />
  )
}

// Borrow pools store a single risk ratio (max LTV, which is the collateral factor). The
// liquidation threshold sits a fixed spread above it — derive the display LT through the
// canonical helper so it matches the credit engine's enforced threshold. The CF column shows
// CF on top and a small "LT:" below, only when the threshold differs from the CF.
/** The "LT:" caption's value, or null when the threshold equals the max LTV (Aave V4: one factor), so it adds nothing. */
export function liquidationThresholdCaption(pool: Pick<BorrowPoolRow, "ltv">): string | null {
  const lt = formatLtvPct(liquidationThresholdPctFromMaxLtvPct(pool.ltv))
  return lt === formatLtvPct(pool.ltv) ? null : lt
}

// Memoized pool row: router/currency/translation are read from hooks internally, so the
// props are stable references (pool, callbacks) plus a primitive index, letting
// React.memo skip rows whose data hasn't changed when a sibling row updates.
const CollateralPoolRow = memo(function CollateralPoolRow({
  pool,
  index,
  phoneFigure,
  tier,
  onViewMarket,
  onUseAsCollateral,
}: {
  pool: BorrowPoolRow
  index: number
  /** The figure a phone shows beside the pair (C41). */
  phoneFigure: CollateralPhoneFigure
  /** The window's width tier: the row draws the cells shown there (`drawsColumn`). */
  tier: WindowTier | null
  onViewMarket: (pool: BorrowPoolRow) => void
  onUseAsCollateral?: (pool: BorrowPoolRow) => void
}) {
  const { compact } = useCurrency()
  const { t } = useTranslation()
  const wallet = useDetailWalletBalances()
  // A wallet's LP sits in one of the row's band markets (a fee tier, Full or Custom range), not always in the row's own.
  const bandIds = pool.bandIds ?? [pool.id]
  const pledgedMarket = wallet.pledgedIn(bandIds)
  // Get LP: the pool's venue page (Uniswap, Aerodrome), named by the row's own label; no read.
  const venueHref = venuePoolsPageHref(pool.dexLabel ?? pool.venue)
  const morph = useMorphSource({
    href: borrowMarketDetailPath(pool.id),
    title: formatBorrowPairLabel(pool),
    icons: pool.visuals.map((visual): MorphIcon => ({ url: visual.iconUrl, label: visual.symbol, textClass: visual.textClass })),
    figure: compact(pool.tvlUsd),
    // T4: the hero's figure as a number and its chips as PoolHero derives them from the same row, for the detail
    // page's loading shell on a first visit.
    figureUsd: pool.tvlUsd,
    identity: {
      chainLabel: pool.chain ?? "—",
      // The page's row: network, the pool's family, address (UX19); the fee tier is in About.
      venueLabel: heroVenueLabel(pool.venue.split(" · ")[0], pool.spokeLabel, pool.dexLabel),
    },
  })
  return (
    <tr
    className={`${TABLE_BODY_ROW} group cursor-pointer transition-colors`}
    onClick={() => onViewMarket(pool)}
    {...morph.handlers}
    >
    <td
      className={cn(
        TABLE_CELL_PADDING_LEADING,
        TABLE_CELL_INDEX,
        TABLE_PHONE_INDEX_CELL,
        COLLATERAL_TABLE_LAYOUT.cell.index,
        TABLE_ROW_HOVER_BG,
      )}
    >
      {index + 1}
    </td>
    <td className={cn(TABLE_CELL_PADDING, tableStickyCell("body"))}>
      {/* Real anchor on the primary cell: crawlable, copyable, and keyboard-focusable (Enter
          navigates natively). stopPropagation keeps the row's own onClick from double-firing. */}
      <MarketDetailLink
        href={borrowMarketDetailPath(pool.id)}
        onClick={(event) => event.stopPropagation()}
        className="block rounded-radius-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CollateralAssetCell pool={pool} morph={morph} />
      </MarketDetailLink>
    </td>
    {/* The wallet's unpledged LP in this pool, by value (the Borrow session's LP read). */}
    {wallet.connected && drawsColumn(tier, "wallet") ? (
      <td className={cn(TABLE_CELL_PADDING, COLLATERAL_TABLE_LAYOUT.cell.wallet, TABLE_ROW_HOVER_BG)}>
        <TableWalletBalanceCell wallet={wallet} lpMarketIds={bandIds} />
      </td>
    ) : null}
    {/* The fee APR; a phone shows the one figure its header's menu picks instead (C41). */}
    <td className={cn(TABLE_CELL_PADDING, TABLE_CELL_NUMERIC, TABLE_PHONE_FIGURE_CELL, TABLE_ROW_HOVER_BG)}>
      <WindowFigureCell
        tier={tier}
        phone={
          phoneFigure === "utilization" ? (
            <CapacityFilled value={pool.capacityFilledPct} metricLabel={t("Utilization")} size="sm" />
          ) : phoneFigure === "apr" ? (
            formatApy((pool.aprMin + pool.aprMax) / 2)
          ) : phoneFigure === "ltv" ? (
            formatLtvPct(pool.ltv)
          ) : (
            compact(pool.tvlUsd)
          )
        }
        desktop={formatApy((pool.aprMin + pool.aprMax) / 2)}
      />
    </td>
    {drawsColumn(tier, "pledged") ? (
    <td className={cn(TABLE_CELL_PADDING, TABLE_CELL_NUMERIC, COLLATERAL_TABLE_LAYOUT.cell.pledged, TABLE_ROW_HOVER_BG)}>
      <MorphPart morphKey={morph.morphKey} part="figure" on={morph.on}>
        <span className="inline-block">{compact(pool.tvlUsd)}</span>
      </MorphPart>
    </td>
    ) : null}
    {drawsColumn(tier, "ltv") ? (
    <td className={cn(TABLE_CELL_PADDING, COLLATERAL_TABLE_LAYOUT.cell.ltv, TABLE_ROW_HOVER_BG)}>
      <div className={cn(TABLE_CELL_NUMERIC, "font-data")}>{formatLtvPct(pool.ltv)}</div>
      {liquidationThresholdCaption(pool) ? (
        <div className={cn(TABLE_CELL_CAPTION, "font-data tabular-nums")}>
          {t("LT")}: {liquidationThresholdCaption(pool)}
        </div>
      ) : null}
    </td>
    ) : null}
    {drawsColumn(tier, "utilization") ? (
    <td className={cn(TABLE_CELL_PADDING, COLLATERAL_TABLE_LAYOUT.cell.utilization, TABLE_ROW_HOVER_BG)}>
      <CapacityFilled value={pool.capacityFilledPct} metricLabel={t("Utilization")} />
    </td>
    ) : null}
    {drawsColumn(tier, "action") ? (
    <td
      className={cn(TABLE_CELL_PADDING_TRAILING, "text-right", COLLATERAL_TABLE_LAYOUT.cell.action, TABLE_ROW_HOVER_RIGHT)}
    >
      <HoverActionGroup className="gap-2">
      {onUseAsCollateral ? (
        <Button
          type="button"
          size="table"
          variant="table-primary"
          className={TABLE_ACTION_BUTTON}
          onClick={(event) => {
            event.stopPropagation()
            // Pledge opens on the band market that holds the wallet's LP, so the review names the Spoke of this row (S7-13).
            onUseAsCollateral({ ...pool, id: wallet.lpMarketIn(bandIds) ?? pool.id })
          }}
        >
          <RowActionContent label={t("Pledge")} action="pledge" />
        </Button>
      ) : null}
      <RowMoreMenu
        label={t("More actions")}
        product="borrow"
        items={[
          // Remove and Collect only where the wallet has pledged: on a row with nothing pledged they led nowhere.
          ...(pledgedMarket
            ? [
                { label: t("Remove"), icon: "remove", href: actionPagePath("borrow", "remove", { market: pledgedMarket, return: "/borrow" }) },
                { label: t("Collect"), icon: "collect", href: actionPagePath("borrow", "claim", { market: pledgedMarket, return: "/borrow" }) },
              ]
            : []),
          { label: t("View details"), icon: "view", href: borrowMarketDetailPath(pool.id), group: "navigate" as const },
          ...(venueHref ? [{ label: t("Get LP"), icon: "get lp", href: venueHref, external: true, group: "navigate" as const }] : []),
        ]}
      />
      </HoverActionGroup>
    </td>
    ) : null}
    </tr>
  )
})

/**
 * The Collateral table's columns (M1): the full table from xl, and below it only what fits whole. Phones keep the pair
 * and its fee APR, with the max LTV under it; sm adds Max LTV, md the Pledge action, lg Total pledged and
 * Utilization, xl the # column. A phone reaches Pledge on the market's page, which the row opens. From sm every figure
 * column is one width (`evenTableColumnLayout`, F17) and the pair takes the rest; the fee column reads "Fee APY" (its
 * 24h window is in the hero and the market's Key statistics), so its heading is as short as its neighbours'.
 * Its width is its heading's, not its figure's: "Gebühren-APY" broke onto two lines at 1440.
 */
const COLLATERAL_COLUMNS = {
  index: { kind: "index", phonePx: 28 },
  asset: { kind: "identity", contentPx: 234 },
  wallet: { kind: "rate", from: "xl", contentPx: 116 },
  apr: { kind: "feeRate", phonePx: 116, contentPx: 104 },
  pledged: { kind: "rate", from: "lg", contentPx: 110 },
  ltv: { kind: "rate", from: "sm", contentPx: 82 },
  utilization: { kind: "rate", from: "lg", contentPx: 104 },
  action: { kind: "actionMore", from: "md" },
} as const
const COLLATERAL_LAYOUTS = fittedTableLayouts(
  COLLATERAL_COLUMNS,
  // Wallet balance shows only to a connected wallet; a guest's table shares its room among the rest.
  "wallet",
)
export const COLLATERAL_TABLE_LAYOUT = COLLATERAL_LAYOUTS.full

/**
 * Whether a column's cells are drawn at this window width: a column the layout hides there is left out of the page
 * instead of drawn and hidden (a phone row is 3 cells of 8). Every column while the width is not known (`tier` null).
 */
function drawsColumn(tier: WindowTier | null, column: keyof typeof COLLATERAL_COLUMNS): boolean {
  const spec: TableColumnSpec = COLLATERAL_COLUMNS[column]
  return spec.from === undefined || shownFrom(tier, spec.from)
}

function CollateralDesktopTable({
  rows,
  pending,
  view,
  onViewChange,
  tier,
  onViewMarket,
  onUseAsCollateral,
  embedded = false,
}: {
  rows: ReadonlyArray<BorrowPoolRow>
  pending: ReadonlyArray<PendingMarketRow>
  tier: WindowTier | null
  /** Held by the Spoke's section, so the picks outlive the table while the page is kept behind another. */
  view: CollateralView
  onViewChange: (view: CollateralView) => void
  onViewMarket: (pool: BorrowPoolRow) => void
  onUseAsCollateral?: (pool: BorrowPoolRow) => void
  embedded?: boolean
}) {
  const { t } = useTranslation()
  const { sortKey, sortDirection, phoneFigure } = view
  const setPhoneFigure = (next: CollateralPhoneFigure) => onViewChange({ ...view, phoneFigure: next })
  const connected = useWalletConnected()
  const layout = connected ? COLLATERAL_LAYOUTS.full : COLLATERAL_LAYOUTS.without
  const phoneFigures = [
    { id: "pledged", label: t("Total Pledged") },
    { id: "apr", label: t("Fee APY") },
    { id: "ltv", label: t("Max LTV") },
    { id: "utilization", label: t("Utilization") },
  ] as const

  const toggleSort = (nextKey: typeof sortKey) => {
    if (sortKey === nextKey) {
      onViewChange({ ...view, sortDirection: sortDirection === "asc" ? "desc" : "asc" })
      return
    }
    onViewChange({ ...view, sortKey: nextKey, sortDirection: nextKey === "asset" ? "asc" : "desc" })
  }

  const sortedRows = useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1

    return [...rows].sort((a, b) => {
      switch (sortKey) {
        case "apy":
          return ((a.aprMin + a.aprMax) / 2 - (b.aprMin + b.aprMax) / 2) * direction
        case "cf":
          return (a.ltv - b.ltv) * direction
        case "deposits":
          return (a.tvlUsd - b.tvlUsd) * direction
        case "capacityFilled":
          return ((a.capacityFilledPct ?? -1) - (b.capacityFilledPct ?? -1)) * direction
        case "asset":
        default:
          return (
            `${a.visuals[0].symbol}/${a.visuals[1].symbol}`.localeCompare(
              `${b.visuals[0].symbol}/${b.visuals[1].symbol}`,
            ) * direction
          )
      }
    })
  }, [rows, sortDirection, sortKey])

  const sortHeader = (key: typeof sortKey, label: string, hint?: string, wrap?: boolean) => (
    <SortHeaderButton
      label={label}
      hint={hint}
      active={sortKey === key}
      direction={sortDirection}
      onClick={() => toggleSort(key)}
      wrap={wrap}
    />
  )

  const table = (
    <ScrollableTable layout={layout}>
      <thead>
        <tr className={TABLE_HEADER_ROW}>
          <th className={cn(TABLE_HEADER_CELL, "pl-6 pr-3", TABLE_PHONE_INDEX_CELL, COLLATERAL_TABLE_LAYOUT.header.index)}>
            #
          </th>
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", tableStickyCell("header"), COLLATERAL_TABLE_LAYOUT.header.asset)}
            aria-sort={tableAriaSort(sortKey === "asset", sortDirection)}
          >
            {sortHeader("asset", t("Asset"), t("The liquidity pool you can pledge as collateral to borrow against."))}
          </th>
          {connected && drawsColumn(tier, "wallet") ? (
            <th className={cn(TABLE_HEADER_CELL, "px-4", COLLATERAL_TABLE_LAYOUT.header.wallet)}>
              {t("Wallet balance")}
            </th>
          ) : null}
          <th
            // The next heading brings its own 16px, so this one may use its column to the end.
            className={cn(TABLE_HEADER_CELL, "ps-4", TABLE_PHONE_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.header.apr)}
            aria-sort={tableAriaSort(sortKey === "apy", sortDirection)}
          >
            {/* Phones: a menu picking the one figure every row shows (C41); Total Pledged first. */}
            <PhoneFigureMenu
              options={phoneFigures}
              value={phoneFigure}
              onChange={setPhoneFigure}
              desktop={sortHeader(
                "apy",
                t("Fee APY"),
                t("Annual trading-fee yield earned by this liquidity pool."),
                true,
              )}
            />
          </th>
          {drawsColumn(tier, "pledged") ? (
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", COLLATERAL_TABLE_LAYOUT.header.pledged)}
            aria-sort={tableAriaSort(sortKey === "deposits", sortDirection)}
          >
            {sortHeader(
              "deposits",
              t("Total Pledged"),
              t("Total value of LP positions pledged to this market by all users."),
            )}
          </th>
          ) : null}
          {drawsColumn(tier, "ltv") ? (
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", COLLATERAL_TABLE_LAYOUT.header.ltv)}
            aria-sort={tableAriaSort(sortKey === "cf", sortDirection)}
          >
            {sortHeader("cf", t("Max LTV"), t("The most you can borrow as a share of your collateral value."))}
          </th>
          ) : null}
          {drawsColumn(tier, "utilization") ? (
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", COLLATERAL_TABLE_LAYOUT.header.utilization)}
            aria-sort={tableAriaSort(sortKey === "capacityFilled", sortDirection)}
          >
            {sortHeader(
              "capacityFilled",
              t("Utilization"),
              t("Share of supplied funds currently borrowed. Higher usage raises rates and can delay withdrawals."),
            )}
          </th>
          ) : null}
          {drawsColumn(tier, "action") ? (
          <th className={cn(TABLE_HEADER_CELL, "px-4 pr-5 text-right", COLLATERAL_TABLE_LAYOUT.header.action)}>
            <span className="sr-only">{t("Quick actions")}</span>
          </th>
          ) : null}
        </tr>
      </thead>
      <tbody key={`collateral-${sortKey}-${sortDirection}-${sortedRows.length}`}>
        {sortedRows.map((pool, index) => (
          <CollateralPoolRow
            key={pool.id}
            pool={pool}
            index={index}
            phoneFigure={phoneFigure}
            tier={tier}
            onViewMarket={onViewMarket}
            onUseAsCollateral={onUseAsCollateral}
          />
        ))}
        {pending.map((row) => (
          <tr key={row.id}>
            <td
              className="px-6 py-2.5 text-[12px] text-muted-foreground"
              colSpan={layout.widths.length}
            >
              {row.label}
              <span className="ml-2 text-[12px] text-muted-foreground">· {row.subLabel}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </ScrollableTable>
  )

  if (embedded) {
    return table
  }

  return <DesktopTableSurface>{table}</DesktopTableSurface>
}

export const CollateralPoolsTable = memo(function CollateralPoolsTable({
  groups,
  borrowAssetsBySpoke,
  pending = [],
  onViewMarket,
  onUseAsCollateral,
  onBorrowAsset,
}: CollateralPoolsTableProps) {
  const spokes = useMemo(() => groups.flatMap((group) => group.spokes), [groups])
  const ids = useMemo(() => spokes.map((entry) => entry.spoke.id), [spokes])
  const rowCounts = useMemo(() => spokes.map((entry) => entry.rows.length), [spokes])
  const tier = useWindowTier()
  const [picks, setPicks] = useState<Readonly<Record<string, SpokePicks>>>({})
  const pick = useCallback((spokeId: string, next: SpokePicks) => setPicks((current) => ({ ...current, [spokeId]: next })), [])
  // The first frame draws the Spokes its screen shows; the rest follow, each in the room held for it.
  const sections = useFirstPaintParts(ids, {
    server: sectionsForRows(rowCounts, FIRST_PAINT_ROWS),
    onScreen: () => spokesOnFirstScreen(rowCounts),
    estimate: (index) => SPOKE_HEAD_PX[windowLayout()] + (rowCounts[index] ?? 0) * ROW_PX,
    gap: SPOKE_GAP_PX,
    // A long Spoke name takes two lines on a phone.
    measure: true,
    // On its own Borrowable tab a Spoke lists its assets, whose table keeps its own sort.
    keep: (id) => picks[id]?.tab === "borrow",
  })
  // Phones: one Collateral / Borrowable switch for the page, over every Spoke. Desktop: each Spoke has
  // its own Collateral / Borrowable tabs on its bar, as before.
  // The tab lives in the address (?tab=borrowable), so back, forward and a reload keep it.
  const addressTab = useSyncExternalStore(onAddressChange, readAddressTab, () => "collateral" as SectionTabId)
  const [picked, setPicked] = useState<SectionTabId | null>(null)
  const activeTab = picked ?? addressTab
  const setActiveTab = (tab: SectionTabId) => {
    setPicked(tab)
    const url = new URL(window.location.href)
    if (tab === "borrow") url.searchParams.set("tab", "borrowable")
    else url.searchParams.delete("tab")
    window.history.replaceState(window.history.state, "", url)
  }

  const parts: ReactNode[] = []
  for (let index = 0; index < spokes.length; index += 1) {
    const { spoke, rows } = spokes[index]!
    // On Borrowable a Spoke lists its assets, not these rows: no outline or room has its size.
    if (sections.drawn(index) || activeTab !== "collateral") {
      parts.push(
        <SpokeDesktopSection
          key={spoke.id}
          sectionRef={sections.watch(spoke.id)}
          activeTab={activeTab}
          tier={tier}
          picks={picks[spoke.id] ?? DEFAULT_SPOKE_PICKS}
          onPick={pick}
          spoke={spoke}
          rows={rows}
          borrowAssets={borrowAssetsBySpoke[spoke.id] ?? NO_ASSETS}
          pending={pending.length ? pending.filter((row) => row.spoke === spoke.id) : NO_PENDING}
          onViewMarket={onViewMarket}
          onUseAsCollateral={onUseAsCollateral}
          onBorrowAsset={onBorrowAsset}
        />,
      )
    } else if (sections.served) {
      parts.push(<SpokeSectionOutline key={spoke.id} spoke={spoke} rows={rows} />)
    } else {
      // One empty box for every Spoke up to the next one drawn, as tall as they are together.
      let end = index + 1
      while (end < spokes.length && !sections.drawn(end)) end += 1
      parts.push(
        <div
          key={`room-${spoke.id}`}
          ref={sections.watch(spoke.id)}
          aria-hidden
          data-testid="borrow-spokes-room"
          className="mb-2"
          style={{ height: sections.room(index, end) }}
        />,
      )
      index = end - 1
    }
  }

  return (
    <div className="space-y-10">
      <div className="md:hidden">
        <SectionTabs activeTab={activeTab} onTabChange={setActiveTab} />
      </div>
      {parts}
    </div>
  )
})

const DESKTOP_QUERY = "(min-width: 768px)"
const readDesktop = () => (typeof window.matchMedia === "function" ? window.matchMedia(DESKTOP_QUERY).matches : true)
function onViewportChange(listener: () => void) {
  if (typeof window.matchMedia !== "function") return () => undefined
  const query = window.matchMedia(DESKTOP_QUERY)
  query.addEventListener("change", listener)
  return () => query.removeEventListener("change", listener)
}

const readAddressTab = (): SectionTabId =>
  new URLSearchParams(window.location.search).get("tab") === "borrowable" ? "borrow" : "collateral"

function onAddressChange(listener: () => void) {
  window.addEventListener("popstate", listener)
  return () => window.removeEventListener("popstate", listener)
}

/**
 * A Spoke's section in the server's HTML until it is drawn in full (`useFirstPaintParts`): its name and its pairs as
 * plain links, so the page's HTML still names and links every market, at the full section's height (66px rows under
 * its bar and column heads), so nothing moves when the table takes its place.
 */
function SpokeSectionOutline({ spoke, rows }: { spoke: BorrowSpoke; rows: BorrowPoolRow[] }) {
  return (
    <section className="mb-2" data-testid="borrow-spoke-outline">
      <div className="mt-4">
        <h3 className={cn("mb-0 h-[85px] truncate pt-3 md:h-[93px] md:text-end", SECTION_TITLE_CLASS)}>{spoke.label}</h3>
        {rows.map((pool) => (
          <a key={pool.id} href={borrowMarketDetailPath(pool.id)} className="flex h-[66px] items-center px-4 text-[15px]">
            {formatBorrowPairLabel(pool)}
          </a>
        ))}
      </div>
    </section>
  )
}

/** A Spoke's bar: its logo and name (C38); on desktop its own Collateral / Borrowable tabs beside the name. */
const SPOKE_BAR_LAYOUT_CLASS =
  "flex flex-col gap-2 py-2 md:flex-row md:items-center md:justify-between md:gap-3 md:py-3"

const SpokeDesktopSection = memo(function SpokeDesktopSection({
  sectionRef,
  activeTab,
  tier,
  picks,
  onPick,
  spoke,
  rows,
  borrowAssets,
  pending,
  onViewMarket,
  onUseAsCollateral,
  onBorrowAsset,
}: {
  /** The section's own element, for the list to know what is on screen. */
  sectionRef: (element: Element | null) => void
  activeTab: SectionTabId
  tier: WindowTier | null
  picks: SpokePicks
  onPick: (spokeId: string, picks: SpokePicks) => void
  spoke: BorrowSpoke
  rows: BorrowPoolRow[]
  borrowAssets: BorrowableAsset[]
  pending: PendingMarketRow[]
  onViewMarket: (pool: BorrowPoolRow) => void
  onUseAsCollateral: (pool: BorrowPoolRow) => void
  onBorrowAsset: (asset: BorrowableAsset) => void
}) {
  // Desktop: the Spoke's own tabs pick what it lists; phones: the page's one switch. Every section renders its rows right
  // away: the page reveal already limits how many rows mount, and a lazily mounted section left a tall blank
  // placeholder (heading over empty space) until it was scrolled to.
  // NOTE: no `overflow-hidden` / `cv-section` here — both would trap the sticky
  // section header. The header below (SECTION_STICKY_BAR_CLASS) hangs flush under the
  // site header, its spoke title on an opaque square bar, while its own table scrolls
  // under it; then the next spoke's header takes over.
  const desktop = useSyncExternalStore(onViewportChange, readDesktop, () => true)
  // Until its own tabs are used, a Spoke opens on the address's tab (?tab=borrowable), as the phone switch does: on
  // desktop every Spoke opened on Collateral, whatever the link said.
  const ownTab = picks.tab
  const setOwnTab = (tab: SectionTabId) => onPick(spoke.id, { ...picks, tab })
  const shownTab = desktop ? (ownTab ?? activeTab) : activeTab
  return (
    // C41: on a phone each spoke is a card: its logo, name and market count, two equal tabs, then
    // its rows. From md the section is open, as before.
    <section ref={sectionRef} className="mb-2" data-testid="borrow-spoke-section">
      <div className="mt-4 rounded-radius-xl bg-transparent max-md:overflow-clip md:shadow-none">
        <div className={cn(SECTION_STICKY_BAR_CLASS, SPOKE_BAR_LAYOUT_CLASS, "max-md:px-3 max-md:pt-3")}>
          <div className="max-md:hidden">
            <SectionTabs activeTab={ownTab ?? activeTab} onTabChange={setOwnTab} />
          </div>
          {/* C38: the DEX's logo before the Spoke's full name, as Portfolio's groups draw it.
              Desktop: tabs left, name right; phones: the page's one switch above every Spoke. */}
          <h3
            className={cn("flex min-w-0 items-center gap-2 max-md:order-first", SECTION_TITLE_CLASS)}
            data-testid="borrow-spoke-title"
          >
            <VenueIcon venue={spoke.label} />
            <span className="min-w-0 break-words">{spoke.label}</span>
            {/* No "Sandbox only" chip: the banner on top already says Sandbox. */}
            <span className="shrink-0 text-[13px] text-muted-foreground md:hidden">· {rows.length}</span>
          </h3>
        </div>
        <div className="bg-transparent">
          {shownTab === "collateral" ? (
            <CollateralDesktopTable
              rows={rows}
              pending={pending}
              tier={tier}
              view={picks.view}
              onViewChange={(view) => onPick(spoke.id, { ...picks, view })}
              onViewMarket={onViewMarket}
              onUseAsCollateral={onUseAsCollateral}
              embedded
            />
          ) : (
            <BorrowableAssetsPanel rows={borrowAssets} onBorrow={onBorrowAsset} />
          )}
        </div>
      </div>
    </section>
  )
})

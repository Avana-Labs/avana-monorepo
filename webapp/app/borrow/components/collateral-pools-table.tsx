"use client"

import { replaceAddress } from "@/app/lib/navigation/replace-address"
import { isValidElement, memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  DesktopTableSurface,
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
import {
  borrowableBaseAprPct,
  collateralDefaultBorrowAsset,
  collateralPremiumLabel,
  formatBorrowPairLabel,
  formatLtvPct,
  formatPoolMaxLtvPct,
} from "@/app/lib/borrow-market-rows"
import { liquidationThresholdPctFromMaxLtvPct } from "@/app/lib/borrow-system/liquidation-threshold"
import { BorrowableAssetsPanel } from "./borrowable-assets-table"
import { TokenBubble } from "./atoms"
import { formatApy, localizeFigureLabel } from "@/app/lib/format"
import { cn } from "@/lib/utils"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { HoverFlip } from "@/app/lib/ui/token-ticker-price-label"
import { RowMoreMenu } from "@/app/components/row-more-menu"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { venuePoolsPageHref } from "@/app/lib/borrow-system/lp-source"
import {
  LpWalletBalanceCell,
  useDetailWalletBalances,
  useWalletConnected,
  type DetailWalletBalances,
} from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { CapacityFilled } from "@/app/components/capacity-filled"

import {
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
  TABLE_PHONE_FIGURE_CELL,
  tableAriaSort,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  fittedColumnDrawn,
  fittedTableLayouts,
  type TableColumnSpec,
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
  LIST_MORE,
  LIST_NAME,
  LIST_RING,
  LIST_ROW,
  listCents,
} from "@/app/lib/ui/market-list-table"
import { MorphPart, useMorphSource, type MorphIcon } from "@/app/components/morph"
import { heroVenueLabel } from "@/app/components/hero-contract-line"
import { AssetCell, AssetPairIcons } from "@/app/components/asset-cell"
import { phonePairLabel } from "@/app/lib/pool-names"
import { ASSET_ICON_CLASS, SECTION_TITLE_CLASS, TAB_CLASS } from "@/app/lib/ui/type-scale"
import { VenueIcon } from "@/app/portfolio-2/tabs/group-primitives"
import { sectionsForRows, useFirstPaintParts } from "@/app/lib/ui/use-first-paint-sections"
import { groupedRowsOnFirstScreen } from "@/app/lib/navigation/first-screen"
import { useWindowTier, type WindowTier } from "@/app/lib/ui/use-window-tier"
import { WindowFigureCell } from "@/app/lib/ui/window-figure-cell"
import { usePointerHold, useSteadyOrder } from "@/app/lib/ui/use-steady-order"

const poolRowId = (pool: BorrowPoolRow) => pool.id

/** What the wallet holds in one row's pool: read once for the whole list, so a session update redraws only the rows whose figures changed. */
type PoolWallet = { lpUsd: number; lpMarket: string | null; pledged: string | null }
type WalletView = { connected: boolean; lpLoading: boolean; pools: Readonly<Record<string, PoolWallet>> }

function usePoolWallets(spokes: ReadonlyArray<{ rows: readonly BorrowPoolRow[] }>): WalletView {
  const wallet = useDetailWalletBalances()
  const kept = useRef<Readonly<Record<string, PoolWallet>>>({})
  const pools = poolWallets(spokes, wallet, kept.current)
  useEffect(() => {
    kept.current = pools
  }, [pools])
  const { connected, lpLoading } = wallet
  return useMemo(() => ({ connected, lpLoading, pools }), [connected, lpLoading, pools])
}

/** Each row's figures, reusing the last object where they are the same, and the last record where no row changed. */
export function poolWallets(
  spokes: ReadonlyArray<{ rows: readonly BorrowPoolRow[] }>,
  wallet: Pick<DetailWalletBalances, "lpUsd" | "lpMarketIn" | "pledgedIn">,
  last: Readonly<Record<string, PoolWallet>>,
): Readonly<Record<string, PoolWallet>> {
  const next: Record<string, PoolWallet> = {}
  let same = true
  let count = 0
  for (const { rows } of spokes) {
    for (const pool of rows) {
      const bandIds = pool.bandIds ?? [pool.id]
      const read = { lpUsd: wallet.lpUsd(bandIds), lpMarket: wallet.lpMarketIn(bandIds), pledged: wallet.pledgedIn(bandIds) }
      const previous = last[pool.id]
      const kept =
        previous && previous.lpUsd === read.lpUsd && previous.lpMarket === read.lpMarket && previous.pledged === read.pledged
          ? previous
          : read
      if (kept !== previous) same = false
      if (!(pool.id in next)) count += 1
      next[pool.id] = kept
    }
  }
  return same && count === Object.keys(last).length ? last : next
}

const NO_POOL_WALLET: PoolWallet = { lpUsd: 0, lpMarket: null, pledged: null }

type CollateralPoolsTableProps = {
  groups: ReadonlyArray<DexGroup>
  borrowAssetsBySpoke: Readonly<Record<string, BorrowableAsset[]>>
  pending?: ReadonlyArray<PendingMarketRow>
  onViewMarket: (pool: BorrowPoolRow) => void
  onUseAsCollateral: (pool: BorrowPoolRow) => void
  onBorrowAsset: (asset: BorrowableAsset) => void
}

type SectionTabId = "collateral" | "borrow"

/** The rows the server's HTML lists in full: over two phone screens of them. All ~97 were 870 KB of the page's HTML. */
const FIRST_PAINT_ROWS = 20

/** A row's height, the gap between two Spokes, and a Spoke's bar with its column names from md and on a phone (px). */
const ROW_PX = 62
const SPOKE_GAP_PX = 40
const SPOKE_HEAD_PX = { desktop: 93, phone: 85 }
const SPOKES_START_PX = { desktop: 540, phone: 680 }
const windowLayout = () => (typeof window !== "undefined" && window.innerWidth < 768 ? "phone" : "desktop")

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

type CollateralPhoneFigure = "pledged" | "apr" | "ltv" | "utilization"

type CollateralView = { sortKey: CollateralSortKey; sortDirection: "asc" | "desc"; phoneFigure: CollateralPhoneFigure }
const DEFAULT_COLLATERAL_VIEW: CollateralView = { sortKey: "asset", sortDirection: "asc", phoneFigure: "pledged" }

type SpokePicks = { view: CollateralView }
const DEFAULT_SPOKE_PICKS: SpokePicks = { view: DEFAULT_COLLATERAL_VIEW }

function SectionTabs({
  activeTab,
  onTabChange,
}: {
  activeTab: SectionTabId
  onTabChange: (tab: SectionTabId) => void
}) {
  const { t } = useTranslation()
  return (
    // A switch between two tables: a screen reader hears which one is shown.
    <div role="tablist" className="grid shrink-0 grid-cols-2 border-b border-border/50 md:flex md:flex-wrap md:gap-8 md:border-b-0">
      {[
        // The tab `id`s are the backend/routing terms and MUST stay "collateral" / "borrow": the "collateral" tab lists the LP *markets* (see CollateralDesktopTable) and the "borrow" tab lists the *borrowable* assets (see BorrowableAssetsPanel / borrowAssetsBySpoke).
        { id: "collateral", label: t("Collateral") },
        { id: "borrow", label: t("Borrowable") },
      ].map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={activeTab === tab.id}
          onClick={() => onTabChange(tab.id as SectionTabId)}
          className={[
            cn("tap-area-y relative border-b-2 pb-2 text-center transition-colors md:text-start", TAB_CLASS),
            activeTab === tab.id
              ? // The active underline in Avana purple, as the shared underline tabs'.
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

function CollateralAssetCell({
  pool,
  spokeAssets,
  morph,
}: {
  pool: BorrowPoolRow
  /** The assets its Spoke lends, in the Borrow action's order: the first the pool lends is the one its premium is read on. */
  spokeAssets: readonly BorrowableAsset[]
  morph?: { on: boolean; morphKey: string }
}) {
  const { t } = useTranslation()
  // The shared asset cell: the overlapped 32px pair, the pair's name over its fee tier ("0.05%"), flipping to the risk
  // premium on desktop row hover (the premium has no column of its own). The venue is not repeated: the table sits in
  // its Spoke's section, whose header names it ("Uniswap v3 Stable LPs"), so each row keeps to two lines. The pledged
  // total has its own column (Total Pledged; the phone figure's sub-line).
  // A pool whose hook sets its fee has no tier: its caption says so, next to a plain pool of the same pair.
  // The tier is the pool's swap fee, named ("Fee 0.05%"); a pair listed in two pools names both ("Fee 0.01% · 0.05%").
  const venue = (pool.feeTier && `${t("Fee")} ${localizeFigureLabel(t(pool.feeTier))}`) || (pool.loopPool ? t("Dynamic fee") : "")
  // Every row with a fee tier flips on hover, as Earn's rows do, to the APY its premium adds to a borrow of the asset a
  // Borrow from it opens with, named: "Premium +0.47%". A zero premium reads "Premium +0.00%", never a row that stays
  // still beside rows that move. A Spoke with no borrow rate read has no figure to show.
  const debt = collateralDefaultBorrowAsset(pool, spokeAssets)
  const premiumFigure = collateralPremiumLabel(pool.riskPremiumBps, debt ? borrowableBaseAprPct(debt) : undefined)
  const premium = premiumFigure ? `${t("Premium")} ${premiumFigure}` : null
  const icon = (visual: BorrowPoolRow["visuals"][number]) => (
    <TokenBubble visual={visual} size="lg" ring={false} className={cn(visual.iconUrl && "bg-transparent", ASSET_ICON_CLASS)} />
  )
  const label = formatBorrowPairLabel(pool)
  const phone = phonePairLabel(label)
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
          <span className="block min-w-0 truncate max-md:hidden">{label}</span>
          <span className="block min-w-0 truncate md:hidden">{phone.name}</span>
        </MorphPart>
      }
      caption={
        // One line: a weighted pool's phone "80/20 · " sits beside the fee, never on a line of its own.
        <span className="flex min-w-0">
          {phone.weights ? (
            <span className="shrink-0 whitespace-pre md:hidden">
              {phone.weights}
              {venue ? " · " : ""}
            </span>
          ) : null}
          <span className="block min-w-0 flex-1 truncate">
            {venue && premium ? (
              <HoverFlip front={venue} back={premium} touch={venue} />
            ) : (
              venue || (pool.riskPremiumBps === 0 ? "" : (premium ?? ""))
            )}
          </span>
        </span>
      }
      nameClassName={LIST_NAME}
      captionClassName={LIST_CAPTION}
      // A long pair's name is never cut ("crvUSD / US…"): it wraps.
      wrap
    />
  )
}

// Borrow pools store a single risk ratio (max LTV, which is the collateral factor).
/** The "LT:" caption's value, or null when the threshold equals the max LTV (Aave V4: one factor), so it adds nothing. */
export function liquidationThresholdCaption(pool: Pick<BorrowPoolRow, "ltv">): string | null {
  const lt = formatLtvPct(liquidationThresholdPctFromMaxLtvPct(pool.ltv))
  return lt === formatLtvPct(pool.ltv) ? null : lt
}

// Memoized pool row: router/currency/translation are read from hooks internally, so the
// props are stable references (pool, callbacks) plus primitives, letting
// React.memo skip rows whose data hasn't changed when a sibling row updates.
const CollateralPoolRow = memo(function CollateralPoolRow({
  pool,
  spokeAssets,
  phoneFigure,
  tier,
  wallet,
  walletShown,
  lpLoading,
  onViewMarket,
  onUseAsCollateral,
}: {
  pool: BorrowPoolRow
  spokeAssets: readonly BorrowableAsset[]
  phoneFigure: CollateralPhoneFigure
  tier: WindowTier | null
  wallet: PoolWallet
  walletShown: boolean
  lpLoading: boolean
  onViewMarket: (pool: BorrowPoolRow) => void
  onUseAsCollateral?: (pool: BorrowPoolRow) => void
}) {
  const { compact } = useCurrency()
  const { t } = useTranslation()
  const pledgedMarket = wallet.pledged
  const venueHref = venuePoolsPageHref(pool.dexLabel ?? pool.venue)
  const morph = useMorphSource({
    href: borrowMarketDetailPath(pool.id),
    title: formatBorrowPairLabel(pool),
    icons: pool.visuals.map((visual): MorphIcon => ({ url: visual.iconUrl, label: visual.symbol, textClass: visual.textClass })),
    figure: compact(pool.tvlUsd),
    figureUsd: pool.tvlUsd,
    identity: {
      chainLabel: pool.chain ?? "—",
      venueLabel: heroVenueLabel(pool.venue.split(" · ")[0], pool.spokeLabel, pool.dexLabel),
    },
  })
  return (
    <tr
    className={`${LIST_ROW} group cursor-pointer transition-colors`}
    onClick={() => onViewMarket(pool)}
    {...morph.handlers}
    >
    <td className={cn(TABLE_CELL_PADDING, tableStickyCell("body"))}>
      {/* Real anchor on the primary cell: crawlable, copyable, and keyboard-focusable (Enter
          navigates natively). stopPropagation keeps the row's own onClick from double-firing. */}
      <MarketDetailLink
        href={borrowMarketDetailPath(pool.id)}
        onClick={(event) => event.stopPropagation()}
        className="block rounded-radius-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CollateralAssetCell pool={pool} spokeAssets={spokeAssets} morph={morph} />
      </MarketDetailLink>
    </td>
    {/* The wallet's unpledged LP in this pool, by value (the Borrow session's LP read). */}
    {walletShown && drawsColumn(tier, "wallet") ? (
      <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.cell.wallet, TABLE_ROW_HOVER_BG)}>
        <LpWalletBalanceCell connected={walletShown} loading={lpLoading} usd={wallet.lpUsd} look="list" />
      </td>
    ) : null}
    {/* The fee APR; a phone shows the one figure its header's menu picks instead. */}
    <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE, LIST_FIGURE_CELL, TABLE_PHONE_FIGURE_CELL, TABLE_ROW_HOVER_BG)}>
      <WindowFigureCell
        tier={tier}
        phone={
          phoneFigure === "utilization" ? (
            <CapacityFilled value={pool.capacityFilledPct} metricLabel={t("Utilization")} size="sm" className={LIST_RING} />
          ) : phoneFigure === "apr" ? (
            formatApy((pool.aprMin + pool.aprMax) / 2)
          ) : phoneFigure === "ltv" ? (
            formatPoolMaxLtvPct(pool)
          ) : (
            compact(pool.tvlUsd)
          )
        }
        desktop={<FitFigure value={formatApy((pool.aprMin + pool.aprMax) / 2)} />}
      />
    </td>
    {drawsColumn(tier, "pledged") ? (
    <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE, LIST_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.cell.pledged, TABLE_ROW_HOVER_BG)}>
      <MorphPart morphKey={morph.morphKey} part="figure" on={morph.on}>
        {/* An 8-figure total with compact numbers off ("$12,345,678.90") goes compact to fit its column. */}
        <FitFigure value={compact(pool.tvlUsd)} render={listCents} />
      </MorphPart>
    </td>
    ) : null}
    {drawsColumn(tier, "ltv") ? (
    <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.cell.ltv, TABLE_ROW_HOVER_BG)}>
      <div className={cn(LIST_FIGURE, "font-data")}>{formatPoolMaxLtvPct(pool)}</div>
      {liquidationThresholdCaption(pool) ? (
        <div className={cn(LIST_FIGURE_SUB, "font-data")}>
          {t("LT")}: {liquidationThresholdCaption(pool)}
        </div>
      ) : null}
    </td>
    ) : null}
    {drawsColumn(tier, "utilization") ? (
    <td className={cn(TABLE_CELL_PADDING, LIST_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.cell.utilization, TABLE_ROW_HOVER_BG)}>
      <CapacityFilled value={pool.capacityFilledPct} metricLabel={t("Utilization")} className={LIST_RING} />
    </td>
    ) : null}
    {drawsColumn(tier, "action") ? (
    <td
      className={cn(TABLE_CELL_PADDING_TRAILING, COLLATERAL_TABLE_LAYOUT.cell.action, TABLE_ROW_HOVER_RIGHT)}
    >
      <div className={LIST_ACTIONS}>
      {onUseAsCollateral ? (
        <button
          type="button"
          className={LIST_ACTION_BUTTON}
          onClick={(event) => {
            event.stopPropagation()
            onUseAsCollateral({ ...pool, id: wallet.lpMarket ?? pool.id })
          }}
        >
          {t("Pledge")}
        </button>
      ) : null}
      <RowMoreMenu
        label={t("More actions")}
        product="borrow"
        className={LIST_MORE}
        items={[
          ...(pledgedMarket
            ? [
                { label: t("Remove"), icon: "remove", href: actionPagePath("borrow", "remove", { market: pledgedMarket, return: "/borrow" }) },
                { label: t("Collect fees"), icon: "collect", href: actionPagePath("borrow", "claim", { market: pledgedMarket, return: "/borrow" }) },
              ]
            : []),
          { label: t("View details"), icon: "view", href: borrowMarketDetailPath(pool.id), group: "navigate" as const },
          ...(venueHref ? [{ label: t("Get LP"), icon: "get lp", href: venueHref, external: true, group: "navigate" as const }] : []),
        ]}
      />
      </div>
    </td>
    ) : null}
    </tr>
  )
})

/** From lg: the pair, its fee APR, Total pledged, Max LTV, Utilization and the Pledge action; xl adds the Wallet balance. Below lg every figure shows and the table slides; the action shows from lg. */
const COLLATERAL_COLUMNS = {
  asset: { kind: "identity", contentPx: 234 },
  wallet: { kind: "rate", from: "xl", contentPx: 116 },
  apr: { kind: "feeRate", phonePx: 116, contentPx: 104 },
  pledged: { kind: "rate", from: "lg", contentPx: 110 },
  ltv: { kind: "rate", from: "sm", contentPx: 82 },
  utilization: { kind: "rate", from: "lg", contentPx: 104 },
  // Below lg the page acts from its one pinned bar: no row buttons.
  action: { kind: "actionMore", from: "lg" },
} as const
const COLLATERAL_LAYOUTS = fittedTableLayouts(
  COLLATERAL_COLUMNS,
  "wallet",
)
export const COLLATERAL_TABLE_LAYOUT = COLLATERAL_LAYOUTS.full

function drawsColumn(tier: WindowTier | null, column: keyof typeof COLLATERAL_COLUMNS): boolean {
  const spec: TableColumnSpec = COLLATERAL_COLUMNS[column]
  return fittedColumnDrawn(tier, spec)
}

function CollateralDesktopTable({
  rows,
  spokeAssets,
  pending,
  view,
  onViewChange,
  tier,
  wallet,
  onViewMarket,
  onUseAsCollateral,
  embedded = false,
}: {
  rows: ReadonlyArray<BorrowPoolRow>
  spokeAssets: readonly BorrowableAsset[]
  pending: ReadonlyArray<PendingMarketRow>
  tier: WindowTier | null
  wallet: WalletView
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

  const direction = sortDirection === "asc" ? 1 : -1
  // Figures that load later never move a row under the pointer; the rows take their places once it leaves.
  const { held, hold } = usePointerHold()
  const sortedRows = useSteadyOrder(rows, poolRowId, `${sortKey}:${sortDirection}`, (a, b) => {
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
  }, held)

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
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", tableStickyCell("header"), COLLATERAL_TABLE_LAYOUT.header.asset)}
            aria-sort={tableAriaSort(sortKey === "asset", sortDirection)}
          >
            {sortHeader("asset", t("Asset"), t("The liquidity pool you can pledge as collateral to borrow against."))}
          </th>
          {connected && drawsColumn(tier, "wallet") ? (
            <th className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.header.wallet)}>
              {t("Wallet balance")}
            </th>
          ) : null}
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, TABLE_PHONE_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.header.apr)}
            aria-sort={tableAriaSort(sortKey === "apy", sortDirection)}
          >
            {/* Phones: a menu picking the one figure every row shows; Total Pledged first. */}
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
            className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.header.pledged)}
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
            className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.header.ltv)}
            aria-sort={tableAriaSort(sortKey === "cf", sortDirection)}
          >
            {sortHeader("cf", t("Max LTV"), t("The most you can borrow as a share of your collateral value."))}
          </th>
          ) : null}
          {drawsColumn(tier, "utilization") ? (
          <th
            className={cn(TABLE_HEADER_CELL, "px-4", LIST_FIGURE_CELL, COLLATERAL_TABLE_LAYOUT.header.utilization)}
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
          <th className={cn(TABLE_HEADER_CELL, "px-4 pe-5 text-end", COLLATERAL_TABLE_LAYOUT.header.action)}>
            <span className="sr-only">{t("Quick actions")}</span>
          </th>
          ) : null}
        </tr>
      </thead>
      <tbody key={`collateral-${sortKey}-${sortDirection}`} {...hold}>
        {sortedRows.map((pool) => (
          <CollateralPoolRow
            key={pool.id}
            pool={pool}
            spokeAssets={spokeAssets}
            phoneFigure={phoneFigure}
            tier={tier}
            wallet={wallet.pools[pool.id] ?? NO_POOL_WALLET}
            walletShown={wallet.connected}
            lpLoading={wallet.lpLoading}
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
              <span className="ms-2 text-[12px] text-muted-foreground">· {row.subLabel}</span>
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
  const wallet = usePoolWallets(spokes)
  const [picks, setPicks] = useState<Readonly<Record<string, SpokePicks>>>({})
  const pick = useCallback((spokeId: string, next: SpokePicks) => setPicks((current) => ({ ...current, [spokeId]: next })), [])
  // One switch for the page: the tabs on every Spoke's bar (and the phone's above them all) show the same table.
  const addressTab = useSyncExternalStore(onAddressChange, readAddressTab, () => "collateral" as SectionTabId)
  const [picked, setPicked] = useState<SectionTabId | null>(null)
  const activeTab = picked ?? addressTab
  const setActiveTab = useCallback((tab: SectionTabId) => {
    setPicked(tab)
    const url = new URL(window.location.href)
    if (tab === "borrow") url.searchParams.set("tab", "borrowable")
    else url.searchParams.delete("tab")
    replaceAddress(url)
  }, [])
  const sections = useFirstPaintParts(ids, {
    server: sectionsForRows(rowCounts, FIRST_PAINT_ROWS),
    onScreen: () => spokesOnFirstScreen(rowCounts),
    estimate: (index) => SPOKE_HEAD_PX[windowLayout()] + (rowCounts[index] ?? 0) * ROW_PX,
    gap: SPOKE_GAP_PX,
    measure: true,
    // One section a step: each step is a short task of its own, never one long one.
    step: 1,
    keep: () => activeTab === "borrow",
  })

  const parts: ReactNode[] = []
  for (let index = 0; index < spokes.length; index += 1) {
    const { spoke, rows } = spokes[index]!
    if (sections.drawn(index) || activeTab !== "collateral") {
      parts.push(
        <SpokeDesktopSection
          key={spoke.id}
          sectionRef={sections.watch(spoke.id)}
          gapAfter={index < spokes.length - 1}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          tier={tier}
          wallet={wallet}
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

  // Each part's 40px room above it is its own margin, as `space-y-10` gave it: that rule's sibling selector restyled the
  // whole list each time a section was drawn in.
  return (
    <div>
      <div className="md:hidden">
        <SectionTabs activeTab={activeTab} onTabChange={setActiveTab} />
      </div>
      {parts.map((part, index) => (
        <div key={isValidElement(part) && part.key !== null ? part.key : index} className="mt-10">
          {part}
        </div>
      ))}
    </div>
  )
})

const readAddressTab = (): SectionTabId =>
  new URLSearchParams(window.location.search).get("tab") === "borrowable" ? "borrow" : "collateral"

function onAddressChange(listener: () => void) {
  window.addEventListener("popstate", listener)
  return () => window.removeEventListener("popstate", listener)
}

/** What a Spoke's pools hold in all (their Total Pledged), beside its name. */
function spokePledgedUsd(rows: readonly BorrowPoolRow[]): number {
  return rows.reduce((sum, pool) => sum + (Number.isFinite(pool.tvlUsd) ? pool.tvlUsd : 0), 0)
}

function SpokeSectionOutline({ spoke, rows }: { spoke: BorrowSpoke; rows: BorrowPoolRow[] }) {
  const { compact } = useCurrency()
  return (
    <section className="mb-2" data-testid="borrow-spoke-outline">
      <div className="mt-4">
        <h3 className={cn("mb-0 h-[85px] truncate pt-3 md:h-[93px] md:text-end", SECTION_TITLE_CLASS)}>
          <bdi>{spoke.label}</bdi>
          {" · "}
          <span className="tabular-nums">{listCents(compact(spokePledgedUsd(rows)))}</span>
        </h3>
        {rows.map((pool) => (
          <a key={pool.id} href={borrowMarketDetailPath(pool.id)} className="flex h-[62px] items-center px-4 text-[14px]">
            {formatBorrowPairLabel(pool)}
          </a>
        ))}
      </div>
    </section>
  )
}

const SPOKE_BAR_LAYOUT_CLASS =
  "flex flex-col gap-2 py-2 md:flex-row md:items-center md:justify-between md:gap-3 md:py-3"

const SpokeDesktopSection = memo(function SpokeDesktopSection({
  sectionRef,
  gapAfter,
  activeTab,
  onTabChange,
  tier,
  wallet,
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
  sectionRef: (element: Element | null) => void
  /** Another part follows: the gap before it is inside this section's box, so its title bar stays until the next one pushes it. */
  gapAfter: boolean
  activeTab: SectionTabId
  onTabChange: (tab: SectionTabId) => void
  tier: WindowTier | null
  wallet: WalletView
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
  // Every section renders its rows right away: the page reveal already limits how many rows mount, and a lazily mounted section left a tall blank placeholder (heading over empty space) until it was scrolled to.
  const { compact } = useCurrency()
  return (
    // The gap to the next part (SPOKE_GAP_PX) is a spacer inside the sticky bar's box, so the bar is pushed out by the next
    // one as it arrives instead of leaving early over an empty gap. The negative margin keeps the section's own height
    // and the space between parts as they were (flow-root holds the margins inside the section).
    <section ref={sectionRef} className="mb-2 flow-root" data-testid="borrow-spoke-section">
      <div className={cn("rounded-radius-xl bg-transparent max-md:overflow-clip md:shadow-none", gapAfter && "-mb-10")}>
        <div className={cn(SECTION_STICKY_BAR_CLASS, SPOKE_BAR_LAYOUT_CLASS, "max-md:px-3 max-md:pt-3")}>
          <div className="max-md:hidden">
            <SectionTabs activeTab={activeTab} onTabChange={onTabChange} />
          </div>
          {/* The DEX's logo before the Spoke's full name, as Portfolio's groups draw it.
              Desktop: tabs left, name right; phones: the page's one switch above every Spoke. */}
          <h3
            className={cn("flex min-w-0 items-center gap-2 max-md:order-first", SECTION_TITLE_CLASS)}
            data-testid="borrow-spoke-title"
          >
            <VenueIcon venue={spoke.label} />
            {/* The Spoke's name and what its pools hold in all. No "Sandbox only" chip: the banner on top already says Sandbox. */}
            <span className="min-w-0 break-words">
              <bdi>{spoke.label}</bdi>
              <span className="whitespace-nowrap">
                {" · "}
                <span className="tabular-nums">{listCents(compact(spokePledgedUsd(rows)))}</span>
              </span>
            </span>
          </h3>
        </div>
        <div className="bg-transparent">
          {activeTab === "collateral" ? (
            <CollateralDesktopTable
              rows={rows}
              spokeAssets={borrowAssets}
              pending={pending}
              tier={tier}
              wallet={wallet}
              view={picks.view}
              onViewChange={(view) => onPick(spoke.id, { view })}
              onViewMarket={onViewMarket}
              onUseAsCollateral={onUseAsCollateral}
              embedded
            />
          ) : (
            <BorrowableAssetsPanel rows={borrowAssets} onBorrow={onBorrowAsset} />
          )}
        </div>
        {gapAfter ? <div aria-hidden className="h-10" /> : null}
      </div>
    </section>
  )
})

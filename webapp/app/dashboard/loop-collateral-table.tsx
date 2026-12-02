"use client"

import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { useRouter } from "next/navigation"
import { TableHeaderHint } from "@/app/components/table-header-hint"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import {
  DesktopTableSurface,
  ROW_OPEN_ARROW_CLASS,
  RowOpenArrowIcon,
  ScrollableTable,
} from "@/app/components/market-table-primitives"
import { TokenIcon } from "@/app/components/token-icon"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { pairedLoopBorrowPx, TOKEN_ICON_TABLE_PAIR_WIDTH_PX, TOKEN_ICON_TABLE_PX } from "@/app/lib/token-icon-sizes"
import { formatCompactUsd, formatUsdExact } from "@/app/lib/borrow-market-rows"
import type { LoopPositionLiveApy } from "@/app/dashboard/dashboard-tab-metrics"
import { LiveInterestEarnedUsd } from "@/app/dashboard/live-accrual"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { formatHealthFactor } from "@/app/lib/home-view-model"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { loopMarketHref } from "@/app/lib/loop-system/read-model"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import { formatSectionCount } from "@/app/lib/ui/section-count"
import {
  DASHBOARD_TABLE_REFERENCE_PX,
  TABLE_BODY_ROW,
  TABLE_CELL_INDEX,
  TABLE_CELL_NUMERIC,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_CELL_PRIMARY,
  TABLE_CELL_SECONDARY,
  TABLE_CELL_SECONDARY_UNCOLORED,
  TABLE_HEADER_CELL,
  TABLE_DASHBOARD_INDEX_PADDING,
  TABLE_HEADER_ROW,
  TABLE_INDEX_PHONE_HIDDEN,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  tableColumnLayout,
  tableStickyCell,
} from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"

const LOOP_POSITIONS_LAYOUT = tableColumnLayout(
  [
    "indexCompact",
    "identityCompactIndexed", // Loop
    "metric", // Value + exposure
    "compact", // Net APY + earned
    "metric", // HF + liquidation price
    "arrow",
  ],
  { referenceWidth: DASHBOARD_TABLE_REFERENCE_PX },
)

const MASK = "••••"

/** An active loop on the Dashboard: the position, the Loop market of the debt it owes and its net APY. */
export type DashboardLoopRow = {
  position: LoopPosition
  market: LoopMarket
  /** Net APY at the position's own leverage (percent). */
  netApyPct: number
}

/** The token that stands for the collateral in the paired icons: the pool token the loop does not borrow. */
export function loopCollateralSymbol(market: Pick<LoopMarket, "token0" | "token1" | "debt">) {
  return market.token0.symbol.toUpperCase() === market.debt.symbol.toUpperCase()
    ? market.token1.symbol
    : market.token0.symbol
}

/** "Collateral / borrow": the pool pair, with the debt appended when it is not one of the pool's tokens (GHO). */
export function loopPairLabel(market: Pick<LoopMarket, "pairLabel" | "token0" | "token1" | "debt">) {
  const debt = market.debt.symbol.toUpperCase()
  const inPool = market.token0.symbol.toUpperCase() === debt || market.token1.symbol.toUpperCase() === debt
  return inPool ? market.pairLabel : `${market.pairLabel} / ${formatTokenDisplaySymbol(market.debt.symbol)}`
}

function positionEquityUsd(position: LoopPosition) {
  return Math.max(0, position.collateralValueUsd - position.debtValueUsd)
}

function formatNetApyPct(pct: number) {
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`
}

function netApyToneClass(pct: number) {
  return pct < 0 ? "text-danger" : "text-success"
}

export function LoopCollateralTable({
  rows,
  netApyByPosition,
  showHeading = true,
}: {
  rows: DashboardLoopRow[]
  /** Per-loop Net APY and live carry, keyed by position id. */
  netApyByPosition?: Map<string, LoopPositionLiveApy>
  showHeading?: boolean
}) {
  const router = useRouter()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { t } = useTranslation()
  const usd = (value: number) => (showDollarAmounts ? formatCompactUsd(value) : MASK)
  const liqPrice = (value: number | null) => (value == null ? "—" : showDollarAmounts ? formatUsdExact(value) : MASK)
  const activeRows = rows.filter((row) => row.position.collateralValueUsd > 0)

  const openPosition = (row: DashboardLoopRow) =>
    router.push(loopMarketHref(row.market), { transitionTypes: [NAV_FORWARD] })
  const openManage = (event: React.MouseEvent, row: DashboardLoopRow) => {
    event.stopPropagation()
    openPosition(row)
  }

  if (activeRows.length === 0) {
    return (
      <section>
        {showHeading ? (
          <h3 className="mb-4 text-[18px] font-medium tracking-tight text-foreground md:text-[20px]">
            {t("My Loops")}
          </h3>
        ) : null}
        <div className="rounded-radius-md border border-dashed border-border px-6 py-10 text-center text-[13px] text-muted-foreground">
          {t("No active Loop positions")}
        </div>
      </section>
    )
  }

  return (
    <section>
      {showHeading ? (
        <div className="mb-4">
          <h3 className="text-[18px] font-medium tracking-tight text-foreground md:text-[20px]">{t("My Loops")}</h3>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {formatSectionCount(activeRows.length, "loop", "loops")}
          </p>
        </div>
      ) : null}

      <DesktopTableSurface className="!rounded-none">
        <ScrollableTable layout={LOOP_POSITIONS_LAYOUT}>
          <thead>
            <tr className={TABLE_HEADER_ROW}>
              <th className={cn(TABLE_HEADER_CELL, TABLE_DASHBOARD_INDEX_PADDING, TABLE_INDEX_PHONE_HIDDEN)}>#</th>
              <th className={cn(TABLE_HEADER_CELL, "px-4", tableStickyCell("header"))}>
                <MetricHeader
                  label={t("Loop")}
                  help={t("The collateral you supply and the asset you borrow against it to build leverage.")}
                />
              </th>
              <th className={cn(TABLE_HEADER_CELL, "px-4")}>
                <MetricHeader
                  label={t("Value")}
                  help={t(
                    "Your own capital in the loop (exposure minus debt). Exposure is your total leveraged position.",
                  )}
                />
              </th>
              <th className={cn(TABLE_HEADER_CELL, "px-4")}>
                <MetricHeader
                  label={t("APY")}
                  help={t(
                    "Net yield after borrow costs, on your capital. The figure below is interest earned so far, ticking live.",
                  )}
                />
              </th>
              <th className={cn(TABLE_HEADER_CELL, "px-4")}>
                <MetricHeader
                  label={t("Risk")}
                  help={t(
                    "Health factor, and the collateral price at which this loop is liquidated. Below 1.0 triggers liquidation.",
                  )}
                />
              </th>
              <th className={cn(TABLE_HEADER_CELL, "px-4 pr-5 text-right")}>
                <span className="sr-only">{t("Manage")}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border dark:divide-white/6">
            {activeRows.map((row, index) => (
              <tr
                key={row.position.id}
                className={`${TABLE_BODY_ROW} group cursor-pointer transition-colors`}
                onClick={() => openPosition(row)}
              >
                <td
                  className={cn(
                    TABLE_DASHBOARD_INDEX_PADDING,
                    TABLE_CELL_INDEX,
                    TABLE_INDEX_PHONE_HIDDEN,
                    TABLE_ROW_HOVER_BG,
                  )}
                >
                  {index + 1}
                </td>
                <LoopCell row={row} />
                <ValueCell position={row.position} usd={usd} />
                <NetApyCell apy={netApyByPosition?.get(row.position.id)} showDollarAmounts={showDollarAmounts} />
                <RiskCell row={row} liqPrice={liqPrice} />
                <td className={cn(TABLE_CELL_PADDING_TRAILING, "text-right", TABLE_ROW_HOVER_RIGHT)}>
                  {/* Row-open arrow: it opens the same Loop market page as the row click (labeled pills are
                   * reserved for actions that start a transaction). */}
                  <button
                    type="button"
                    aria-label={t("Manage")}
                    title={t("Manage")}
                    className={ROW_OPEN_ARROW_CLASS}
                    onClick={(event) => openManage(event, row)}
                  >
                    <RowOpenArrowIcon />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollableTable>
      </DesktopTableSurface>
    </section>
  )
}

function MetricHeader({ label, help }: { label: string; help: string }) {
  return (
    <TableHeaderHint hint={help} className="inline-flex items-center gap-1">
      {label}
    </TableHeaderHint>
  )
}

/** The collateral's icon with the borrowed asset's smaller icon on its corner. */
export function LoopPairedTokenIcons({
  collateralSymbol,
  borrowSymbol,
}: {
  collateralSymbol: string
  borrowSymbol: string
}) {
  return (
    <span
      className="relative block shrink-0"
      style={{ height: TOKEN_ICON_TABLE_PX, width: TOKEN_ICON_TABLE_PAIR_WIDTH_PX }}
    >
      <TokenIcon symbol={collateralSymbol} size="table" className="absolute left-0 top-0" />
      <TokenIcon
        symbol={borrowSymbol}
        size="md"
        pixelSize={pairedLoopBorrowPx(TOKEN_ICON_TABLE_PX)}
        className="absolute bottom-0 right-0 z-10"
      />
    </span>
  )
}

function LoopCell({ row }: { row: DashboardLoopRow }) {
  const { t } = useTranslation()
  return (
    <td className={cn(TABLE_CELL_PADDING, tableStickyCell("body"))}>
      <div className="flex min-w-0 items-center gap-3">
        <LoopPairedTokenIcons
          collateralSymbol={loopCollateralSymbol(row.market)}
          borrowSymbol={row.market.debt.symbol}
        />
        <span className="min-w-0">
          <span className={cn("block truncate", TABLE_CELL_PRIMARY)}>{loopPairLabel(row.market)}</span>
          <span className={cn("block truncate", TABLE_CELL_SECONDARY)}>
            {row.position.leverage.toFixed(2)}x {t("leverage")}
          </span>
        </span>
      </div>
    </td>
  )
}

function ValueCell({ position, usd }: { position: LoopPosition; usd: (value: number) => string }) {
  const { t } = useTranslation()
  return (
    <td className={cn(TABLE_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
      <span className={cn("block", TABLE_CELL_NUMERIC)}>{usd(positionEquityUsd(position))}</span>
      <span className={cn("block", TABLE_CELL_SECONDARY)}>
        {usd(position.collateralValueUsd)} {t("Exp.")}
      </span>
    </td>
  )
}

function NetApyCell({ apy, showDollarAmounts }: { apy: LoopPositionLiveApy | undefined; showDollarAmounts: boolean }) {
  if (!apy) {
    return (
      <td className={cn(TABLE_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
        <span className={cn("block", TABLE_CELL_NUMERIC)}>—</span>
      </td>
    )
  }
  return (
    <td className={cn(TABLE_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
      <span className={cn("block", TABLE_CELL_NUMERIC, netApyToneClass(apy.netApyPct))}>
        {formatNetApyPct(apy.netApyPct)}
      </span>
      {apy.carry ? (
        <span className={cn("block", TABLE_CELL_SECONDARY_UNCOLORED, "text-success")}>
          {showDollarAmounts ? (
            <LiveInterestEarnedUsd
              anchorMs={apy.carry.accrualSinceMs}
              ratePerYearUsd={apy.carry.ratePerYearUsd}
              baseUsd={apy.carry.baseUsd}
            />
          ) : (
            MASK
          )}
        </span>
      ) : (
        // The chain read does not record when a loop opened, so the carry earned so far is not known.
        <span className={cn("block", TABLE_CELL_SECONDARY)}>—</span>
      )}
    </td>
  )
}

function liqPriceLabel(t: (key: string) => string, row: DashboardLoopRow, liqPrice: (value: number | null) => string) {
  const price = row.position.liquidationPriceUsd ?? null
  if (price == null) return `${t("Liq.")} —`
  return `${t("Liq.")} ${liqPrice(price)} (${formatTokenDisplaySymbol(loopCollateralSymbol(row.market))})`
}

function RiskCell({ row, liqPrice }: { row: DashboardLoopRow; liqPrice: (value: number | null) => string }) {
  const { t } = useTranslation()
  return (
    <td className={cn(TABLE_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
      <span className={cn("block", TABLE_CELL_NUMERIC, healthFactorBand(row.position.healthFactor).textClass)}>
        {t("HF")} {formatHealthFactor(row.position.healthFactor)}
      </span>
      <span className={cn("block", TABLE_CELL_SECONDARY)}>{liqPriceLabel(t, row, liqPrice)}</span>
    </td>
  )
}

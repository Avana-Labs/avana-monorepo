"use client"

import { Fragment, useMemo } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { TableHeaderHint } from "@/app/components/table-header-hint"
import { TokenIcon } from "@/app/components/token-icon"
import { DesktopTableSurface, ScrollableTable } from "@/app/components/market-table-primitives"
import { detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { useAvanaIdentity, useLoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { formatActionHealthFactor } from "@/app/lib/action-system/formatters"
import { requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatPercent } from "@/app/lib/format"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { defaultLoopDebtMarket } from "@/app/lib/loop-system/data"
import { loopNetApy } from "@/app/lib/loop-system/read-model"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import { useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { formatSectionCount } from "@/app/lib/ui/section-count"
import {
  DASHBOARD_TABLE_REFERENCE_PX,
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_NUMERIC,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_TRAILING,
  TABLE_CELL_PRIMARY,
  TABLE_CELL_SECONDARY,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  formatTableHeaderLabel,
  tableColumnLayout,
  tableStickyCell,
} from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"
import { AccountPositionsLoading } from "./_rewards-components/account-sections-shared"
import { DashboardLoopBalanceSection } from "./dashboard-metric-section"
import { buildLoopBalanceMetrics } from "./dashboard-tab-metrics"

const MASK = "••••"

// Four data columns fit the dashboard column; each loop's three actions sit on their own row under
// it, so nothing scrolls sideways on desktop.
const LOOP_POSITIONS_LAYOUT = tableColumnLayout(
  [
    "identityCompact", // Pair + debt asset
    "compact", // Collateral + debt
    "compact", // Leverage + health factor
    "compact", // Net APY
  ],
  { referenceWidth: DASHBOARD_TABLE_REFERENCE_PX },
)
const LOOP_COLUMNS = 4

export type DashboardLoopRow = {
  position: LoopPosition
  market: LoopMarket
  /** Net APY at the position's own leverage (percent). */
  netApyPct: number
}

/**
 * The wallet's active loops: pledged NFTs in a Loop pool that carry debt, each shown in the Loop market of the debt
 * it owes (the same pick the Loop action page makes).
 */
export function buildDashboardLoopRows(
  positions: readonly LoopPosition[],
  markets: readonly LoopMarket[],
): DashboardLoopRow[] {
  return positions.flatMap((position) => {
    if (position.collateralValueUsd <= 0 || position.debtValueUsd <= 0) return []
    const inPool = markets.filter((market) => market.poolSlug === position.marketSlug)
    const market =
      inPool.find((entry) => position.debtReserveIds.includes(entry.debt.reserveId)) ?? defaultLoopDebtMarket(inPool)
    if (!market) return []
    // The position earns its own band's swap fees, not the pool's canonical band's.
    const band = market.bands.find((entry) => entry.marketId === position.marketId)
    const swapFeeApr = band?.swapFeeApr ?? market.swapFeeApr
    const netApyPct = loopNetApy(swapFeeApr, market.debt.borrowApy, position.leverage) * 100
    return [{ position, market, netApyPct }]
  })
}

/** The Dashboard's Loop tab: the wallet's Loop Balance and its loops, read from the Loop session. */
export function DashboardLoopTab({ returnHref = "/dashboard?tab=loop" }: { returnHref?: string }) {
  const { t } = useTranslation()
  const { walletId } = useAvanaIdentity()
  const session = useLoopSessionContext()
  const undeployed = useNetworkModeUndeployed()
  const rows = useMemo(
    () =>
      buildDashboardLoopRows(session.positions, session.markets).sort(
        (left, right) => right.position.collateralValueUsd - left.position.collateralValueUsd,
      ),
    [session.markets, session.positions],
  )
  const metrics = useMemo(
    () =>
      buildLoopBalanceMetrics(
        rows.map(({ position, netApyPct }) => ({
          // NFTs that share an account all report that account's debt.
          accountKey: position.sharesAccount ? `${position.chainId}:${position.marketId}` : position.id,
          collateralValueUsd: position.collateralValueUsd,
          debtValueUsd: position.debtValueUsd,
          healthFactor: position.healthFactor,
          netApyPct,
        })),
      ),
    [rows],
  )

  // Positions are read only once the markets name their pools; with no Loop market there is nothing to read.
  const loading =
    Boolean(walletId) &&
    !undeployed &&
    (!session.marketsLoaded || (session.markets.length > 0 && !session.positionsLoaded))
  if (loading) return <AccountPositionsLoading onRetry={requestBorrowPositionsRefresh} />

  return (
    <section id="dashboard-loop-account" className={`scroll-mt-24 ${detailSectionStackClass}`}>
      <DashboardLoopBalanceSection title={t("Loop Balance")} metrics={metrics} />
      <LoopPositionsTable rows={rows} returnHref={returnHref} />
    </section>
  )
}

function LoopMetricHeader({ label, help }: { label: string; help: string }) {
  return (
    <TableHeaderHint hint={help} className="inline-flex items-center gap-1">
      {formatTableHeaderLabel(label)}
    </TableHeaderHint>
  )
}

export function LoopPositionsTable({ rows, returnHref }: { rows: DashboardLoopRow[]; returnHref: string }) {
  const { t } = useTranslation()
  const router = useRouter()
  const { compact } = useCurrency()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const m = (value: string) => (showDollarAmounts ? value : MASK)

  return (
    <section>
      <div className="mb-3">
        <h3 className="text-[18px] font-medium tracking-tight text-foreground md:text-[20px]">{t("My Loops")}</h3>
        <p className="mt-1 text-[13px] text-muted-foreground">{formatSectionCount(rows.length, "loop", "loops")}</p>
      </div>
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-radius-md border border-dashed border-border px-6 py-10 text-center text-[13px] text-muted-foreground">
          <p>{t("No active loops. Loop a pledged LP position to multiply its yield.")}</p>
          <Link href="/loop" className={primaryCtaClass({ size: "compact" })}>
            {t("Explore Loop markets")}
          </Link>
        </div>
      ) : (
        <DesktopTableSurface className="!rounded-none">
          <ScrollableTable layout={LOOP_POSITIONS_LAYOUT}>
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={cn(TABLE_HEADER_CELL, "px-4", tableStickyCell("header"))}>
                  <LoopMetricHeader
                    label={t("Market")}
                    help={t("The LP pair you pledged and the asset your loop borrows.")}
                  />
                </th>
                <th className={cn(TABLE_HEADER_CELL, "px-4")}>
                  <LoopMetricHeader
                    label={t("Position")}
                    help={t("Collateral value of the pledged position. Below it, the debt it carries.")}
                  />
                </th>
                <th className={cn(TABLE_HEADER_CELL, "px-4")}>
                  <LoopMetricHeader
                    label={t("Leverage")}
                    help={t(
                      "Collateral divided by equity. Below it, the health factor: under 1 the position can be liquidated.",
                    )}
                  />
                </th>
                <th className={cn(TABLE_HEADER_CELL, "px-4 pr-5")}>
                  <LoopMetricHeader
                    label={t("Net APY")}
                    help={t("Swap fees on the looped value minus borrow interest, on your equity, at current rates.")}
                  />
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ position, market, netApyPct }) => {
                const detailHref = `/loop/markets/${market.id}`
                const params = { market: market.id, position: position.id, return: returnHref }
                const actions = [
                  { id: "loop", label: t("Loop more"), href: actionPagePath("loop", "loop", params) },
                  { id: "deleverage", label: t("Deleverage"), href: actionPagePath("loop", "deleverage", params) },
                  { id: "close", label: t("Close"), href: actionPagePath("loop", "close", params) },
                ]
                const debtSymbol = formatTokenDisplaySymbol(market.debt.symbol)
                const healthBand = healthFactorBand(position.healthFactor)
                return (
                  <Fragment key={position.id}>
                    <tr
                      className={`${TABLE_BODY_ROW} group cursor-pointer transition-colors`}
                      onClick={() => router.push(detailHref, { transitionTypes: [NAV_FORWARD] })}
                    >
                      <td className={cn(TABLE_CELL_PADDING, "pl-6", tableStickyCell("body"))}>
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="flex shrink-0 items-center">
                            <TokenIcon symbol={market.token0.symbol} size="md" />
                            <TokenIcon
                              symbol={market.token1.symbol}
                              size="md"
                              className="-ml-2 ring-2 ring-background"
                            />
                          </span>
                          <div className="min-w-0">
                            <div className={cn("truncate", TABLE_CELL_PRIMARY)}>{market.pairLabel}</div>
                            <div className={cn("truncate", TABLE_CELL_SECONDARY)}>
                              {t("Borrows {asset}").replace("{asset}", debtSymbol)}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className={cn(TABLE_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
                        <div className={TABLE_CELL_NUMERIC}>{m(compact(position.collateralValueUsd))}</div>
                        <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums")}>
                          {t("Debt")} {m(compact(position.debtValueUsd))}
                        </div>
                      </td>
                      <td className={cn(TABLE_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
                        <div className={TABLE_CELL_NUMERIC}>{`${position.leverage.toFixed(2)}x`}</div>
                        <div className={cn(TABLE_CELL_SECONDARY, "tabular-nums", healthBand.textClass)}>
                          {t("HF")} {formatActionHealthFactor(position.healthFactor)}
                        </div>
                      </td>
                      <td className={cn(TABLE_CELL_PADDING_TRAILING, TABLE_ROW_HOVER_BG, TABLE_ROW_HOVER_RIGHT)}>
                        <div className={cn(TABLE_CELL_NUMERIC, netApyPct < 0 ? "text-danger" : "text-success")}>
                          {formatPercent(netApyPct, { sign: true })}
                        </div>
                      </td>
                    </tr>
                    <tr className="border-b border-border dark:border-white/6">
                      <td colSpan={LOOP_COLUMNS} className="px-6 pb-4 pt-0">
                        <div className="flex flex-wrap justify-end gap-2">
                          {actions.map((action) => (
                            <Button
                              key={action.id}
                              asChild
                              size="table"
                              variant={action.id === "loop" ? "table-primary" : "table-secondary"}
                              className={TABLE_ACTION_BUTTON}
                            >
                              <Link
                                href={action.href}
                                transitionTypes={[NAV_FORWARD]}
                                onClick={(event) => event.stopPropagation()}
                              >
                                {action.label}
                              </Link>
                            </Button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  </Fragment>
                )
              })}
            </tbody>
          </ScrollableTable>
        </DesktopTableSurface>
      )}
    </section>
  )
}

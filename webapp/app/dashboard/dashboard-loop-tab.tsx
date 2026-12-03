"use client"

import { useMemo } from "react"
import { detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useAvanaIdentity, useLoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { defaultLoopDebtMarket } from "@/app/lib/loop-system/data"
import { loopNetApy } from "@/app/lib/loop-system/read-model"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import { isSandboxPage, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useSandboxLoopAvailableBalances } from "@/app/lib/sandbox-mode/wallet-balances"
import { SuppliesHealthFactorCard } from "./borrow-tab/supplies-table"
import { CurrentLtvCard } from "./borrow-tab/debts-table"
import {
  AccountModuleBoundary,
  AccountPositionsLoading,
  LoopAvailableMarketsCard,
  buildLoopAvailableMarketRows,
} from "./_rewards-components/account-sections-shared"
import { DashboardLoopBalanceSection } from "./dashboard-metric-section"
import { buildLoopBalanceMetrics, buildLoopPositionLiveApy, type LoopBalanceRow } from "./dashboard-tab-metrics"
import { HealthRiskBanner } from "./health-risk-banner"
import { LoopCollateralTable, type DashboardLoopRow } from "./loop-collateral-table"

export type { DashboardLoopRow } from "./loop-collateral-table"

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

/** The Loop Balance input of a Dashboard loop row. */
export function loopBalanceRow({ position, netApyPct }: DashboardLoopRow): LoopBalanceRow {
  return {
    // NFTs that share an account all report that account's debt.
    accountKey: position.sharesAccount ? `${position.chainId}:${position.marketId}` : position.id,
    collateralValueUsd: position.collateralValueUsd,
    debtValueUsd: position.debtValueUsd,
    healthFactor: position.healthFactor,
    netApyPct,
    ...(position.openedAtMs != null ? { openedAtMs: position.openedAtMs } : {}),
  }
}

const NO_SANDBOX_BALANCES: never[] = []

/** The Sandbox engine's Loop-available buckets; empty in the chain modes, which have none. */
function useLoopAvailableBalances(walletId: string | null | undefined) {
  // Both are fixed for the page's life (a mode switch navigates), so every render takes the same branch.
  if (!hasConvexClient || !isSandboxPage()) return NO_SANDBOX_BALANCES
  return useSandboxLoopAvailableBalances(walletId)
}

/**
 * The Dashboard's Loop tab: Loop Balance, Loop Health (lowest position health and LTV), the wallet's loops and what
 * it can loop, read from the Loop session in every network mode.
 */
export function DashboardLoopTab({ returnHref = "/dashboard?tab=loop" }: { returnHref?: string }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { walletId } = useAvanaIdentity()
  const session = useLoopSessionContext()
  const undeployed = useNetworkModeUndeployed()
  const priceFor = useCanonicalPriceFor()
  const sandboxBalances = useLoopAvailableBalances(walletId)

  const rows = useMemo(
    () => buildDashboardLoopRows(session.positions, session.markets),
    [session.markets, session.positions],
  )
  const metrics = useMemo(() => buildLoopBalanceMetrics(rows.map(loopBalanceRow)), [rows])
  const netApyByPosition = useMemo(
    () => new Map(rows.map((row) => [row.position.id, buildLoopPositionLiveApy(loopBalanceRow(row))])),
    [rows],
  )
  const availableRows = useMemo(
    () =>
      sandboxBalances === undefined
        ? undefined
        : buildLoopAvailableMarketRows({
            sandboxBalances,
            positions: session.positions,
            markets: session.markets,
            priceFor,
          }),
    [priceFor, sandboxBalances, session.markets, session.positions],
  )
  // The banner's Deleverage opens the loop closest to liquidation.
  const riskiest = useMemo(
    () =>
      rows
        .filter((row) => row.position.healthFactor != null)
        .reduce<DashboardLoopRow | null>(
          (lowest, row) =>
            lowest == null || (row.position.healthFactor as number) < (lowest.position.healthFactor as number)
              ? row
              : lowest,
          null,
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
      <div className="space-y-4">
        <h3 className="text-[18px] font-medium tracking-tight text-foreground md:text-[20px]">{t("Loop Health")}</h3>
        <HealthRiskBanner
          healthFactor={metrics.lowestHealthFactor}
          product="loop"
          href={
            riskiest
              ? actionPagePath("loop", "deleverage", {
                  market: riskiest.market.id,
                  position: riskiest.position.id,
                  return: returnHref,
                })
              : undefined
          }
        />
        <div className="grid gap-4 xl:grid-cols-2">
          <SuppliesHealthFactorCard
            averageHealthFactor={metrics.lowestHealthFactor}
            showBalance={showDollarAmounts}
            title={t("Lowest Position Health")}
            helpText={t(
              "The health factor of your closest-to-liquidation Loop position — the lowest across your open loops, not the portfolio blend. Below 1.0 triggers liquidation.",
            )}
          />
          <CurrentLtvCard
            borrowedUsd={metrics.totalBorrowedUsd}
            collateralUsd={metrics.positionValueUsd}
            showBalance={showDollarAmounts}
          />
        </div>
      </div>
      <AccountModuleBoundary product="loop">
        <LoopCollateralTable rows={rows} netApyByPosition={netApyByPosition} returnHref={returnHref} />
      </AccountModuleBoundary>
      <LoopAvailableMarketsCard rows={availableRows} title={t("Available to loop")} returnHref={returnHref} />
    </section>
  )
}

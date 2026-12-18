"use client"

import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { AssetPairIcons } from "@/app/components/asset-cell"
import { buildLoopAvailableMarketRows } from "@/app/dashboard/_rewards-components/account-sections-shared"
import { buildDashboardLoopRows } from "@/app/dashboard/dashboard-loop-tab"
import {
  loopCollateralSymbol,
  loopPairLabel,
  loopPositionActionHref,
  type DashboardLoopRow,
} from "@/app/dashboard/loop-collateral-table"
import { useAvanaIdentity, useBorrowSessionContext, useLoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { loopMarketHref } from "@/app/lib/loop-system/read-model"
import { isSandboxPage, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useSandboxLoopAvailableBalances } from "@/app/lib/sandbox-mode/wallet-balances"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { groupLoopsBySpoke, loopEquityUsd, loopKindLabel, loopsNetApyPct } from "../loop-groups"
import { ListHeading, PILL_BUTTON_CLASS, TAB_STATS_GRID_CLASS, TabStat } from "../list-primitives"
import { marketPlacement } from "../use-portfolio-borrow"
import { EmptyList } from "./earn-tab"
import { BorrowingPowerCard, CreditHealthCard } from "./account-cards"
import {
  AccountAction,
  AccountFigure,
  AccountHealthFigure,
  AccountTable,
  AccountTableRow,
  type AccountTableColumn,
} from "./account-table"
import { ListTabLoading } from "./tab-loading"

const RETURN_HREF = "/portfolio?tab=loop"
const MASK = "••••"
const NO_SANDBOX_BALANCES: never[] = []

/** The Sandbox's Loop-available buckets; empty in the chain modes (as on the current Portfolio). */
function useLoopAvailableBalances(walletId: string | null | undefined) {
  // Fixed for the page's life (a mode switch navigates), so every render takes the same branch.
  if (!hasConvexClient || !isSandboxPage()) return NO_SANDBOX_BALANCES
  return useSandboxLoopAvailableBalances(walletId)
}

/** The wallet's loops grouped by Spoke, and the markets it can still loop. */
export function usePortfolioLoops() {
  const session = useLoopSessionContext()
  const borrow = useBorrowSessionContext()
  const { walletId } = useAvanaIdentity()
  const priceFor = useCanonicalPriceFor()
  const sandboxBalances = useLoopAvailableBalances(walletId)
  const rows = useMemo(() => buildDashboardLoopRows(session.positions, session.markets), [session.markets, session.positions])
  const groups = useMemo(
    () => groupLoopsBySpoke(rows, (slug) => marketPlacement(borrow.state, slug)),
    [borrow.state, rows],
  )
  const available = useMemo(
    () =>
      buildLoopAvailableMarketRows({
        sandboxBalances: sandboxBalances ?? [],
        positions: session.positions,
        markets: session.markets,
        priceFor,
      }),
    [priceFor, sandboxBalances, session.markets, session.positions],
  )
  const loading =
    Boolean(walletId) && (!session.marketsLoaded || (session.markets.length > 0 && !session.positionsLoaded))
  return { rows, groups, available, loading }
}

/**
 * The Loop table's value columns, which its loading frame draws too (M1). A phone keeps the net APY, with the
 * position's value under it; from sm the collateral and health factor join it; from xl the row ends on its Loop
 * button. The leverage sits under the net APY, and the debt in the Borrowing Power card the row's tap opens, so every
 * column fits the page's main column whole.
 */
function loopColumns(t: (key: string) => string): AccountTableColumn[] {
  return [
    { id: "collateral", label: t("Collateral"), kind: "metric", showFrom: "sm" },
    { id: "net", label: t("Net APY"), kind: "compact", showFrom: "phone" },
    { id: "health", label: t("Health factor"), kind: "compact", showFrom: "sm" },
  ]
}

/**
 * The markets the wallet can still loop, in the same table (P32): what it has available and the most leverage from sm,
 * and at every width the net APR at that leverage over the target, which a phone shows first, its header's menu
 * switching to the others (C49). Below xl the Open column gives way, and the row's tap opens the market.
 */
function availableColumns(t: (key: string) => string): AccountTableColumn[] {
  return [
    { id: "available", label: t("Available"), kind: "metric", showFrom: "sm" },
    { id: "leverage", label: t("Max leverage"), kind: "compact", showFrom: "sm" },
    { id: "apr", label: t("Net APR"), kind: "compact", showFrom: "phone" },
  ]
}

/** The Loop tab's four figures, which its loading frame names too. */
export const LOOP_TAB_STATS = ["Equity", "Net APR", "Total collateral", "Lowest health factor"] as const

/** The Loop tab's totals over every loop: what its four figures show. */
export function loopTabTotals(rows: readonly DashboardLoopRow[]) {
  const healths = rows.map((row) => row.position.healthFactor).filter((value): value is number => value != null)
  return {
    equityUsd: rows.reduce((sum, row) => sum + loopEquityUsd(row), 0),
    netApyPct: loopsNetApyPct(rows),
    collateralUsd: rows.reduce((sum, row) => sum + Math.max(0, row.position.collateralValueUsd), 0),
    lowestHealthFactor: healths.length ? Math.min(...healths) : null,
  }
}

/**
 * Loop: four figures, as the Earn tab opens, then the wallet's loops in one table (no group card: each loop is its own
 * account, and its row carries its pool and health), riskiest first, then the markets it can still open.
 */
export function LoopTab({ loops }: { loops: ReturnType<typeof usePortfolioLoops> }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, summary } = useCurrency()
  const undeployed = useNetworkModeUndeployed()
  // Signed out: $0 figures and no dashes.
  const guest = useTransactAccess() === "guest"
  if (loops.loading && !undeployed)
    return (
      <ListTabLoading
        stats={LOOP_TAB_STATS}
        heading="My loops"
        columns={loopColumns(t)}
        onRetry={requestBorrowPositionsRefresh}
      />
    )

  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const totals = loopTabTotals(loops.rows)
  const health = (row: DashboardLoopRow) => row.position.healthFactor ?? Number.POSITIVE_INFINITY
  const rows = [...loops.rows].sort((left, right) => health(left) - health(right))
  return (
    <div className="space-y-8">
      <div className={TAB_STATS_GRID_CLASS}>
        <TabStat label={t("Equity")} value={m(summary(totals.equityUsd))} />
        <TabStat
          label={t("Net APR")}
          value={totals.netApyPct != null ? formatApy(totals.netApyPct) : guest ? formatApy(0) : "—"}
          tone={totals.netApyPct != null ? "positive" : undefined}
        />
        <TabStat label={t("Total collateral")} value={m(summary(totals.collateralUsd))} />
        <TabStat
          label={t("Lowest health factor")}
          value={totals.lowestHealthFactor == null ? (guest ? t("None") : "—") : formatHealthFactor(totals.lowestHealthFactor)}
        />
      </div>

      <section>
        <ListHeading title={t("My loops")} />
        {rows.length === 0 ? (
          <EmptyList text={t("No open loops yet.")} />
        ) : (
          <AccountTable columns={loopColumns(t)}>
            {rows.map((row, index) => (
              <LoopAccountRow key={row.position.id} row={row} index={index} />
            ))}
          </AccountTable>
        )}
      </section>

      {loops.available.length > 0 ? (
        <section>
          <ListHeading title={t("Available to loop")} note={t("Markets your wallet can open")} />
          <AccountTable columns={availableColumns(t)} assetLabel={t("Market")} actionLabel={t("Open")}>
            {loops.available.map((row, index) => {
              const href = loopMarketHref(row.market)
              const available = showDollarAmounts ? exact(row.valueUsd) : MASK
              return (
                <AccountTableRow
                  key={row.market.id}
                  index={index}
                  testId="portfolio2-loop-available"
                  href={href}
                  linkLabel={`${t("Open")} ${loopPairLabel(row.market)}`}
                  icon={<TokenIcon symbol={loopCollateralSymbol(row.market)} size="md" />}
                  title={loopPairLabel(row.market)}
                  subtitle={loopKindLabel(row.market)}
                  cells={[
                    <AccountFigure key="available" value={available} />,
                    <AccountFigure key="leverage" value={`${row.market.maxLeverage.toFixed(1)}×`} />,
                    <AccountFigure
                      key="apr"
                      value={formatApy(row.market.netApyAtMax * 100)}
                      toneClassName="text-success"
                      caption={
                        row.market.targetLeverage ? `${t("at")} ${row.market.targetLeverage.toFixed(1)}×` : undefined
                      }
                    />,
                  ]}
                  action={<AccountAction href={href} icon="loop" label={t("Open")} primary />}
                />
              )
            })}
          </AccountTable>
        </section>
      ) : null}
    </div>
  )
}

/** One loop: its pair, collateral, debt, leverage, net APY and health, then Loop and Deleverage. */
function LoopAccountRow({ row, index }: { row: DashboardLoopRow; index: number }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const { position, market } = row
  const band = market.bands.find((entry) => entry.marketId === position.marketId)
  const swapFeeApr = band?.swapFeeApr ?? market.swapFeeApr
  const thresholdPct = (market.liquidationThreshold ?? position.collateralFactor ?? market.collateralFactor) * 100
  return (
    <AccountTableRow
      index={index}
      icon={
        // DS1's 32px overlapped pair.
        <AssetPairIcons
          first={<TokenIcon symbol={market.token0.symbol} size="md" />}
          second={<TokenIcon symbol={market.token1.symbol} size="md" />}
        />
      }
      title={loopPairLabel(market)}
      subtitle={loopKindLabel(market)}
      detailLabel={t("Show Credit Health for {name}").replace("{name}", market.pairLabel)}
      cells={[
        <AccountFigure
          key="collateral"
          value={m(exact(position.collateralValueUsd))}
          caption={`${t("Fee APR")} ${formatApy(swapFeeApr * 100)}`}
        />,
        <AccountFigure
          key="net"
          value={formatApy(row.netApyPct)}
          toneClassName="text-success"
          caption={`${t("at")} ${position.leverage.toFixed(1)}×`}
        />,
        <AccountHealthFigure key="health" value={position.healthFactor} />,
      ]}
      action={
        <AccountAction href={loopPositionActionHref(row, "loop", RETURN_HREF)} icon="loop" label={t("Loop")} primary />
      }
      actions={
        <>
          <AccountAction href={loopPositionActionHref(row, "loop", RETURN_HREF)} icon="loop" label={t("Loop")} primary />
          <AccountAction
            href={loopPositionActionHref(row, "deleverage", RETURN_HREF)}
            icon="deleverage"
            label={t("Deleverage")}
          />
        </>
      }
      detail={
        <div className="space-y-3">
          <div className="grid gap-3 lg:grid-cols-2">
            <CreditHealthCard
              healthFactor={position.healthFactor}
              help={t("This loop's health factor. Each loop is its own account. Below 1.0 triggers liquidation.")}
            />
            <BorrowingPowerCard
              borrowedUsd={position.debtValueUsd}
              collateralUsd={position.collateralValueUsd}
              masked={!showDollarAmounts}
              liquidationThresholdPct={thresholdPct > 0 ? thresholdPct : undefined}
            />
          </div>
          {/* Closing unwinds the whole loop: the one action the row's two buttons leave out. */}
          <div className="flex justify-end">
            <ActionSheetLink className={PILL_BUTTON_CLASS} href={loopPositionActionHref(row, "close", RETURN_HREF)}>
              {t("Close")}
            </ActionSheetLink>
          </div>
        </div>
      }
    />
  )
}

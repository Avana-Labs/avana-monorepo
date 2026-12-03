"use client"

import Link from "next/link"
import { useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { AccountPositionsLoading, buildLoopAvailableMarketRows } from "@/app/dashboard/_rewards-components/account-sections-shared"
import { CurrentLtvCard } from "@/app/dashboard/borrow-tab/debts-table"
import { SuppliesHealthFactorCard } from "@/app/dashboard/borrow-tab/supplies-table"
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
import { loopMarketHref } from "@/app/lib/loop-system/read-model"
import { isSandboxPage, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useSandboxLoopAvailableBalances } from "@/app/lib/sandbox-mode/wallet-balances"
import { groupLoopsBySpoke, loopEquityUsd, loopKindLabel, loopsNetApyPct, type LoopSpokeGroup } from "../loop-groups"
import { ListHeading, ListRow, ListSurface, PILL_BUTTON_CLASS, RowLinkAction } from "../list-primitives"
import { marketPlacement } from "../use-portfolio-borrow"
import { EmptyList } from "./earn-tab"
import { ExpandableRow, GroupFooter, GroupTitle, HealthChip, RowFigure, SpokeGroupCard } from "./group-primitives"

const RETURN_HREF = "/portfolio-2?tab=loop"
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

export function LoopTab({ loops }: { loops: ReturnType<typeof usePortfolioLoops> }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const undeployed = useNetworkModeUndeployed()
  if (loops.loading && !undeployed) return <AccountPositionsLoading onRetry={requestBorrowPositionsRefresh} />

  return (
    <div className="space-y-8">
      {loops.groups.length === 0 ? (
        <EmptyList text={t("No open loops yet.")} />
      ) : (
        <div className="space-y-4">
          {loops.groups.map((group) => (
            <LoopSpokeCard key={group.spokeId} group={group} />
          ))}
        </div>
      )}

      {loops.available.length > 0 ? (
        <section>
          <ListHeading title={t("Available to loop")} note={t("Markets your wallet can open")} />
          <ListSurface>
            {loops.available.map((row) => (
              <ListRow
                key={row.market.id}
                icon={<TokenIcon symbol={loopCollateralSymbol(row.market)} size="md" />}
                title={`${loopKindLabel(row.market)} · ${loopPairLabel(row.market)}`}
                subtitle={`${showDollarAmounts ? exact(row.valueUsd) : MASK} ${t("available")} · ${t("up to")} ${row.market.maxLeverage.toFixed(1)}×`}
                figure={<span className="text-success">{formatApy(row.market.netApyAtMax * 100)} APR</span>}
                caption={row.market.targetLeverage ? `${t("at")} ${row.market.targetLeverage.toFixed(1)}×` : undefined}
                action={<RowLinkAction href={loopMarketHref(row.market)} label={t("Open")} />}
              />
            ))}
          </ListSurface>
        </section>
      ) : null}
    </div>
  )
}

function LoopSpokeCard({ group }: { group: LoopSpokeGroup }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const several = group.loops.length > 1
  const riskiest = group.loops[0]
  const netApy = loopsNetApyPct(group.loops)
  return (
    <SpokeGroupCard
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <GroupTitle
            venue={group.venue}
            dex={group.dex}
            details={[
              group.hub,
              several ? t("{count} loops").replace("{count}", String(group.loops.length)) : t("1 loop"),
            ]}
          />
          <HealthChip value={group.lowestHealthFactor} lowest={several} />
        </div>
      }
      collapsedSummary={
        <GroupFooter
          note={
            <>
              {t("Equity")}{" "}
              <span className="ml-2 font-data text-foreground">{showDollarAmounts ? exact(group.equityUsd) : MASK}</span>
              {netApy != null ? (
                <>
                  {" "}
                  · {t("Net APR")} <span className="text-success">{formatApy(netApy)}</span>
                </>
              ) : null}
            </>
          }
          actions={
            riskiest ? (
              <Link className={PILL_BUTTON_CLASS} href={loopPositionActionHref(riskiest, "deleverage", RETURN_HREF)}>
                {t("Deleverage")}
              </Link>
            ) : null
          }
        />
      }
    >
      {group.loops.map((row) => (
        <LoopAccountRows key={row.position.id} row={row} />
      ))}
    </SpokeGroupCard>
  )
}

function LoopAccountRows({ row }: { row: DashboardLoopRow }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const { position, market } = row
  const band = market.bands.find((entry) => entry.marketId === position.marketId)
  const swapFeeApr = band?.swapFeeApr ?? market.swapFeeApr
  const thresholdPct = (market.liquidationThreshold ?? position.collateralFactor ?? market.collateralFactor) * 100
  return (
    <div className="divide-y divide-border dark:divide-white/6" data-testid="portfolio2-loop-account">
      <ExpandableRow
        label={t("Show Credit Health for {name}").replace("{name}", market.pairLabel)}
        icon={<TokenIcon symbol={loopCollateralSymbol(market)} size="md" />}
        summary={
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] text-foreground">
                {loopKindLabel(market)} · {market.pairLabel} · {position.leverage.toFixed(1)}×
              </div>
              <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{t("Collateral")}</div>
            </div>
            <RowFigure
              value={m(exact(position.collateralValueUsd))}
              caption={`${t("Fee APR")} ${formatApy(swapFeeApr * 100)} × ${position.leverage.toFixed(1)}`}
            />
          </div>
        }
        detail={
          <SuppliesHealthFactorCard
            averageHealthFactor={position.healthFactor}
            showBalance={showDollarAmounts}
            helpText={t("This loop's health factor. Each loop is its own account. Below 1.0 triggers liquidation.")}
          />
        }
      />
      <ExpandableRow
        label={t("Show Borrowing Power for {name}").replace("{name}", market.debt.symbol)}
        icon={<TokenIcon symbol={market.debt.symbol} size="md" />}
        summary={
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] text-foreground">{market.debt.symbol}</div>
              <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                {t("Debt")} · {formatApy(market.debt.borrowApy * 100)} APR
              </div>
            </div>
            <RowFigure value={m(`−${exact(position.debtValueUsd)}`)} />
          </div>
        }
        detail={
          <CurrentLtvCard
            borrowedUsd={position.debtValueUsd}
            collateralUsd={position.collateralValueUsd}
            showBalance={showDollarAmounts}
            liquidationThresholdPct={thresholdPct > 0 ? thresholdPct : undefined}
          />
        }
      />
      <GroupFooter
        note={
          <>
            {t("Equity")} <span className="ml-2 font-data text-foreground">{m(exact(loopEquityUsd(row)))}</span> ·{" "}
            {t("Net APR")} <span className="text-success">{formatApy(row.netApyPct)}</span>
          </>
        }
        actions={
          <>
            <Link className={PILL_BUTTON_CLASS} href={loopPositionActionHref(row, "loop", RETURN_HREF)}>
              {t("Loop more")}
            </Link>
            <Link className={PILL_BUTTON_CLASS} href={loopPositionActionHref(row, "deleverage", RETURN_HREF)}>
              {t("Deleverage")}
            </Link>
            <Link className={PILL_BUTTON_CLASS} href={loopPositionActionHref(row, "close", RETURN_HREF)}>
              {t("Close")}
            </Link>
          </>
        }
      />
    </div>
  )
}

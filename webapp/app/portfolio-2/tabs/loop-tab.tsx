"use client"

import { useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { AssetPairIcons } from "@/app/components/asset-cell"
import { buildLoopAvailableMarketRows } from "@/app/dashboard/_rewards-components/account-sections-shared"
import { buildDashboardLoopRows } from "@/app/dashboard/dashboard-loop-tab"
import {
  loopPairLabel,
  loopPositionActionHref,
  type DashboardLoopRow,
} from "@/app/dashboard/loop-collateral-table"
import {
  useAvanaIdentity,
  useBorrowSessionContext,
  useBorrowSessionContextOptional,
  useLoopSessionContext,
} from "@/app/lib/avana-session/avana-sessions-context"
import { requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { fixedDigits, formatApy, formatMultiple } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { loopBorrowApyParts } from "@/app/lib/loop-system/detail"
import { loopMarketHref } from "@/app/lib/loop-system/read-model"
import { isSandboxPage, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useSandboxLoopAvailableBalances } from "@/app/lib/sandbox-mode/wallet-balances"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { cn } from "@/lib/utils"
import { groupLoopsBySpoke, loopEquityUsd, loopsNetApyPct } from "../loop-groups"
import { ListHeading, TAB_STATS_GRID_CLASS, TabStat } from "../list-primitives"
import { loopKindKey, lpAccountFigures, usageLevel, yearlyCashflow } from "../lp-account-model"
import { marketPlacement } from "../use-portfolio-borrow"
import { EmptyList } from "./earn-tab"
import { AccountAction } from "./account-table"
import {
  EARN_CLASS,
  LP_ACTION_PX,
  LpAccountCard,
  LpAssetCell,
  LpCardCell,
  LpFigure,
  LpHealthCell,
  LpTable,
  LpTableRow,
  LpUsageBar,
  PAY_CLASS,
  UsageTag,
  fillSentence,
  netClass,
  signedPct,
  shortPct,
  type LpTableColumn,
} from "./lp-table"
import { PhoneList, PhoneListRow, PhonePositionCard, useIsPhone } from "./phone-list"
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
 * My loops' value columns (lp-row-final): Collateral over the loop's debt, Net APY over its leverage, and its health
 * over its band, so the tab's Lowest health factor can be traced to its row (as the phone's cards show it). Health
 * gives way between lg and xl, where the rail leaves the pair too little room; the loop's card still shows it there.
 */
function loopColumns(t: (key: string) => string): LpTableColumn[] {
  return [
    { id: "collateral", label: t("Collateral"), px: 150 },
    { id: "net", label: t("Net APY"), px: 112 },
    { id: "health", label: t("Health"), px: 96, wideOnly: true },
  ]
}

/**
 * The markets the wallet can still loop, in the same LP table: what it has available, the most leverage, and the net
 * APR at the target leverage. Below md each stacks as a card whose tap opens the market.
 */
function availableColumns(t: (key: string) => string): LpTableColumn[] {
  return [
    { id: "available", label: t("Available"), px: 150 },
    { id: "leverage", label: t("Max leverage"), px: 108 },
    { id: "apr", label: t("Net APY"), px: 104 },
  ]
}

/** The Loop tab's four figures, which its loading frame names too. */
export const LOOP_TAB_STATS = ["Equity", "Net APY", "Total collateral", "Lowest health factor"] as const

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
  const phone = useIsPhone()
  // Signed out: $0 figures and no dashes.
  const guest = useTransactAccess() === "guest"
  if (loops.loading && !undeployed)
    return (
      <ListTabLoading
        stats={LOOP_TAB_STATS}
        heading="My loops"
        lpColumns={loopColumns(t)}
        onRetry={requestBorrowPositionsRefresh}
      />
    )

  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const totals = loopTabTotals(loops.rows)
  const health = (row: DashboardLoopRow) => row.position.healthFactor ?? Number.POSITIVE_INFINITY
  const rows = [...loops.rows].sort((left, right) => health(left) - health(right))
  return (
    <div className="space-y-8">
      {/* A phone shows the totals only over two loops or more: with one they repeat its card. */}
      <div className={cn(TAB_STATS_GRID_CLASS, rows.length < 2 && "max-md:hidden")}>
        <TabStat label={t("Equity")} value={m(summary(totals.equityUsd))} />
        <TabStat
          label={t("Net APY")}
          value={totals.netApyPct != null ? formatApy(totals.netApyPct) : guest ? formatApy(0) : "—"}
          tone={totals.netApyPct == null ? undefined : totals.netApyPct < 0 ? "negative" : "positive"}
        />
        <TabStat label={t("Total collateral")} value={m(summary(totals.collateralUsd))} />
        <TabStat
          label={t("Lowest health factor")}
          value={totals.lowestHealthFactor == null ? (guest ? t("None") : "—") : formatHealthFactor(totals.lowestHealthFactor)}
        />
      </div>

      {/* 64px between the tables, as the Borrow tab spaces its groups. */}
      <div className="space-y-16 max-md:space-y-10">
        {rows.length === 0 ? (
          <section>
            <ListHeading title={t("My loops")} />
            <EmptyList text={t("No open loops.")} />
          </section>
        ) : (
          // One table per kind of loop, in the Loop page's order (Stable, Blue-chip, Smart), so a wallet sees at a
          // glance which kind it holds little of (Josue, 22 Dec).
          loopKindGroups(rows).map((group) => (
            <section key={group.category} data-testid={`portfolio2-loop-group-${group.category}`}>
              <ListHeading
                title={t(group.title)}
                // The group's equity, named: its rows show each loop's collateral, so a bare sum read as theirs.
                note={`${group.rows.length === 1 ? t("1 loop") : t("{count} loops").replace("{count}", String(group.rows.length))} · ${t("Equity")} ${m(summary(group.equityUsd))}`}
              />
              {phone ? (
                <ul className="divide-y divide-border">
                  {group.rows.map((row) => (
                    <LoopAccountRow key={row.position.id} row={row} phone />
                  ))}
                </ul>
              ) : (
                <LpTable columns={loopColumns(t)} actionPx={LP_ACTION_PX.chipAndChevron}>
                  {group.rows.map((row) => (
                    <LoopAccountRow key={row.position.id} row={row} />
                  ))}
                </LpTable>
              )}
            </section>
          ))
        )}

        {loops.available.length > 0 ? (
          <section>
            <ListHeading title={t("Available to loop")} note={t("Markets your wallet can open")} />
            {phone ? (
              <PhoneList assetLabel={t("Market")} figureLabel={t("Net APY")}>
                {loops.available.map((row) => {
                  const netPct = row.market.netApyAtMax * 100
                  return (
                    <PhoneListRow
                      key={row.market.id}
                      testId="portfolio2-loop-available"
                      // No button in a phone row (C23): the row opens Loop on this market.
                      href={actionPagePath("loop", "loop", { market: row.market.id, return: RETURN_HREF })}
                      linkLabel={`${t("Loop")} ${row.market.pairLabel}`}
                      icon={<LoopPairIcon market={row.market} />}
                      title={row.market.pairLabel}
                      venue={loopVenue(row.market)}
                      // The leverage its rate is earned at, not the most the market allows.
                      detail={t("{amount} available · at {leverage}×")
                        .replace("{amount}", m(summary(row.valueUsd)))
                        .replace("{leverage}", fixedDigits(row.market.targetLeverage ?? row.market.maxLeverage, 2))}
                      figure={signedPct(netPct)}
                      figureToneClassName={netClass(netPct)}
                    />
                  )
                })}
              </PhoneList>
            ) : (
            <LpTable
              columns={availableColumns(t)}
              assetLabel={t("Market")}
              actionLabel={t("Loop")}
              actionPx={LP_ACTION_PX.chip}
            >
              {loops.available.map((row) => {
                const href = loopMarketHref(row.market)
                const available = showDollarAmounts ? exact(row.valueUsd) : MASK
                const netPct = row.market.netApyAtMax * 100
                return (
                  <LpTableRow
                    key={row.market.id}
                    testId="portfolio2-loop-available"
                    href={href}
                    linkLabel={`${t("Loop")} ${row.market.pairLabel}`}
                    asset={
                      <LpAssetCell
                        icon={<LoopPairIcon market={row.market} />}
                        pair={row.market.pairLabel}
                        venue={loopVenue(row.market)}
                        detail={loopDetail(row.market, t)}
                      />
                    }
                    cells={[
                      <LpFigure key="available" label={t("Available")} value={available} />,
                      <LpFigure key="leverage" label={t("Max leverage")} value={formatMultiple(row.market.maxLeverage)} />,
                      <LpFigure
                        key="apr"
                        label={t("Net APY")}
                        value={signedPct(netPct)}
                        toneClassName={netClass(netPct)}
                        caption={
                          row.market.targetLeverage
                            ? t("at {leverage}").replace("{leverage}", formatMultiple(row.market.targetLeverage))
                            : undefined
                        }
                      />,
                    ]}
                    action={<AccountAction href={href} icon="loop" label={t("Loop")} primary />}
                  />
                )
              })}
            </LpTable>
            )}
          </section>
        ) : null}
      </div>
    </div>
  )
}

/** The Loop page's kinds of loop, in its order, each with its table title (literal keys for the locale tests). */
const LOOP_KIND_GROUPS = [
  { category: "stable", title: "Stable Loops" },
  { category: "blue-chip", title: "Blue-chip Loops" },
  { category: "smart", title: "Smart Loops" },
] as const

/** My loops split by kind (rows keep their order, lowest health first); a loop of no known kind goes under "My loops". */
export function loopKindGroups(rows: readonly DashboardLoopRow[]) {
  const known = new Set<string>(LOOP_KIND_GROUPS.map((group) => group.category))
  const groups = [
    ...LOOP_KIND_GROUPS.map((group) => ({ ...group, rows: rows.filter((row) => row.market.category === group.category) })),
    { category: "other", title: "My loops", rows: rows.filter((row) => !known.has(String(row.market.category))) },
  ]
  return groups
    .filter((group) => group.rows.length > 0)
    .map((group) => ({ ...group, equityUsd: group.rows.reduce((sum, row) => sum + loopEquityUsd(row), 0) }))
}

/** Loop pools are Uniswap v4 pools (LoopHook): the venue whose logo a loop's row shows, when its market names none. */
function loopVenue(market: DashboardLoopRow["market"]): string {
  return market.poolVenue?.trim() || "Uniswap v4"
}

/** The pool's two coins, DS1's 32px overlapped pair. */
function LoopPairIcon({ market }: { market: DashboardLoopRow["market"] }) {
  return (
    <AssetPairIcons
      first={<TokenIcon symbol={market.token0.symbol} size="md" />}
      second={<TokenIcon symbol={market.token1.symbol} size="md" />}
    />
  )
}

/** A loop's second line: its kind, and the coin it borrows when that is not one of the pair (S7-94). */
function loopDetail(market: DashboardLoopRow["market"], t: (key: string) => string): string {
  const kind = t(loopKindKey(market))
  if (loopPairLabel(market) === market.pairLabel) return kind
  return `${kind} · ${t("borrows {symbol}").replace("{symbol}", formatTokenDisplaySymbol(market.debt.symbol))}`
}

/**
 * One loop (lp-row-final): its pair over its kind, its collateral over its debt, its net APY over its leverage, then
 * one Loop button and the chevron that opens its card: health, leverage, how much of its limit the debt uses, its fee
 * and borrow APRs, the bar, a sentence on its year of fees and interest over the deposit, then Deleverage and Close.
 */
function LoopAccountRow({ row, phone = false }: { row: DashboardLoopRow; phone?: boolean }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, summary } = useCurrency()
  const borrowSession = useBorrowSessionContextOptional()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const { position, market } = row
  const band = market.bands.find((entry) => entry.marketId === position.marketId)
  const swapFeeApr = band?.swapFeeApr ?? market.swapFeeApr
  const collateralFactor = position.collateralFactor || market.collateralFactor
  const collateralFactorPct = collateralFactor > 0 ? collateralFactor * 100 : null
  // The liquidation threshold the loop's market reports, else its Borrow pool's own (the same market's risk config).
  const poolThresholdWad = borrowSession?.state.markets[market.poolSlug]?.riskConfig.liquidationThresholdWad
  const liquidationThreshold =
    market.liquidationThreshold ?? (poolThresholdWad != null ? Number(poolThresholdWad) / 1e18 : null)
  const liquidationThresholdPct = liquidationThreshold && liquidationThreshold > 0 ? liquidationThreshold * 100 : null
  const figures = lpAccountFigures({
    collateralUsd: position.collateralValueUsd,
    debtUsd: position.debtValueUsd,
    collateralFactorPct,
    liquidationThresholdPct,
  })
  const feeAprPct = swapFeeApr * 100
  const borrowAprPct = market.debt.borrowApy * 100
  // Shown as the Loop page shows it: the base rate, with the green "+X%" this market's risk premium adds.
  const borrowRate = loopBorrowApyParts(market.debt.borrowApy, market.debt.riskPremiumBps)
  // The net over the loop's own deposit (collateral less debt), as its Net APY.
  const cashflow = yearlyCashflow({
    collateralUsd: position.collateralValueUsd,
    debtUsd: position.debtValueUsd,
    feeAprPct,
    borrowAprPct,
    baseUsd: loopEquityUsd(row),
  })
  const pair = market.pairLabel
  const health = position.healthFactor ?? Number.POSITIVE_INFINITY
  const healthBand = healthFactorBand(health)
  if (phone) {
    // S7-122: the Borrow card's design; its third figure is what the loop earns. It opens the market's page (C23).
    return (
      <PhonePositionCard
        icon={<LoopPairIcon market={market} />}
        title={pair}
        venue={loopVenue(market)}
        detail={`${loopDetail(market, t)} · ${formatMultiple(position.leverage)}`}
        healthFactor={position.healthFactor}
        figures={[
          { label: t("Collateral"), value: m(exact(position.collateralValueUsd)) },
          { label: t("Debt"), value: m(exact(position.debtValueUsd)) },
          { label: t("Net APY"), value: signedPct(row.netApyPct), toneClassName: netClass(row.netApyPct) },
        ]}
        usage={figures}
        liquidationThresholdPct={liquidationThresholdPct}
        href={loopMarketHref(market)}
      />
    )
  }
  // From md the row's one button: Loop, and its icon opens Deleverage and Close (no buttons in the card).
  const rowLoop = (
    <AccountAction
      href={loopPositionActionHref(row, "loop", RETURN_HREF)}
      icon="loop"
      label={t("Loop")}
      primary
      menuLabel={t("Manage {name}").replace("{name}", pair)}
      menu={[
        { label: t("Deleverage"), icon: "deleverage", href: loopPositionActionHref(row, "deleverage", RETURN_HREF) },
        { label: t("Close"), icon: "close", href: loopPositionActionHref(row, "close", RETURN_HREF) },
      ]}
    />
  )
  return (
    <LpTableRow
      asset={
        <LpAssetCell
          icon={<LoopPairIcon market={market} />}
          pair={pair}
          venue={loopVenue(market)}
          detail={loopDetail(market, t)}
        />
      }
      toggleLabel={t("Show details for {name}").replace("{name}", pair)}
      cells={[
        <LpFigure
          key="collateral"
          label={t("Collateral")}
          value={m(exact(position.collateralValueUsd))}
          caption={t("Debt {amount}").replace("{amount}", m(summary(position.debtValueUsd)))}
        />,
        <LpFigure
          key="net"
          label={t("Net APY")}
          value={formatApy(row.netApyPct)}
          toneClassName={netClass(row.netApyPct)}
          caption={t("at {leverage}").replace("{leverage}", formatMultiple(position.leverage))}
        />,
        <LpFigure
          key="health"
          label={t("Health")}
          value={formatHealthFactor(health)}
          toneClassName={healthBand.status.textClass}
          caption={t(healthBand.label)}
        />,
      ]}
      action={rowLoop}
      card={
        <LpAccountCard
          cells={
            <>
              <LpHealthCell healthFactor={position.healthFactor} />
              <LpCardCell label={t("Leverage")}>{formatMultiple(position.leverage)}</LpCardCell>
              <LpCardCell label={t("Used")}>
                <span>{m(summary(position.debtValueUsd))}</span>
                {figures.usedPct != null ? (
                  <UsageTag pct={shortPct(figures.usedPct)} level={usageLevel(figures.usedPct)} />
                ) : null}
              </LpCardCell>
              <LpCardCell label={t("Fee APR")}>
                <span className="text-success">{signedPct(feeAprPct)}</span>
              </LpCardCell>
              {/* The loop's borrow cost is an APY (`LoopMarket.debt.borrowApy`): "Borrow APY" on every Loop surface. */}
              <LpCardCell label={t("Borrow APY")}>
                <span className="text-orange-600 dark:text-orange-400">{`\u2212${formatApy(borrowRate.baseApy * 100)}`}</span>
                {borrowRate.premiumLabel ? (
                  <span className="text-[13px] text-success" data-testid="risk-premium-label">
                    {borrowRate.premiumLabel}
                  </span>
                ) : null}
              </LpCardCell>
            </>
          }
          bar={
            <LpUsageBar
              figures={figures}
              collateralFactorPct={collateralFactorPct}
              liquidationThresholdPct={liquidationThresholdPct}
            />
          }
          summary={fillSentence(
            t("Each year you earn {earn} in fees and pay {pay} in interest: net {net} on your deposit."),
            {
              earn: <b className={EARN_CLASS}>{m(summary(cashflow.earnUsd))}</b>,
              pay: <b className={PAY_CLASS}>{m(summary(cashflow.payUsd))}</b>,
              net: <b className={netClass(cashflow.netPct)}>{signedPct(cashflow.netPct)}</b>,
            },
          )}
        />
      }
    />
  )
}

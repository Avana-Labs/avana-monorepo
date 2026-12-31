"use client"

import { useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { TokenIcon } from "@/app/components/token-icon"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { AssetPairIcons } from "@/app/components/asset-cell"
import { buildLoopAvailableMarketRows } from "@/app/dashboard/_rewards-components/account-sections-shared"
import { LiveAccruingUsd } from "@/app/dashboard/live-accrual"
import { buildDashboardLoopRows } from "@/app/dashboard/dashboard-loop-tab"
import {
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
import { useSandboxPage, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useSandboxLoopAvailableBalances } from "@/app/lib/sandbox-mode/wallet-balances"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { normalizeBorrowTokenSymbol } from "@/app/lib/borrow-market-rows"
import { cn } from "@/lib/utils"
import { groupLoopsBySpoke, loopEquityUsd, loopsNetApyPct } from "../loop-groups"
import { ListHeading, TAB_STATS_GRID_CLASS, TabStat, noteFigure } from "../list-primitives"
import { loopKindKey, lpAccountFigures, usageLevel, yearlyCashflow } from "../lp-account-model"
import { marketPlacement } from "../use-portfolio-borrow"
import { useSteadyFigures } from "../use-steady-figures"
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

function useLoopAvailableBalances(walletId: string | null | undefined) {
  const sandbox = useSandboxPage()
  if (!hasConvexClient || !sandbox) return NO_SANDBOX_BALANCES
  return useSandboxLoopAvailableBalances(walletId)
}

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
  // A Sandbox reload paints the tab's last loops (its tab copy, as the hero's) while the Sandbox engine starts. A
  // position's liquidity is a bigint, kept as text.
  const sandbox = useSandboxPage()
  const read = useMemo(() => ({ rows: rows.map(rowForCopy), available }), [available, rows])
  const copy = useSteadyFigures(sandbox && walletId ? `sandbox-loops:${walletId}` : null, read, !loading, { session: true })
  const kept = loading && sandbox && walletId ? copy : null
  const tab = useMemo(() => {
    if (!kept) return { rows, groups, available, loading }
    const keptRows = kept.rows.map(rowFromCopy)
    return {
      rows: keptRows,
      groups: groupLoopsBySpoke(keptRows, (slug) => marketPlacement(borrow.state, slug)),
      available: kept.available,
      loading: false,
    }
  }, [available, borrow.state, groups, kept, loading, rows])
  return { rows, groups, available, loading, tab }
}

type LoopRowCopy = Omit<DashboardLoopRow, "position"> & { position: Omit<DashboardLoopRow["position"], "liquidity"> & { liquidity: string } }
const rowForCopy = (row: DashboardLoopRow): LoopRowCopy => ({ ...row, position: { ...row.position, liquidity: row.position.liquidity.toString() } })
const rowFromCopy = (row: LoopRowCopy): DashboardLoopRow => ({ ...row, position: { ...row.position, liquidity: BigInt(row.position.liquidity) } })

/** My loops' value columns (lp-row-final): Collateral over the loop's debt, Net APY over its leverage, and its health over its band, so the tab's Lowest health factor can be traced to its row (as the phone's cards show it). */
function loopColumns(t: (key: string) => string): LpTableColumn[] {
  return [
    { id: "collateral", label: t("Collateral"), px: 130 },
    { id: "net", label: t("Net APY"), px: 76 },
    { id: "health", label: t("Health"), px: 80 },
  ]
}

/** From 1024 to 1279 the 700px row keeps the pair's two lines whole: Max leverage, which the Net APY's "at 3.42×" already sums up, shows from 1280. Each column is its content's width ("$17,482,961.37", the "Max leverage" label, "+12.34%" over "at 3.42×"), the Asset column the rest, so "Blue-chip · GHO debt" reads whole at 1280 and up. */
function availableColumns(t: (key: string) => string): LpTableColumn[] {
  return [
    { id: "available", label: t("Available"), px: 126 },
    { id: "leverage", label: t("Max leverage"), px: 104, wideOnly: true },
    { id: "apr", label: t("Net APY"), px: 84 },
  ]
}

export const LOOP_TAB_STATS = ["Equity", "Net APY", "Total collateral", "Lowest health factor"] as const

export function loopTabTotals(rows: readonly DashboardLoopRow[]) {
  const healths = rows.map((row) => row.position.healthFactor).filter((value): value is number => value != null)
  return {
    equityUsd: rows.reduce((sum, row) => sum + loopEquityUsd(row), 0),
    netApyPct: loopsNetApyPct(rows),
    collateralUsd: rows.reduce((sum, row) => sum + Math.max(0, row.position.collateralValueUsd), 0),
    lowestHealthFactor: healths.length ? Math.min(...healths) : null,
  }
}

export function LoopTab({ loops }: { loops: ReturnType<typeof usePortfolioLoops>["tab"] }) {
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
        heading="My Leverage"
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
          tone={totals.netApyPct == null ? undefined : totals.netApyPct < 0 ? "negative" : undefined}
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
            <ListHeading title={t("My Leverage")} />
            <EmptyList text={t("No Leverage positions.")} />
          </section>
        ) : (
          loopKindGroups(rows).map((group) => (
            <section key={group.category} data-testid={`portfolio2-loop-group-${group.category}`}>
              <ListHeading
                title={t(group.title)}
                note={`${group.rows.length === 1 ? t("1 position") : t("{count} positions").replace("{count}", String(group.rows.length))} · ${t("Equity")} ${noteFigure(m(summary(group.equityUsd)))}`}
              />
              {phone ? (
                <ul className="divide-y divide-border">
                  {group.rows.map((row) => (
                    <LoopAccountRow key={row.position.id} row={row} phone />
                  ))}
                </ul>
              ) : (
                <LpTable columns={loopColumns(t)} actionPx={LP_ACTION_PX.manage}>
                  {group.rows.map((row, index) => (
                    <LoopAccountRow
                      key={row.position.id}
                      row={row}
                      index={index}
                      kindInHeading={group.category !== "other"}
                    />
                  ))}
                </LpTable>
              )}
            </section>
          ))
        )}

        {loops.available.length > 0 ? (
          <section>
            <ListHeading title={t("Available to leverage")} note={t("Markets your wallet can open")} />
            {phone ? (
              <PhoneList assetLabel={t("Market")} figureLabel={t("Net APY")}>
                {loops.available.map((row) => {
                  const netPct = row.market.netApyAtMax * 100
                  return (
                    <PhoneListRow
                      key={row.market.id}
                      testId="portfolio2-loop-available"
                      href={actionPagePath("loop", "loop", { market: row.market.id, return: RETURN_HREF })}
                      linkLabel={`${t("Leverage")} ${row.market.pairLabel}`}
                      icon={<LoopPairIcon market={row.market} />}
                      title={row.market.pairLabel}
                      venue={loopVenue(row.market)}
                      detail={t("{amount} available · at {leverage}×")
                        .replace("{amount}", m(summary(row.valueUsd)))
                        .replace("{leverage}×", formatMultiple(row.market.targetLeverage ?? row.market.maxLeverage))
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
              actionLabel={t("Leverage")}
              actionPx={LP_ACTION_PX.chip}
              assetTakesSpare
            >
              {loops.available.map((row, index) => {
                const href = loopMarketHref(row.market)
                const available = showDollarAmounts ? exact(row.valueUsd) : MASK
                const netPct = row.market.netApyAtMax * 100
                return (
                  <LpTableRow
                    key={row.market.id}
                    index={index}
                    testId="portfolio2-loop-available"
                    href={href}
                    linkLabel={`${t("Leverage")} ${row.market.pairLabel}`}
                    asset={
                      <LpAssetCell
                        icon={<LoopPairIcon market={row.market} />}
                        pair={row.market.pairLabel}
                        venue={loopVenue(row.market)}
                        detail={loopDetail(row.market, t)}
                        detailShort={loopDebtLabel(row.market, t)}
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
                    action={<AccountAction href={href} icon="loop" label={t("Leverage")} primary />}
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

const LOOP_KIND_GROUPS = [
  { category: "stable", title: "Stable Leverage" },
  { category: "blue-chip", title: "Blue-chip Leverage" },
  { category: "smart", title: "Smart Leverage" },
] as const

export function loopKindGroups(rows: readonly DashboardLoopRow[]) {
  const known = new Set<string>(LOOP_KIND_GROUPS.map((group) => group.category))
  const groups = [
    ...LOOP_KIND_GROUPS.map((group) => ({ ...group, rows: rows.filter((row) => row.market.category === group.category) })),
    { category: "other", title: "My Leverage", rows: rows.filter((row) => !known.has(String(row.market.category))) },
  ]
  return groups
    .filter((group) => group.rows.length > 0)
    .map((group) => ({ ...group, equityUsd: group.rows.reduce((sum, row) => sum + loopEquityUsd(row), 0) }))
}

function loopVenue(market: DashboardLoopRow["market"]): string {
  return market.poolVenue?.trim() || "Uniswap v4"
}

function LoopPairIcon({ market }: { market: DashboardLoopRow["market"] }) {
  return (
    <AssetPairIcons
      first={<TokenIcon symbol={market.token0.symbol} size="md" />}
      second={<TokenIcon symbol={market.token1.symbol} size="md" />}
    />
  )
}

const LOOP_KIND_SHORT: Readonly<Record<string, string>> = { stable: "Stable", "blue-chip": "Blue-chip", smart: "Smart" }

/** The pair's second line, short enough for the narrowest row: the loop's kind and what it borrows ("Blue-chip · GHO debt"). */
export function loopDetail(market: Pick<DashboardLoopRow["market"], "category" | "debt">, t: (key: string) => string): string {
  const short = LOOP_KIND_SHORT[String(market.category)]
  const kind = short ? t(short) : t(loopKindKey(market))
  return `${kind} · ${loopDebtLabel(market, t)}`
}

/** The second line where the kind does not fit beside it ("GHO debt"). */
export function loopDebtLabel(market: Pick<DashboardLoopRow["market"], "debt">, t: (key: string) => string): string {
  // Named as the pair above it ("rETH / WETH" over "WETH debt", never "ETH debt").
  return t("{symbol} debt").replace("{symbol}", normalizeBorrowTokenSymbol(formatTokenDisplaySymbol(market.debt.symbol)))
}

/** One loop (lp-row-final): its pair over its kind, its collateral over its debt, its net APY over its leverage, then one Loop button and the chevron that opens its card: health, leverage, how much of its limit the debt uses, its fee and borrow APRs, the bar, a sentence on its year of fees and interest over the deposit, then Deleverage and Close. */
function LoopAccountRow({
  row,
  index,
  kindInHeading = false,
  phone = false,
}: {
  row: DashboardLoopRow
  index?: number
  /** The group's heading already names the loop's kind ("Blue-chip Leverage"): the second line keeps only its debt. */
  kindInHeading?: boolean
  phone?: boolean
}) {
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
  const borrowRate = loopBorrowApyParts(market.debt.borrowApy, market.debt.riskPremiumBps)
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
  // The debt ticks up with its interest, as Borrow's debt does (the same live figure).
  const debtPerYearUsd = position.debtValueUsd > 0 ? position.debtValueUsd * Math.max(0, market.debt.borrowApy) : 0
  const liveDebt = showDollarAmounts && debtPerYearUsd > 0
  const debtFigure = (fit: boolean) =>
    liveDebt ? (
      <LiveAccruingUsd baseUsd={position.debtValueUsd} ratePerYearUsd={debtPerYearUsd} fractionDigits={2} fit={fit} />
    ) : null
  const [debtBefore, debtAfter = ""] = t("Debt {amount}").split("{amount}")
  if (phone) {
    return (
      <PhonePositionCard
        icon={<LoopPairIcon market={market} />}
        title={pair}
        venue={loopVenue(market)}
        detail={`${loopDetail(market, t)} · ${formatMultiple(position.leverage)}`}
        healthFactor={position.healthFactor}
        figures={[
          { label: t("Collateral"), value: m(exact(position.collateralValueUsd)) },
          { label: t("Debt"), value: debtFigure(true) ?? m(exact(position.debtValueUsd)) },
          { label: t("Net APY"), value: signedPct(row.netApyPct), toneClassName: netClass(row.netApyPct) },
        ]}
        usage={figures}
        liquidationThresholdPct={liquidationThresholdPct}
        href={loopMarketHref(market)}
      />
    )
  }
  const rowLoop = (
    <AccountAction
      href={loopPositionActionHref(row, "loop", RETURN_HREF)}
      icon="loop"
      label={t("Leverage")}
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
      index={index}
      asset={
        <LpAssetCell
          icon={<LoopPairIcon market={market} />}
          pair={pair}
          venue={loopVenue(market)}
          detail={kindInHeading ? loopDebtLabel(market, t) : loopDetail(market, t)}
          detailShort={kindInHeading ? undefined : loopDebtLabel(market, t)}
        />
      }
      toggleLabel={t("Show details for {name}").replace("{name}", pair)}
      cells={[
        <LpFigure
          key="collateral"
          label={t("Collateral")}
          value={m(exact(position.collateralValueUsd))}
          captionFits={liveDebt}
          caption={
            liveDebt ? (
              // The live figure goes compact beside its words ("Debt $17.52M") rather than the whole line drawing smaller.
              // It may run into the cell's end padding (the next column keeps its own), so beside a longer word
              // ("Schulden $10.025,80") it stays whole as its column's other rows.
              <span className="-me-3 flex min-w-0">
                <span className="shrink-0 whitespace-pre">{debtBefore}</span>
                <span className="min-w-0 flex-1">{debtFigure(true)}</span>
                {debtAfter ? <span className="shrink-0 whitespace-pre">{debtAfter}</span> : null}
              </span>
            ) : (
              t("Debt {amount}").replace("{amount}", m(summary(position.debtValueUsd)))
            )
          }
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
                <span>{debtFigure(false) ?? m(summary(position.debtValueUsd))}</span>
                {figures.usedPct != null ? (
                  <UsageTag pct={shortPct(figures.usedPct)} level={usageLevel(figures.usedPct)} />
                ) : null}
              </LpCardCell>
              <LpCardCell label={t("Fee APY")}>
                <span>{signedPct(feeAprPct)}</span>
              </LpCardCell>
              {/* The loop's borrow cost is an APY (`LoopMarket.debt.borrowApy`): "Borrow APY" on every Loop surface. */}
              <LpCardCell label={t("Borrow APY")}>
                <span>{`\u2212${formatApy(borrowRate.baseApy * 100)}`}</span>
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
              net: <b className={cn("font-medium", netClass(cashflow.netPct))}>{signedPct(cashflow.netPct)}</b>,
            },
          )}
        />
      }
    />
  )
}

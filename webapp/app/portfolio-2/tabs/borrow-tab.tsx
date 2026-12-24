"use client"

import { TokenBubble } from "@/app/borrow/components/atoms"
import { AssetPairIcons } from "@/app/components/asset-cell"
import { LiveAccruingUsd, LiveOwedTodayUsd } from "@/app/dashboard/live-accrual"
import { ASSET_ICON_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { accountLiquidationThresholdPct } from "@/app/lib/borrow-system/dashboard-selectors"
import { requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor, homeVisualToBorrowVisual } from "@/app/lib/data/borrow-domain"
import type { DebtRowContext } from "@/app/lib/data/borrow-position-types"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { marketBorrowApyFigures, riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { formatApy } from "@/app/lib/format"
import { formatLpPoolDetail, lpPoolLabel } from "@/app/lib/lend-system/market-labels"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import type { BorrowAccountBlock, BorrowSpokeGroup } from "../borrow-groups"
import { lpAccountFigures, usageLevel, weightedBorrowAprPct, yearlyCashflow } from "../lp-account-model"
import { ListHeading, TAB_STATS_GRID_CLASS, TabStat, noteFigure } from "../list-primitives"
import type { UnpledgedPool } from "../unpledged-pools"
import { useBandMarkets } from "../use-band-markets"
import { EmptyList } from "./earn-tab"
import { AccountAction } from "./account-table"
import { GroupTitle, SpokeGroupSection } from "./group-primitives"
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
import { PhonePositionCard, useIsPhone } from "./phone-list"
import { PoolsTable } from "./pool-rows"
import { SpokeTabLoading } from "./tab-loading"
import { bandRangeOf, lpRangeKey, walletPoolFacts } from "./wallet-tab-model"

const RETURN_HREF = "/portfolio?tab=borrow"
const MASK = "••••"
const NO_POOLS: readonly UnpledgedPool[] = []

function borrowMoreHref(marketId: string) {
  return actionPagePath("borrow", "borrow", { market: marketId, return: RETURN_HREF })
}

/** The pool's own actions, for the Borrow chip's menu (#23): Pledge, Remove and Collect on this market (Repay leads when there is debt). */
function poolMenuHrefs(marketId: string) {
  return {
    pledge: actionPagePath("borrow", "supply", { market: marketId, return: RETURN_HREF }),
    remove: actionPagePath("borrow", "remove", { market: marketId, return: RETURN_HREF }),
    collect: actionPagePath("borrow", "claim", { market: marketId, return: RETURN_HREF }),
  }
}

function repayHref(debt: DebtRowContext) {
  return actionPagePath("borrow", "repay", {
    market: debt.pool.id,
    ...(debt.id ? { debt: debt.id } : {}),
    return: RETURN_HREF,
  })
}

/**
 * The Borrow table's value columns (lp-row-final): Asset, Collateral over the room left to borrow, and Debt. Each
 * holds a figure to the cent of $17,482,961.37 on one line; the Asset column keeps the rest, room for "WETH / WBTC /
 * USDC" beside its pair.
 */
function borrowColumns(t: (key: string) => string): LpTableColumn[] {
  return [
    { id: "collateral", label: t("Collateral"), px: 144 },
    { id: "debt", label: t("Debt"), px: 112 },
  ]
}

/** The Borrow tab's four figures, which its loading frame names too. */
export const BORROW_TAB_STATS = ["Total collateral", "Total debt", "Available to borrow", "Lowest health factor"] as const

/**
 * The Borrow tab's totals over its own accounts: what its four figures show. Loops are the Loop tab's, so their debt and
 * health stay there (22 Dec review: "Total debt $125,000" beside rows that owed nothing was the Loop debt).
 */
export function borrowTabTotals(groups: readonly BorrowSpokeGroup[]) {
  const healths = groups.map((group) => group.lowestHealthFactor).filter((value): value is number => value != null)
  return {
    collateralUsd: groups.reduce((sum, group) => sum + group.collateralUsd, 0),
    borrowedUsd: groups.reduce((sum, group) => sum + group.borrowedUsd, 0),
    availableUsd: groups.reduce((sum, group) => sum + group.availableUsd, 0),
    lowestHealthFactor: healths.length ? Math.min(...healths) : null,
  }
}

/**
 * What debts add in interest a year at their borrow APR (debt × APR), and the interest they hold now: the rate the
 * live Debt figures count up at, and the cap on their "today" line.
 */
export function debtInterest(debts: readonly DebtRowContext[]) {
  let perYearUsd = 0
  let accruedUsd = 0
  for (const debt of debts) {
    if (!(debt.borrowedUsd > 0) || !Number.isFinite(debt.borrowApr)) continue
    perYearUsd += debt.borrowedUsd * (Math.max(0, debt.borrowApr) / 100)
    if (debt.interestKnown !== false && Number.isFinite(debt.accruedInterestUsd)) accruedUsd += debt.accruedInterestUsd
  }
  return { perYearUsd, accruedUsd }
}

/** A debt figure that counts up live at its borrow APR, shrinking to fit its cell. */
function LiveDebtUsd({ debtUsd, perYearUsd }: { debtUsd: number; perYearUsd: number }) {
  return <LiveAccruingUsd baseUsd={debtUsd} ratePerYearUsd={perYearUsd} fractionDigits={2} fit />
}

/** The line under a Debt figure: the interest it has added since midnight, a cost ("+$0.0123 today"). */
function DebtToday({ perYearUsd, accruedUsd }: { perYearUsd: number; accruedUsd: number }) {
  const { t } = useTranslation()
  return (
    <span className="whitespace-nowrap">
      <LiveOwedTodayUsd ratePerYearUsd={perYearUsd} totalUsd={accruedUsd} /> {t("today")}
    </span>
  )
}

/** The Borrow tab's four figures over every group. */
function BorrowTabStats({ groups, className }: { groups: readonly BorrowSpokeGroup[]; className?: string }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const totals = borrowTabTotals(groups)
  // Counts up at the accounts' own rate, so it stays the sum of the rows below.
  const perYearUsd = debtInterest(groups.flatMap((group) => group.accounts.flatMap((block) => block.debts))).perYearUsd
  return (
    <div className={cn(TAB_STATS_GRID_CLASS, className)}>
      <TabStat label={t("Total collateral")} value={m(summary(totals.collateralUsd))} />
      <TabStat
        label={t("Total debt")}
        value={
          showDollarAmounts && perYearUsd > 0 ? (
            <LiveAccruingUsd baseUsd={totals.borrowedUsd} ratePerYearUsd={perYearUsd} fractionDigits={2} fit />
          ) : (
            m(summary(totals.borrowedUsd))
          )
        }
      />
      <TabStat label={t("Available to borrow")} value={m(summary(totals.availableUsd))} />
      <TabStat
        label={t("Lowest health factor")}
        value={totals.lowestHealthFactor == null ? t("No debt") : formatHealthFactor(totals.lowestHealthFactor)}
      />
    </div>
  )
}

/** Borrow: four figures, as the Earn tab opens, then one group per Spoke, its accounts in the /borrow list table (P23). */
export function BorrowTab({
  groups,
  loaded,
  unpledged = NO_POOLS,
}: {
  groups: BorrowSpokeGroup[]
  loaded: boolean
  /** The wallet's LPs it could pledge, with what each would let it borrow (S7-91). */
  unpledged?: readonly UnpledgedPool[]
}) {
  const { t } = useTranslation()
  const undeployed = useNetworkModeUndeployed()
  if (!loaded && !undeployed)
    return (
      <SpokeTabLoading onRetry={requestBorrowPositionsRefresh} columns={borrowColumns(t)} stats={BORROW_TAB_STATS} />
    )
  const accountCount = groups.reduce((sum, group) => sum + group.accounts.length, 0)
  return (
    <div className="space-y-8">
      {/* A phone shows the totals only over two accounts or more: with one they repeat its card. */}
      <BorrowTabStats groups={groups} className={accountCount < 2 ? "max-md:hidden" : undefined} />
      {/* 32px between groups: a one-row group left ~50px of dead space under it at 64px (review, 22 Dec). */}
      <div className="space-y-8">
        {groups.length === 0 && unpledged.length === 0 ? (
          <EmptyList text={t("No borrow accounts yet. Pledge an LP position to borrow.")} />
        ) : null}
        {groups.map((group) => (
          <BorrowSpokeGroup key={group.spokeId} group={group} />
        ))}
        {unpledged.length > 0 ? <AvailableToPledge pools={unpledged} /> : null}
      </div>
    </div>
  )
}

/** The wallet's LPs it can pledge here, as Earn lists its deposits and Loop its markets (S7-91). */
function AvailableToPledge({ pools }: { pools: readonly UnpledgedPool[] }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const markets = useBorrowSessionContextOptional()?.state.markets
  const bands = useBandMarkets(true)
  const total = pools.reduce((sum, pool) => sum + pool.borrowUsd, 0)
  return (
    <section data-testid="portfolio2-available-to-pledge">
      <ListHeading
        title={t("Available to pledge")}
        note={t("Borrow up to {amount}").replace("{amount}", showDollarAmounts ? noteFigure(summary(total)) : MASK)}
      />
      <PoolsTable
        entries={pools.map(({ row, borrowUsd }) => ({ row, borrowUsd, facts: walletPoolFacts(row, { markets, bands }) }))}
        returnHref={RETURN_HREF}
        showBorrow
      />
    </section>
  )
}

function BorrowSpokeGroup({ group }: { group: BorrowSpokeGroup }) {
  const { t } = useTranslation()
  // Always open, no status pill or fold chevron (Josue, 21 Dec): only each row's chevron opens its card.
  const phone = useIsPhone()
  // Each row's range, so a pool reads as the Wallet tab's Pools name it ("v3 · Full range").
  const bands = useBandMarkets(group.accounts.length > 0)
  if (phone)
    return (
      <SpokeGroupSection header={<GroupTitle venue={group.venue} dex={group.dex} />}>
        <ul className="divide-y divide-border">
          {group.accounts.map((block) => (
            <BorrowAccountRow key={block.accountId} block={block} bands={bands} phone />
          ))}
        </ul>
      </SpokeGroupSection>
    )
  return (
    <SpokeGroupSection header={<GroupTitle venue={group.venue} dex={group.dex} />}>
      <LpTable columns={borrowColumns(t)} actionPx={LP_ACTION_PX.chipAndChevron}>
        {group.accounts.map((block) => (
          <BorrowAccountRow key={block.accountId} block={block} bands={bands} />
        ))}
      </LpTable>
    </SpokeGroupSection>
  )
}

/**
 * One Borrow account (lp-row-final): its pair over its pool's kind, its collateral over the room left to borrow, its
 * debt, then one Borrow button and the chevron that opens its card: health, collateral factor, how much of its limit
 * the debt uses, its fee and borrow APRs, the bar, and a sentence on its year of fees and interest.
 */
function BorrowAccountRow({
  block,
  bands,
  phone = false,
}: {
  block: BorrowAccountBlock
  bands: readonly CollateralMarketDoc[]
  phone?: boolean
}) {
  const { t } = useTranslation()
  const market = useBorrowSessionContextOptional()?.state.markets[block.accountId]
  const display = market?.display
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, summary } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const supply = block.supply
  const pool = supply?.pool ?? block.debts[0]?.pool
  if (!pool) return null
  const debt = block.debts[0]
  // One name per pool on every tab: the market's own name, fee tier and range, as the Wallet tab's Pools read them.
  const label = lpPoolLabel({
    name: display?.name?.trim() || pool.name,
    venue: display?.venue?.trim() || pool.venue,
    feeTier: display?.feeTier?.trim() || pool.feeTier,
    range: lpRangeKey(bandRangeOf(block.accountId, bands)),
  })
  const liquidationValueUsd = supply?.liquidationThresholdUsd ?? debt?.liquidationThresholdUsd ?? 0
  // The market's own collateral factor and the account's liquidation threshold (its liquidation value over its
  // collateral), the figures the Borrowing Power card read.
  const collateralFactorPct = Number.isFinite(pool.maxLtv) && pool.maxLtv > 0 ? pool.maxLtv : null
  const liquidationThresholdPct = accountLiquidationThresholdPct(liquidationValueUsd, block.collateralUsd) ?? null
  const figures = lpAccountFigures({
    collateralUsd: block.collateralUsd,
    debtUsd: block.borrowedUsd,
    collateralFactorPct,
    liquidationThresholdPct,
  })
  const hasDebt = block.borrowedUsd > 0
  const interest = debtInterest(block.debts)
  // The debt counts up live at its borrow APR, and under it what today has added (Josue, 22 Dec: as Earn's Earned).
  const liveDebt = hasDebt && showDollarAmounts && interest.perYearUsd > 0
  const debtValue = liveDebt ? <LiveDebtUsd debtUsd={block.borrowedUsd} perYearUsd={interest.perYearUsd} /> : null
  const debtCaption = liveDebt ? <DebtToday perYearUsd={interest.perYearUsd} accruedUsd={interest.accruedUsd} /> : undefined
  const borrowAprPct = hasDebt
    ? weightedBorrowAprPct(block.debts.map((row) => ({ usd: row.borrowedUsd, aprPct: row.borrowApr })))
    : (block.quoteBorrowAprPct ?? null)
  // Every debt and quote of the account is in its market, so one collateral risk splits its rate.
  const borrowRate = borrowAprPct == null ? null : marketBorrowApyFigures(borrowAprPct, market?.listPremiumBps)
  const borrowPremium = borrowRate ? riskPremiumLabel(borrowRate.premiumApyPct) : null
  const feeAprPct = supply?.pairApr ?? pool.pairApr
  const cashflow = yearlyCashflow({
    collateralUsd: block.collateralUsd,
    debtUsd: block.borrowedUsd,
    feeAprPct,
    // A year of interest at the APY the row quotes, as Loop reads it.
    borrowAprPct: borrowRate?.apyPct ?? null,
    baseUsd: block.collateralUsd,
  })
  const visuals = pool.visuals.map(homeVisualToBorrowVisual)
  const unpriced = supply?.priceUnavailable === true
  const menuHrefs = poolMenuHrefs(block.accountId)
  // The row's one button, Borrow, and its "⋯" menu of the account's other actions: in the row from md, in the
  // card on a phone (the same pair at every width).
  const icon = (
    // DS1's 32px overlapped pair.
    <AssetPairIcons
      first={<TokenBubble visual={visuals[0]!} size="lg" ring={false} className={cn("bg-transparent", ASSET_ICON_CLASS)} />}
      second={<TokenBubble visual={visuals[1]!} size="lg" ring={false} className={cn("bg-transparent", ASSET_ICON_CLASS)} />}
    />
  )
  if (phone) {
    // S7-120: health on top, each figure once and one bar. No buttons (C23): the card opens its pool's page, and the
    // page's pinned bar holds Borrow and Manage.
    return (
      <PhonePositionCard
        icon={icon}
        title={label.pair}
        venue={pool.venue}
        detail={formatLpPoolDetail(label.detail, t)}
        healthFactor={hasDebt ? block.healthFactor : null}
        figures={[
          { label: t("Collateral"), value: unpriced ? t("Price unavailable") : m(exact(block.collateralUsd)) },
          { label: t("Debt"), value: debtValue ?? m(exact(block.borrowedUsd)), caption: debtCaption },
          { label: t("Available"), value: unpriced ? "—" : m(exact(block.availableUsd)) },
        ]}
        usage={figures}
        liquidationThresholdPct={liquidationThresholdPct}
        href={`/borrow/collateral/${pool.id}`}
      />
    )
  }
  const rowBorrow = (
    <AccountAction
      href={borrowMoreHref(block.accountId)}
      icon="borrow"
      label={t("Borrow")}
      primary
      menuLabel={t("Manage {name}").replace("{name}", label.pair)}
      menu={[
        ...(debt ? [{ label: t("Repay"), icon: "repay", href: repayHref(debt) }] : []),
        { label: t("Pledge"), icon: "pledge", href: menuHrefs.pledge },
        { label: t("Remove"), icon: "remove", href: menuHrefs.remove },
        { label: t("Collect"), icon: "collect", href: menuHrefs.collect },
      ]}
    />
  )

  const summaryText = hasDebt
    ? fillSentence(t("Each year you earn {earn} in fees and pay {pay} in interest: net {net} on your collateral."), {
        earn: <b className={EARN_CLASS}>{m(summary(cashflow.earnUsd))}</b>,
        pay: <b className={PAY_CLASS}>{m(summary(cashflow.payUsd))}</b>,
        net: <b className={cn("font-medium", netClass(cashflow.netPct))}>{signedPct(cashflow.netPct)}</b>,
      })
    : fillSentence(t("Each year you earn {earn} in fees, with no interest to pay."), {
        earn: <b className={EARN_CLASS}>{m(summary(cashflow.earnUsd))}</b>,
      })

  return (
    <LpTableRow
      asset={
        <LpAssetCell
          icon={icon}
          pair={label.pair}
          venue={pool.venue}
          detail={formatLpPoolDetail(label.detail, t)}
        />
      }
      toggleLabel={t("Show details for {name}").replace("{name}", label.pair)}
      cells={[
        <LpFigure
          key="collateral"
          label={t("Collateral")}
          value={unpriced ? t("Price unavailable") : m(exact(block.collateralUsd))}
          // The tab's and the hero's own "Available to borrow" for this account, the borrow form's Max (S7-120: the
          // row read $1,584 beside $1,260).
          caption={unpriced ? undefined : `${m(summary(block.availableUsd))} ${t("available")}`}
        />,
        <LpFigure
          key="debt"
          label={t("Debt")}
          // "$0.00" without debt, as the phone's card reads (never a dash on one width and a figure on the other).
          value={debtValue ?? m(exact(block.borrowedUsd))}
          caption={debtCaption}
        />,
      ]}
      action={rowBorrow}
      card={
        <LpAccountCard
          cells={
            <>
              <LpHealthCell healthFactor={hasDebt ? block.healthFactor : null} />
              <LpCardCell label={t("Max LTV")}>{shortPct(collateralFactorPct)}</LpCardCell>
              <LpCardCell label={t("Used")}>
                <span>{m(summary(block.borrowedUsd))}</span>
                {figures.usedPct != null ? (
                  <UsageTag pct={shortPct(figures.usedPct)} level={usageLevel(figures.usedPct)} />
                ) : null}
              </LpCardCell>
              <LpCardCell label={t("Fee APY")}>
                <span>{signedPct(feeAprPct)}</span>
              </LpCardCell>
              {/* The rate as the APY every other page quotes; the cash flow above stays on the APR it accrues at. As the
                  Loop tab's card and the Borrow review: the base APY, then the green "+X%" the market's risk premium
                  adds (QA 23 Dec: "−6.33%" was the two together, beside the review's 5.02% +1.30%). */}
              <LpCardCell label={t("Borrow APY")}>
                {borrowRate == null ? (
                  "—"
                ) : (
                  <>
                    {hasDebt ? (
                      <span>{`\u2212${formatApy(borrowRate.baseApyPct)}`}</span>
                    ) : (
                      // No debt: the rate a borrow would pay, greyed and unsigned.
                      <span className="text-muted-foreground">{formatApy(borrowRate.baseApyPct)}</span>
                    )}
                    {borrowPremium ? (
                      <span className="text-[13px] text-success" data-testid="risk-premium-label">
                        {borrowPremium}
                      </span>
                    ) : null}
                  </>
                )}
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
          summary={summaryText}
        />
      }
    />
  )
}

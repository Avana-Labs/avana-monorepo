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
import { marketBorrowApyFigures, maxLtvPctFromCollateralFactor, riskPremiumLabel, shownMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { formatApy } from "@/app/lib/format"
import { formatLpPoolDetail, lpPoolLabel } from "@/app/lib/lend-system/market-labels"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import type { BorrowAccountBlock, BorrowSpokeGroup } from "../borrow-groups"
import { lpAccountFigures, usageLevel, weightedBorrowAprPct, yearlyCashflow } from "../lp-account-model"
import { TAB_STATS_GRID_CLASS, TabStat } from "../list-primitives"
import { useBandMarkets } from "../use-band-markets"
import { EmptyList } from "./earn-tab"
import { AccountAction } from "./account-table"
import { withFigureCents } from "./figure-cents"
import { VenueIcon } from "./group-primitives"
import { HoldingsHeading, ViewAllButton, useFirstRows } from "./holdings-table"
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
import { SpokeTabLoading } from "./tab-loading"
import { bandRangeOf, lpRangeKey } from "./wallet-tab-model"
import { marketHref } from "@/app/lib/market-address/book"

const RETURN_HREF = "/portfolio?tab=borrow"
const MASK = "••••"

function borrowMoreHref(marketId: string) {
  return actionPagePath("borrow", "borrow", { market: marketId, return: RETURN_HREF })
}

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

/** One fact per column, each a figure to the cent ("$1,234,567.89"; a longer one goes compact, "$17.48M", whole on hover); the Asset column keeps the rest, room for the pool's kind beside its pair from 1024 ("Slipstream · 0.05%"). */
function borrowColumns(t: (key: string) => string): LpTableColumn[] {
  return [
    { id: "collateral", label: t("Collateral"), px: 140 },
    { id: "available", label: t("Available"), px: 128 },
    { id: "debt", label: t("Debt"), px: 140 },
  ]
}

export const BORROW_TAB_STATS = ["Total collateral", "Total debt", "Available to borrow", "Lowest health factor"] as const

export function borrowTabTotals(groups: readonly BorrowSpokeGroup[]) {
  const healths = groups.map((group) => group.lowestHealthFactor).filter((value): value is number => value != null)
  return {
    collateralUsd: groups.reduce((sum, group) => sum + group.collateralUsd, 0),
    borrowedUsd: groups.reduce((sum, group) => sum + group.borrowedUsd, 0),
    availableUsd: groups.reduce((sum, group) => sum + group.availableUsd, 0),
    lowestHealthFactor: healths.length ? Math.min(...healths) : null,
  }
}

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

function LiveDebtUsd({ debtUsd, perYearUsd }: { debtUsd: number; perYearUsd: number }) {
  return <LiveAccruingUsd baseUsd={debtUsd} ratePerYearUsd={perYearUsd} fractionDigits={2} fit render={withFigureCents} />
}

function DebtToday({ perYearUsd, accruedUsd }: { perYearUsd: number; accruedUsd: number }) {
  return <LiveOwedTodayUsd ratePerYearUsd={perYearUsd} totalUsd={accruedUsd} />
}

function BorrowTabStats({ groups, className }: { groups: readonly BorrowSpokeGroup[]; className?: string }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const totals = borrowTabTotals(groups)
  const perYearUsd = debtInterest(groups.flatMap((group) => group.accounts.flatMap((block) => block.debts))).perYearUsd
  return (
    <div className={cn(TAB_STATS_GRID_CLASS, className)}>
      <TabStat label={t("Total collateral")} value={m(summary(totals.collateralUsd))} />
      <TabStat
        label={t("Total debt")}
        value={
          // No debt reads "—", never "$0.00" (the cells under it and Lowest health factor's "No debt" say the same).
          !(totals.borrowedUsd >= 0.005) ? (
            "—"
          ) : showDollarAmounts && perYearUsd > 0 ? (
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

export function BorrowTab({
  groups,
  loaded,
  loopDebtUsd = 0,
  onOpenLoops,
}: {
  groups: BorrowSpokeGroup[]
  loaded: boolean
  /** The debt the Portfolio's Borrowed counts in loops, outside these accounts. */
  loopDebtUsd?: number
  onOpenLoops?: () => void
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
      <div className="space-y-3">
        {/* A phone shows the totals only over two accounts or more: with one they repeat its card. */}
        <BorrowTabStats groups={groups} className={accountCount < 2 ? "max-md:hidden" : undefined} />
        {/* The header's Borrowed counts loop debt too: say where it is, so "No debt" here never reads as none. */}
        {loopDebtUsd >= 0.005 ? (
          <p className="text-[13px] leading-5 text-muted-foreground" data-testid="portfolio2-borrow-loop-debt">
            {t("Debt inside a Leverage position is repaid from Leverage.")}
            {onOpenLoops ? (
              <>
                {" "}
                <button type="button" onClick={onOpenLoops} className="text-foreground underline-offset-2 hover:underline">
                  {t("Go to Leverage")}
                </button>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      {/* 32px between groups: a one-row group left ~50px of dead space under it at 64px. */}
      <div className="space-y-8">
        {groups.length === 0 ? (
          <EmptyList text={t("No borrow accounts yet. Pledge an LP position to borrow.")} />
        ) : null}
        {groups.map((group) => (
          <BorrowSpokeGroup key={group.spokeId} group={group} />
        ))}
      </div>
    </div>
  )
}

function BorrowSpokeGroup({ group }: { group: BorrowSpokeGroup }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const phone = useIsPhone()
  const bands = useBandMarkets(group.accounts.length > 0)
  const { shown, more, showAll } = useFirstRows(group.accounts)
  // The Spoke's name and its collateral, over how many accounts it holds.
  const header = (
    <HoldingsHeading
      title={
        <span className="inline-flex items-center gap-2 align-bottom">
          <VenueIcon venue={group.dex || group.venue} />
          {group.venue}
        </span>
      }
      total={showDollarAmounts ? summary(group.collateralUsd) : MASK}
      count={
        group.accounts.length === 1
          ? t("1 account")
          : t("{count} accounts").replace("{count}", String(group.accounts.length))
      }
    />
  )
  if (phone)
    return (
      <section>
        {header}
        <ul className="divide-y divide-border">
          {group.accounts.map((block) => (
            <BorrowAccountRow key={block.accountId} block={block} bands={bands} phone />
          ))}
        </ul>
      </section>
    )
  return (
    <section>
      {header}
      <LpTable columns={borrowColumns(t)} actionPx={LP_ACTION_PX.manage}>
        {shown.map((block) => (
          <BorrowAccountRow key={block.accountId} block={block} bands={bands} />
        ))}
      </LpTable>
      {more ? <ViewAllButton label={t("View all accounts")} onClick={showAll} /> : null}
    </section>
  )
}

/** One Borrow account (lp-row-final): its pair over its pool's kind, its collateral over the room left to borrow, its debt, then one Borrow button and the chevron that opens its card: health, collateral factor, how much of its limit the debt uses, its fee and borrow APRs, the bar, and a sentence on its year of fees and interest. */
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
  const label = lpPoolLabel({
    name: display?.name?.trim() || pool.name,
    venue: display?.venue?.trim() || pool.venue,
    feeTier: display?.feeTier?.trim() || pool.feeTier,
    range: lpRangeKey(bandRangeOf(block.accountId, bands)),
  })
  const liquidationValueUsd = supply?.liquidationThresholdUsd ?? debt?.liquidationThresholdUsd ?? 0
  // The market's own collateral factor and the account's liquidation threshold (its liquidation value over its collateral), the figures the Borrowing Power card read.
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
  const liveDebt = hasDebt && showDollarAmounts && interest.perYearUsd > 0
  const debtValue = liveDebt ? <LiveDebtUsd debtUsd={block.borrowedUsd} perYearUsd={interest.perYearUsd} /> : null
  const debtCaption = liveDebt ? <DebtToday perYearUsd={interest.perYearUsd} accruedUsd={interest.accruedUsd} /> : undefined
  const borrowAprPct = hasDebt
    ? weightedBorrowAprPct(block.debts.map((row) => ({ usd: row.borrowedUsd, aprPct: row.borrowApr })))
    : (block.quoteBorrowAprPct ?? null)
  const borrowRate = borrowAprPct == null ? null : marketBorrowApyFigures(borrowAprPct, market?.listPremiumBps)
  const borrowPremium = borrowRate ? riskPremiumLabel(borrowRate.premiumApyPct) : null
  const feeAprPct = supply?.pairApr ?? pool.pairApr
  const cashflow = yearlyCashflow({
    collateralUsd: block.collateralUsd,
    debtUsd: block.borrowedUsd,
    feeAprPct,
    borrowAprPct: borrowRate?.apyPct ?? null,
    baseUsd: block.collateralUsd,
  })
  const visuals = pool.visuals.map(homeVisualToBorrowVisual)
  const unpriced = supply?.priceUnavailable === true
  const menuHrefs = poolMenuHrefs(block.accountId)
  const icon = (
    <AssetPairIcons
      first={<TokenBubble visual={visuals[0]!} size="lg" ring={false} className={cn("bg-transparent", ASSET_ICON_CLASS)} />}
      second={<TokenBubble visual={visuals[1]!} size="lg" ring={false} className={cn("bg-transparent", ASSET_ICON_CLASS)} />}
    />
  )
  if (phone) {
    return (
      <PhonePositionCard
        icon={icon}
        title={label.pair}
        venue={pool.venue}
        detail={formatLpPoolDetail(label.detail, t)}
        healthFactor={hasDebt ? block.healthFactor : null}
        figures={[
          { label: t("Collateral"), value: unpriced ? t("Price unavailable") : m(exact(block.collateralUsd)), cents: !unpriced },
          { label: t("Debt"), value: debtValue ?? (hasDebt ? m(exact(block.borrowedUsd)) : "—"), caption: debtCaption, cents: true },
          { label: t("Available"), value: unpriced ? "—" : m(exact(block.availableUsd)), cents: true },
        ]}
        usage={figures}
        liquidationThresholdPct={liquidationThresholdPct}
        href={marketHref("pool", pool.id)}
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
          cents={!unpriced}
        />,
        // The tab's and the hero's own "Available to borrow" for this account, the borrow form's Max.
        <LpFigure key="available" label={t("Available")} value={unpriced ? "—" : m(exact(block.availableUsd))} cents />,
        <LpFigure
          key="debt"
          label={t("Debt")}
          // "—" without debt, as the phone's card reads (never a dash on one width and a figure on the other).
          value={debtValue ?? (hasDebt ? m(exact(block.borrowedUsd)) : "—")}
          valueFits={debtValue != null}
          cents
          caption={debtCaption}
        />,
      ]}
      action={rowBorrow}
      card={
        <LpAccountCard
          cells={
            <>
              <LpHealthCell healthFactor={hasDebt ? block.healthFactor : null} />
              <LpCardCell label={t("Max LTV")}>{shortPct(collateralFactorPct == null ? null : shownMaxLtvPct(maxLtvPctFromCollateralFactor(collateralFactorPct, liquidationThresholdPct ?? undefined)))}</LpCardCell>
              <LpCardCell label={t("Used")}>
                <span>{hasDebt ? m(summary(block.borrowedUsd)) : "—"}</span>
                {figures.usedPct != null ? (
                  <UsageTag pct={shortPct(figures.usedPct)} level={usageLevel(figures.usedPct)} />
                ) : null}
              </LpCardCell>
              <LpCardCell label={t("Fee APY")}>
                <span>{signedPct(feeAprPct)}</span>
              </LpCardCell>
              {/* The rate as the APY every other page quotes; the cash flow above stays on the APR it accrues at. As the
                  Loop tab's card and the Borrow review: the base APY, then the green "+X%" the market's risk premium
                  adds ("−6.33%" was the two together, beside the review's 5.02% +1.30%). */}
              <LpCardCell label={t("Borrow APY")}>
                {borrowRate == null ? (
                  "—"
                ) : (
                  <>
                    {hasDebt ? (
                      <span>{`\u2212${formatApy(borrowRate.baseApyPct)}`}</span>
                    ) : (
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

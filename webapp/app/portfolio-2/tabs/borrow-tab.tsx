"use client"

import { TokenBubble } from "@/app/borrow/components/atoms"
import { AssetPairIcons } from "@/app/components/asset-cell"
import { ASSET_ICON_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { accountLiquidationThresholdPct } from "@/app/lib/borrow-system/dashboard-selectors"
import { requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor, homeVisualToBorrowVisual } from "@/app/lib/data/borrow-domain"
import type { DebtRowContext } from "@/app/lib/data/borrow-position-types"
import { formatApy } from "@/app/lib/format"
import { formatLpPoolDetail, lpPoolLabel } from "@/app/lib/lend-system/market-labels"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import type { BorrowAccountBlock, BorrowSpokeGroup } from "../borrow-groups"
import { lpAccountFigures, usageLevel, weightedBorrowAprPct, yearlyCashflow } from "../lp-account-model"
import { TAB_STATS_GRID_CLASS, TabStat } from "../list-primitives"
import { EmptyList } from "./earn-tab"
import { AccountAction } from "./account-table"
import { GroupFooter, GroupTitle, HealthChip, SpokeGroupSection, StatusPill } from "./group-primitives"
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
import { SpokeTabLoading } from "./tab-loading"

const RETURN_HREF = "/portfolio?tab=borrow"
const MASK = "••••"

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
    { id: "collateral", label: t("Collateral"), px: 150 },
    { id: "debt", label: t("Debt"), px: 150 },
  ]
}

/** The Borrow tab's four figures, which its loading frame names too. */
export const BORROW_TAB_STATS = ["Total collateral", "Total debt", "Available to borrow", "Lowest health factor"] as const

/** The Borrow tab's totals over every group: what its four figures show. */
export function borrowTabTotals(groups: readonly BorrowSpokeGroup[]) {
  const healths = groups.map((group) => group.lowestHealthFactor).filter((value): value is number => value != null)
  return {
    collateralUsd: groups.reduce((sum, group) => sum + group.collateralUsd, 0),
    borrowedUsd: groups.reduce((sum, group) => sum + group.borrowedUsd, 0),
    availableUsd: groups.reduce((sum, group) => sum + group.availableUsd, 0),
    lowestHealthFactor: healths.length ? Math.min(...healths) : null,
  }
}

/** The Borrow tab's four figures over every group. */
function BorrowTabStats({ groups }: { groups: readonly BorrowSpokeGroup[] }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const totals = borrowTabTotals(groups)
  return (
    <div className={TAB_STATS_GRID_CLASS}>
      <TabStat label={t("Total collateral")} value={m(summary(totals.collateralUsd))} />
      <TabStat label={t("Total debt")} value={m(summary(totals.borrowedUsd))} />
      <TabStat label={t("Available to borrow")} value={m(summary(totals.availableUsd))} />
      <TabStat
        label={t("Lowest health factor")}
        value={totals.lowestHealthFactor == null ? t("No debt") : formatHealthFactor(totals.lowestHealthFactor)}
      />
    </div>
  )
}

/** Borrow: four figures, as the Earn tab opens, then one group per Spoke, its accounts in the /borrow list table (P23). */
export function BorrowTab({ groups, loaded }: { groups: BorrowSpokeGroup[]; loaded: boolean }) {
  const { t } = useTranslation()
  const undeployed = useNetworkModeUndeployed()
  if (!loaded && !undeployed)
    return (
      <SpokeTabLoading onRetry={requestBorrowPositionsRefresh} columns={borrowColumns(t)} stats={BORROW_TAB_STATS} />
    )
  return (
    <div className="space-y-8">
      <BorrowTabStats groups={groups} />
      {groups.length === 0 ? (
        <EmptyList text={t("No borrow accounts yet. Pledge an LP position to borrow.")} />
      ) : (
        // 24px between groups, so each Spoke reads as its own section rather than one long list.
        <div className="space-y-6">
          {groups.map((group) => (
            <BorrowSpokeGroup key={group.spokeId} group={group} />
          ))}
        </div>
      )}
    </div>
  )
}

function BorrowSpokeGroup({ group }: { group: BorrowSpokeGroup }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, compact } = useCurrency()
  // Collapsed, the group's actions go to the account with the most room (Borrow) and the weakest one (Repay), as the
  // rows' own buttons, so the group offers the same actions open and folded.
  const roomiest = [...group.accounts].sort((a, b) => b.availableUsd - a.availableUsd)[0]
  const weakest = [...group.accounts]
    .filter((block) => block.debts.length > 0)
    .sort((a, b) => (a.healthFactor ?? Infinity) - (b.healthFactor ?? Infinity))[0]
  return (
    <SpokeGroupSection
      // Every group starts open on its accounts; its chevron folds it to the summary line.
      defaultOpen
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <GroupTitle venue={group.venue} dex={group.dex} />
          {/* The group's debt, compact ("Debt $9.87M"); each account's health is in its card. */}
          {group.borrowedUsd > 0 ? (
            <StatusPill className="bg-brand text-white" dotClassName="bg-white/80" testId="portfolio2-group-debt">
              {t("Debt {amount}").replace("{amount}", showDollarAmounts ? compact(group.borrowedUsd) : MASK)}
            </StatusPill>
          ) : (
            <HealthChip value={null} />
          )}
        </div>
      }
      collapsedSummary={
        <GroupFooter
          note={
            <>
              {t("Available to borrow")}{" "}
              <span className="ml-3 font-data text-foreground">
                {showDollarAmounts ? exact(group.availableUsd) : MASK}
              </span>
            </>
          }
          actions={
            <>
              {roomiest ? (
                <AccountAction href={borrowMoreHref(roomiest.accountId)} icon="borrow" label={t("Borrow")} primary />
              ) : null}
              {weakest?.debts[0] ? <AccountAction href={repayHref(weakest.debts[0])} icon="repay" label={t("Repay")} /> : null}
            </>
          }
        />
      }
    >
      <LpTable columns={borrowColumns(t)} actionPx={LP_ACTION_PX.chipAndChevron}>
        {group.accounts.map((block) => (
          <BorrowAccountRow key={block.accountId} block={block} />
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
function BorrowAccountRow({ block }: { block: BorrowAccountBlock }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, summary } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const supply = block.supply
  const pool = supply?.pool ?? block.debts[0]?.pool
  if (!pool) return null
  const debt = block.debts[0]
  const label = lpPoolLabel({ name: pool.name, venue: pool.venue, feeTier: pool.feeTier })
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
  const borrowAprPct = hasDebt
    ? weightedBorrowAprPct(block.debts.map((row) => ({ usd: row.borrowedUsd, aprPct: row.borrowApr })))
    : (block.quoteBorrowAprPct ?? null)
  const feeAprPct = supply?.pairApr ?? pool.pairApr
  const cashflow = yearlyCashflow({
    collateralUsd: block.collateralUsd,
    debtUsd: block.borrowedUsd,
    feeAprPct,
    borrowAprPct,
    baseUsd: block.collateralUsd,
  })
  const visuals = pool.visuals.map(homeVisualToBorrowVisual)
  const unpriced = supply?.priceUnavailable === true
  const borrow = <AccountAction href={borrowMoreHref(block.accountId)} label={t("Borrow")} primary />
  const menuHrefs = poolMenuHrefs(block.accountId)
  // From md the row's one button: Borrow, and its icon opens the account's other actions (no buttons in the card).
  const rowBorrow = (
    <AccountAction
      href={borrowMoreHref(block.accountId)}
      icon="borrow"
      label={t("Borrow")}
      primary
      menuLabel={t("Manage {name}").replace("{name}", label.pair)}
      menu={[
        ...(debt ? [{ label: t("Repay"), href: repayHref(debt) }] : []),
        { label: t("Pledge"), href: menuHrefs.pledge },
        { label: t("Remove"), href: menuHrefs.remove },
        { label: t("Collect"), href: menuHrefs.collect },
      ]}
    />
  )

  const summaryText = hasDebt
    ? fillSentence(t("Each year you earn {earn} in fees and pay {pay} in interest: net {net} on your collateral."), {
        earn: <b className={EARN_CLASS}>{m(summary(cashflow.earnUsd))}</b>,
        pay: <b className={PAY_CLASS}>{m(summary(cashflow.payUsd))}</b>,
        net: <b className={netClass(cashflow.netPct)}>{signedPct(cashflow.netPct)}</b>,
      })
    : fillSentence(t("Each year you earn {earn} in fees, with no interest to pay."), {
        earn: <b className={EARN_CLASS}>{m(summary(cashflow.earnUsd))}</b>,
      })

  return (
    <LpTableRow
      asset={
        <LpAssetCell
          icon={
            // DS1's 32px overlapped pair.
            <AssetPairIcons
              first={<TokenBubble visual={visuals[0]!} size="lg" ring={false} className={cn("bg-transparent", ASSET_ICON_CLASS)} />}
              second={<TokenBubble visual={visuals[1]!} size="lg" ring={false} className={cn("bg-transparent", ASSET_ICON_CLASS)} />}
            />
          }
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
          // Collateral × collateral factor − debt, never below 0: the room the Used tag and the bar leave.
          caption={
            unpriced || figures.availableUsd == null
              ? undefined
              : `${m(summary(figures.availableUsd))} ${t("available")}`
          }
        />,
        <LpFigure key="debt" label={t("Debt")} value={hasDebt ? m(exact(block.borrowedUsd)) : "—"} />,
      ]}
      action={rowBorrow}
      card={
        <LpAccountCard
          cells={
            <>
              <LpHealthCell healthFactor={hasDebt ? block.healthFactor : null} />
              <LpCardCell label={t("Collateral factor")}>{shortPct(collateralFactorPct)}</LpCardCell>
              <LpCardCell label={t("Used")}>
                <span>{m(summary(block.borrowedUsd))}</span>
                {figures.usedPct != null ? (
                  <UsageTag pct={shortPct(figures.usedPct)} level={usageLevel(figures.usedPct)} />
                ) : null}
              </LpCardCell>
              <LpCardCell label={t("Fee APR")}>
                <span className="text-success">{signedPct(feeAprPct)}</span>
              </LpCardCell>
              <LpCardCell label={t("Borrow APR")}>
                {borrowAprPct == null ? (
                  "—"
                ) : hasDebt ? (
                  <span className="text-orange-600 dark:text-orange-400">{`\u2212${formatApy(borrowAprPct)}`}</span>
                ) : (
                  // No debt: the rate a borrow would pay, greyed and unsigned.
                  <span className="text-muted-foreground">{formatApy(borrowAprPct)}</span>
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
          actions={
            <>
              {/* Only on a phone (the row has no button there): Borrow leads, the other actions follow. */}
              {borrow}
              {debt ? <AccountAction href={repayHref(debt)} label={t("Repay")} /> : null}
              <AccountAction href={menuHrefs.pledge} label={t("Pledge")} />
              <AccountAction href={menuHrefs.remove} label={t("Remove")} />
              <AccountAction href={menuHrefs.collect} label={t("Collect")} />
            </>
          }
        />
      }
    />
  )
}

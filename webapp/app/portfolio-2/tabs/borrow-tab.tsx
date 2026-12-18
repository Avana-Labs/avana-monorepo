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
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import type { BorrowAccountBlock, BorrowSpokeGroup } from "../borrow-groups"
import { REPAY_NUDGE_BELOW_HF, repayToReachHealthFactor } from "../for-you-model"
import { TAB_STATS_GRID_CLASS, TabStat } from "../list-primitives"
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
import { GroupFooter, GroupTitle, HealthChip, SpokeGroupSection } from "./group-primitives"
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
 * The Borrow table's value columns, which its loading frame draws too (M1). A phone keeps the debt, with the health
 * factor under it; from sm the collateral (over the room left to borrow) and the health factor join it; from xl the
 * row ends on its Borrow button. Every column fits the page's main column whole.
 */
function borrowColumns(t: (key: string) => string): AccountTableColumn[] {
  return [
    { id: "collateral", label: t("Collateral"), kind: "metric", showFrom: "sm" },
    { id: "debt", label: t("Debt"), kind: "metric", showFrom: "phone" },
    { id: "health", label: t("Health factor"), kind: "compact", showFrom: "sm" },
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
  const { exact } = useCurrency()
  const several = group.accounts.length > 1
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
          <HealthChip value={group.lowestHealthFactor} lowest={several} />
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
      <AccountTable columns={borrowColumns(t)}>
        {group.accounts.map((block, index) => (
          <BorrowAccountRow key={block.accountId} block={block} index={index} />
        ))}
      </AccountTable>
    </SpokeGroupSection>
  )
}

/** One Borrow account: its pool, collateral, debt, health and room to borrow, then Borrow and Repay. */
function BorrowAccountRow({ block, index }: { block: BorrowAccountBlock; index: number }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact, summary } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const supply = block.supply
  const pool = supply?.pool ?? block.debts[0]?.pool
  if (!pool) return null
  const debt = block.debts[0]
  const liquidationValueUsd = supply?.liquidationThresholdUsd ?? debt?.liquidationThresholdUsd ?? 0
  const nudge =
    block.healthFactor != null && block.healthFactor < REPAY_NUDGE_BELOW_HF && debt
      ? repayToReachHealthFactor(liquidationValueUsd, block.borrowedUsd)
      : null
  const visuals = pool.visuals.map(homeVisualToBorrowVisual)
  const debtCaption = debt
    ? `${block.debts.length > 1 ? `${debt.debtAssetSymbol} +${block.debts.length - 1}` : debt.debtAssetSymbol} · ${formatApy(debt.borrowApr)} APR`
    : undefined

  const menuHrefs = poolMenuHrefs(block.accountId)
  const borrowWithMenu = (
    <AccountAction
      href={borrowMoreHref(block.accountId)}
      icon="borrow"
      label={t("Borrow")}
      primary
      menuLabel={t("Quick actions")}
      menu={[
        // Repay first on a pool with debt (#34): the one action people come back for.
        ...(debt ? [{ label: t("Repay"), href: repayHref(debt) }] : []),
        { label: t("Pledge"), href: menuHrefs.pledge },
        { label: t("Remove"), href: menuHrefs.remove },
        { label: t("Collect"), href: menuHrefs.collect },
      ]}
    />
  )

  return (
    <AccountTableRow
      index={index}
      icon={
        // DS1's 32px overlapped pair.
        <AssetPairIcons
          first={<TokenBubble visual={visuals[0]!} size="lg" ring={false} className={cn("bg-transparent", ASSET_ICON_CLASS)} />}
          second={<TokenBubble visual={visuals[1]!} size="lg" ring={false} className={cn("bg-transparent", ASSET_ICON_CLASS)} />}
        />
      }
      title={pool.name}
      subtitle={supply ? `${t("Fee APR")} ${formatApy(supply.pairApr)}` : t("Debt")}
      detailLabel={t("Show Credit Health for {name}").replace("{name}", pool.name)}
      cells={[
        <AccountFigure
          key="collateral"
          value={supply?.priceUnavailable ? t("Price unavailable") : m(exact(block.collateralUsd))}
          // Whole dollars from $1,000, as the borrow form's "Available to borrow": the cents ran the caption past the
          // column ("$40,740.12 av…").
          caption={`${m(summary(block.availableUsd))} ${t("available")}`}
        />,
        <AccountFigure
          key="debt"
          value={debt ? m(exact(block.borrowedUsd)) : "—"}
          caption={debtCaption}
        />,
        <AccountHealthFigure
          key="health"
          value={block.healthFactor}
          caption={
            nudge && debt ? (
              <span className="text-amber-600">
                {t("Repay {amount} of {symbol}")
                  .replace("{amount}", m(exact(nudge.repayUsd)))
                  .replace("{symbol}", debt.debtAssetSymbol)}
              </span>
            ) : undefined
          }
        />,
      ]}
      action={borrowWithMenu}
      actions={
        <>
          {/* The row's own button and its Quick actions menu: below xl this panel is the only way to Pledge, Remove or
              Collect (375 Portfolio had no Remove, 17 Dec run). */}
          {borrowWithMenu}
          {debt ? <AccountAction href={repayHref(debt)} icon="repay" label={t("Repay")} /> : null}
        </>
      }
      detail={
        <div className="grid gap-3 lg:grid-cols-2">
          <CreditHealthCard
            healthFactor={block.healthFactor}
            help={t(
              "This account's health factor: its liquidation value divided by what it has borrowed. Each market is its own account. Below 1.0 triggers liquidation.",
            )}
          />
          <BorrowingPowerCard
            borrowedUsd={block.borrowedUsd}
            collateralUsd={block.collateralUsd}
            masked={!showDollarAmounts}
            dailyInterestUsd={block.debts.reduce((sum, row) => sum + row.dailyInterestUsd, 0)}
            accruedInterestUsd={block.debts.reduce((sum, row) => sum + row.accruedInterestUsd, 0)}
            liquidationThresholdPct={accountLiquidationThresholdPct(liquidationValueUsd, block.collateralUsd)}
          />
        </div>
      }
    />
  )
}

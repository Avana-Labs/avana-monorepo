"use client"

import Link from "next/link"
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
import { PILL_BUTTON_CLASS } from "../list-primitives"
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
import { GroupFooter, GroupTitle, HealthChip, SpokeGroupCard } from "./group-primitives"
import { SpokeTabLoading } from "./tab-loading"

const RETURN_HREF = "/portfolio?tab=borrow"
const MASK = "••••"

function borrowMoreHref(marketId: string) {
  return actionPagePath("borrow", "borrow", { market: marketId, return: RETURN_HREF })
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
    { id: "debt", label: t("Debt"), kind: "metric", showFrom: "phone", phoneLabel: t("Health") },
    { id: "health", label: t("Health factor"), kind: "compact", showFrom: "sm" },
  ]
}

/** Borrow: one group per Spoke, its accounts in the /borrow list table (P23). */
export function BorrowTab({ groups, loaded }: { groups: BorrowSpokeGroup[]; loaded: boolean }) {
  const { t } = useTranslation()
  const undeployed = useNetworkModeUndeployed()
  if (!loaded && !undeployed)
    return <SpokeTabLoading onRetry={requestBorrowPositionsRefresh} columns={borrowColumns(t)} />
  if (groups.length === 0) return <EmptyList text={t("No borrow accounts yet. Pledge an LP position to borrow.")} />
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <BorrowSpokeCard key={group.spokeId} group={group} />
      ))}
    </div>
  )
}

function BorrowSpokeCard({ group }: { group: BorrowSpokeGroup }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const several = group.accounts.length > 1
  const accountsLabel = several
    ? t("{count} accounts").replace("{count}", String(group.accounts.length))
    : t("1 account")
  // Collapsed, the group's actions go to the account with the most room (Borrow more) and the weakest one (Repay).
  const roomiest = [...group.accounts].sort((a, b) => b.availableUsd - a.availableUsd)[0]
  const weakest = [...group.accounts]
    .filter((block) => block.debts.length > 0)
    .sort((a, b) => (a.healthFactor ?? Infinity) - (b.healthFactor ?? Infinity))[0]
  return (
    <SpokeGroupCard
      // Every group starts open on its accounts; its chevron folds it to the summary line.
      defaultOpen
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <GroupTitle venue={group.venue} dex={group.dex} details={[group.hub, accountsLabel]} />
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
                <Link className={PILL_BUTTON_CLASS} href={borrowMoreHref(roomiest.accountId)}>
                  {t("Borrow more")}
                </Link>
              ) : null}
              {weakest?.debts[0] ? (
                <Link className={PILL_BUTTON_CLASS} href={repayHref(weakest.debts[0])}>
                  {t("Repay")}
                </Link>
              ) : null}
            </>
          }
        />
      }
    >
      <AccountTable columns={borrowColumns(t)}>
        {group.accounts.map((block) => (
          <BorrowAccountRow key={block.accountId} block={block} />
        ))}
      </AccountTable>
    </SpokeGroupCard>
  )
}

/** One Borrow account: its pool, collateral, debt, health and room to borrow, then Borrow and Repay. */
function BorrowAccountRow({ block }: { block: BorrowAccountBlock }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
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

  return (
    <AccountTableRow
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
          caption={`${m(exact(block.availableUsd))} ${t("available")}`}
        />,
        <AccountFigure
          key="debt"
          value={debt ? m(exact(block.borrowedUsd)) : "—"}
          caption={debtCaption}
          phoneSub={
            block.healthFactor == null ? t("No debt") : `${t("Health")} ${formatHealthFactor(block.healthFactor)}`
          }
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
      action={<AccountAction href={borrowMoreHref(block.accountId)} icon="borrow" label={t("Borrow")} primary />}
      actions={
        <>
          <AccountAction href={borrowMoreHref(block.accountId)} icon="borrow" label={t("Borrow")} primary />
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

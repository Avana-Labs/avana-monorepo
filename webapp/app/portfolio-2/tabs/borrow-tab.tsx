"use client"

import Link from "next/link"
import { HfNumber } from "@/app/borrow/components/atoms"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { AlertTriangle } from "@/app/components/icons"
import { TokenIcon } from "@/app/components/token-icon"
import { AccountPositionsLoading } from "@/app/dashboard/_rewards-components/account-sections-shared"
import { CurrentLtvCard } from "@/app/dashboard/borrow-tab/debts-table"
import { SuppliesHealthFactorCard } from "@/app/dashboard/borrow-tab/supplies-table"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { accountLiquidationThresholdPct } from "@/app/lib/borrow-system/dashboard-selectors"
import { requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor, healthFactorToneClass, homeVisualToBorrowVisual } from "@/app/lib/data/borrow-domain"
import type { DebtRowContext } from "@/app/lib/data/borrow-position-types"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import type { BorrowAccountBlock, BorrowSpokeGroup } from "../borrow-groups"
import { REPAY_NUDGE_BELOW_HF, repayToReachHealthFactor } from "../for-you-model"
import { PairIcon, PILL_BUTTON_CLASS } from "../list-primitives"
import { EmptyList } from "./earn-tab"
import { ExpandableRow, GroupFooter, GroupTitle, HealthChip, RowFigure, SpokeGroupCard } from "./group-primitives"

const RETURN_HREF = "/portfolio-2?tab=borrow"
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

/** Borrow: one card per Spoke, one block per account inside it. */
export function BorrowTab({ groups, loaded }: { groups: BorrowSpokeGroup[]; loaded: boolean }) {
  const { t } = useTranslation()
  const undeployed = useNetworkModeUndeployed()
  if (!loaded && !undeployed) return <AccountPositionsLoading onRetry={requestBorrowPositionsRefresh} />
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
      // A Spoke at risk stays open; several healthy accounts start collapsed to their summary.
      defaultOpen={!several || (group.lowestHealthFactor != null && group.lowestHealthFactor < REPAY_NUDGE_BELOW_HF)}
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
      {group.accounts.map((block) => (
        <BorrowAccountRows key={block.accountId} block={block} showAccountHealth={several} />
      ))}
    </SpokeGroupCard>
  )
}

function BorrowAccountRows({ block, showAccountHealth }: { block: BorrowAccountBlock; showAccountHealth: boolean }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const supply = block.supply
  const pool = supply?.pool ?? block.debts[0]?.pool
  if (!pool) return null
  const liquidationValueUsd = supply?.liquidationThresholdUsd ?? block.debts[0]?.liquidationThresholdUsd ?? 0
  const nudge =
    block.healthFactor != null && block.healthFactor < REPAY_NUDGE_BELOW_HF && block.debts[0]
      ? repayToReachHealthFactor(liquidationValueUsd, block.borrowedUsd)
      : null
  const visuals = pool.visuals.map(homeVisualToBorrowVisual) as [
    ReturnType<typeof homeVisualToBorrowVisual>,
    ReturnType<typeof homeVisualToBorrowVisual>,
  ]

  return (
    <div className="divide-y divide-border dark:divide-white/6" data-testid="portfolio2-borrow-account">
      {supply ? (
        <ExpandableRow
          label={t("Show Credit Health for {name}").replace("{name}", pool.name)}
          icon={<PairIcon visuals={visuals} />}
          summary={
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] text-foreground">{`${pool.name} LP`}</div>
                <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                  {showAccountHealth && block.healthFactor != null
                    ? `${t("Collateral")} · ${t("Health")} ${formatHealthFactor(block.healthFactor)}`
                    : t("Collateral")}
                </div>
              </div>
              <RowFigure
                value={supply.priceUnavailable ? t("Price unavailable") : m(exact(pool.collateralUsd))}
                caption={`${t("Fee APR")} ${formatApy(supply.pairApr)}`}
              />
            </div>
          }
          detail={
            <SuppliesHealthFactorCard
              averageHealthFactor={block.healthFactor}
              showBalance={showDollarAmounts}
              helpText={t(
                "This account's health factor: its liquidation value divided by what it has borrowed. Each market is its own account. Below 1.0 triggers liquidation.",
              )}
            />
          }
        />
      ) : null}
      {block.debts.map((debt) => (
        <ExpandableRow
          key={debt.id ?? `${debt.pool.id}:${debt.debtAssetSymbol}`}
          label={t("Show Borrowing Power for {name}").replace("{name}", debt.debtAssetSymbol)}
          icon={<TokenIcon symbol={debt.debtAssetSymbol} size="md" />}
          summary={
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] text-foreground">{debt.debtAssetSymbol}</div>
                <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
                  {t("Debt")} · {formatApy(debt.borrowApr)} APR
                </div>
              </div>
              <RowFigure
                value={m(`−${exact(debt.borrowedUsd)}`)}
                caption={
                  debt.interestKnown === false ? undefined : `${t("Interest")} ${m(exact(debt.accruedInterestUsd))}`
                }
              />
            </div>
          }
          detail={
            <CurrentLtvCard
              borrowedUsd={block.borrowedUsd}
              collateralUsd={block.collateralUsd}
              showBalance={showDollarAmounts}
              dailyInterestUsd={block.debts.reduce((sum, row) => sum + row.dailyInterestUsd, 0)}
              accruedInterestUsd={block.debts.reduce((sum, row) => sum + row.accruedInterestUsd, 0)}
              liquidationThresholdPct={accountLiquidationThresholdPct(liquidationValueUsd, block.collateralUsd)}
            />
          }
        />
      ))}
      <GroupFooter
        note={
          nudge && block.debts[0] ? (
            <span className="inline-flex items-center gap-1.5 text-amber-600">
              <AlertTriangle className="size-3.5" aria-hidden />
              {t("Repaying {amount} of {symbol} lifts health to {hf}")
                .replace("{amount}", showDollarAmounts ? exact(nudge.repayUsd) : MASK)
                .replace("{symbol}", block.debts[0].debtAssetSymbol)
                .replace("{hf}", formatHealthFactor(nudge.healthFactorAfter))}
            </span>
          ) : showAccountHealth && block.healthFactor != null ? (
            <HfNumber size="table" value={formatHealthFactor(block.healthFactor)} tone={healthFactorToneClass(block.healthFactor)} />
          ) : (
            <>
              {t("Available to borrow")}{" "}
              <span className="ml-2 font-data text-foreground">{m(exact(block.availableUsd))}</span>
            </>
          )
        }
        actions={
          <>
            <Link className={PILL_BUTTON_CLASS} href={borrowMoreHref(block.accountId)}>
              {t("Borrow more")}
            </Link>
            {block.debts[0] ? (
              <Link className={PILL_BUTTON_CLASS} href={repayHref(block.debts[0])}>
                {t("Repay")}
              </Link>
            ) : null}
          </>
        }
      />
    </div>
  )
}

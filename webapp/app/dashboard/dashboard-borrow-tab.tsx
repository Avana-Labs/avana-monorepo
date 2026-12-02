"use client"

import {
  accountLiquidationThresholdPct,
  accountSummaryTotals,
  weakestAccountHealthFactor,
} from "@/app/lib/borrow-system/dashboard-selectors"
import { useCallback, useMemo } from "react"
import { useRouter } from "next/navigation"
import { detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import { CurrentLtvCard, DebtsPanel } from "@/app/dashboard/borrow-tab/debts-table"
import { SuppliesHealthFactorCard, SuppliesPanel } from "@/app/dashboard/borrow-tab/supplies-table"

function sortByCollateralDesc(rows: SupplyRowContext[]) {
  return [...rows].sort((left, right) => right.pool.collateralUsd - left.pool.collateralUsd)
}

function sortByBorrowedDesc(rows: DebtRowContext[]) {
  return [...rows].sort((left, right) => right.borrowedUsd - left.borrowedUsd)
}

export function DashboardBorrowTab({
  section = "all",
  collateralPositions = [],
  debtPositions = [],
  showSummary = true,
  returnHref,
}: {
  section?: "all" | "supplies" | "debts"
  collateralPositions?: SupplyRowContext[]
  debtPositions?: DebtRowContext[]
  showSummary?: boolean
  returnHref?: string
}) {
  const router = useRouter()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const supplies = collateralPositions
  const debtsRows = useMemo(() => debtPositions.filter((row) => row.borrowedUsd > 0), [debtPositions])
  const returnParams = returnHref ? { return: returnHref } : undefined

  const sortedSupplies = useMemo(() => sortByCollateralDesc(supplies), [supplies])
  const sortedDebts = useMemo(() => sortByBorrowedDesc(debtsRows), [debtsRows])

  const supplyTotals = useMemo(() => {
    const collateral = supplies.reduce((sum, row) => sum + row.pool.collateralUsd, 0)
    const borrowed = supplies.reduce((sum, row) => sum + row.borrowedUsd, 0)
    const available = supplies.reduce((sum, row) => sum + row.remainingBorrowPowerUsd, 0)
    const fees = supplies.reduce((sum, row) => sum + row.feesUsd, 0)
    // Each account is liquidated on its own: the summary states the weakest one, as the hero does.
    const averageHf = weakestAccountHealthFactor(supplies)
    return { collateral, borrowed, available, fees, averageHf }
  }, [supplies])

  const debtTotals = useMemo(() => {
    const totalBorrowed = debtsRows.reduce((sum, row) => sum + row.borrowedUsd, 0)
    // An account with several debts has several rows: its collateral and liquidation value count once.
    const accounts = accountSummaryTotals(debtsRows)
    const totalCollateral = accounts.collateralUsd
    const accruedInterest = debtsRows.reduce((sum, row) => sum + row.accruedInterestUsd, 0)
    const averageHf = weakestAccountHealthFactor(debtsRows)
    const dailyInterest = debtsRows.reduce((sum, row) => sum + row.dailyInterestUsd, 0)
    const liquidationThresholdPct = accountLiquidationThresholdPct(accounts.liquidationValueUsd, totalCollateral)
    return { totalBorrowed, totalCollateral, accruedInterest, averageHf, dailyInterest, liquidationThresholdPct }
  }, [debtsRows])

  const handleDebtRepay = useCallback(
    (context: DebtRowContext) => {
      router.push(actionPagePath("borrow", "repay", {
        market: context.pool.id,
        ...(context.id ? { debt: context.id } : {}),
        ...returnParams,
      }))
    },
    [returnParams, router],
  )

  return (
    <section className={detailSectionStackClass}>
      {section === "all" ? (
        <>
          {showSummary ? (
            <div className="grid gap-4 xl:grid-cols-2">
              <SuppliesHealthFactorCard averageHealthFactor={supplyTotals.averageHf} showBalance={showDollarAmounts} />
              <CurrentLtvCard
                borrowedUsd={debtTotals.totalBorrowed}
                collateralUsd={debtTotals.totalCollateral}
                showBalance={showDollarAmounts}
                dailyInterestUsd={debtTotals.dailyInterest}
                accruedInterestUsd={debtTotals.accruedInterest}
                liquidationThresholdPct={debtTotals.liquidationThresholdPct}
              />
            </div>
          ) : null}

          <div className={detailSectionStackClass}>
            <DebtsPanel
              rows={sortedDebts}
              totals={debtTotals}
              onRepay={handleDebtRepay}
              showBalance={showDollarAmounts}
              showSummary={false}
            />
            <SuppliesPanel
              rows={sortedSupplies}
              totals={supplyTotals}
              showBalance={showDollarAmounts}
              showSummary={false}
            />
          </div>
        </>
      ) : (
        <>
          {section === "supplies" ? (
            <SuppliesPanel
              rows={sortedSupplies}
              totals={supplyTotals}
              showBalance={showDollarAmounts}
              showSummary={showSummary}
            />
          ) : null}
          {section === "debts" ? (
            <DebtsPanel
              rows={sortedDebts}
              totals={debtTotals}
              onRepay={handleDebtRepay}
              showBalance={showDollarAmounts}
              showSummary={showSummary}
            />
          ) : null}
        </>
      )}
    </section>
  )
}

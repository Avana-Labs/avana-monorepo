"use client"

import { useMemo } from "react"
import { buildLendBalanceMetrics } from "@/app/dashboard/dashboard-tab-metrics"
import { useDashboardPortfolioSummary } from "@/app/dashboard/use-dashboard-portfolio-summary"
import { formatApy } from "@/app/lib/format"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { sandboxUmbrellaStakeRows } from "@/app/lib/sandbox-mode/umbrella-stake-rows"
import { useOptionalAvanaSessions as useOptionalSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import { weakestAccount } from "./borrow-groups"
import { loopKindLabel, loopsOutsideBorrow } from "./loop-groups"
import type { PortfolioFigures } from "./portfolio-hero"
import { usePortfolioLendData } from "./tabs/earn-tab"
import { usePortfolioLoops } from "./tabs/loop-tab"
import { useDepositableTokens } from "./use-depositable-tokens"
import { usePortfolioBorrow } from "./use-portfolio-borrow"

/**
 * The Portfolio's data and its hero figures (net value, supplied, borrowed, lowest health factor...), read once so the
 * Portfolio page and Ask AI's Sandbox snapshot show the same numbers.
 */
export function usePortfolioFigures(walletId: string | null | undefined) {
  const summary = useDashboardPortfolioSummary(walletId ?? undefined)
  const lend = usePortfolioLendData()
  const lendMetrics = buildLendBalanceMetrics(lend.data)
  const borrow = usePortfolioBorrow()
  const loops = usePortfolioLoops()
  const wallet = useDepositableTokens(walletId)
  const priceFor = useCanonicalPriceFor()
  // Sandbox: the Umbrella stake tokens the Wallet tab lists with the other tokens count in Net value too (#105: it left
  // out their value, so Net value was short of the tabs' sum by exactly the stake).
  const sandboxUmbrella = (
    useOptionalSandboxSessions() as { umbrella?: Parameters<typeof sandboxUmbrellaStakeRows>[0] } | null | undefined
  )?.umbrella
  const stakeUsd = useMemo(
    () =>
      sandboxUmbrellaStakeRows(sandboxUmbrella, priceFor).reduce(
        (sum, row) => (row.priceUnavailable || !(row.valueUsd > 0) ? sum : sum + row.valueUsd),
        0,
      ),
    [priceFor, sandboxUmbrella],
  )

  // Loop debt and collateral the Borrow accounts do not already hold (the Sandbox's loops), so Borrowed and the Borrow
  // tab's Debt count every loan.
  const loopsOutside = useMemo(() => {
    const accountsWithDebt = new Set(
      borrow.groups.flatMap((group) => group.accounts.filter((block) => block.borrowedUsd > 0).map((block) => block.accountId)),
    )
    return loopsOutsideBorrow(loops.rows, accountsWithDebt)
  }, [borrow.groups, loops.rows])

  const figures = useMemo<PortfolioFigures>(() => {
    const debts = [
      ...borrow.groups.flatMap((group) =>
        group.accounts.flatMap((block) =>
          block.debts.map((debt) => ({ symbol: debt.debtAssetSymbol, usd: debt.borrowedUsd, aprPct: debt.borrowApr })),
        ),
      ),
      ...loopsOutside.debts,
    ].filter((debt) => debt.usd > 0)
    const borrowedUsd = debts.reduce((sum, debt) => sum + debt.usd, 0)
    const symbols = [...new Set(debts.map((debt) => debt.symbol))]
    const weightedApr = borrowedUsd > 0 ? debts.reduce((sum, debt) => sum + debt.aprPct * debt.usd, 0) / borrowedUsd : 0
    const weakest = weakestAccount(borrow.groups)
    const riskyLoop = [...loops.rows]
      .filter((row) => row.position.healthFactor != null && row.position.debtValueUsd > 0)
      .sort((a, b) => (a.position.healthFactor as number) - (b.position.healthFactor as number))[0]
    const borrowHf = weakest?.block.healthFactor ?? null
    const loopHf = riskyLoop?.position.healthFactor ?? null
    const loopIsLowest = loopHf != null && (borrowHf == null || loopHf < borrowHf)
    return {
      // Plus the equity of loops the Borrow accounts do not hold (the Sandbox's): Borrowed counts their debt, so Net
      // value must count their collateral too (14 Dec 2026: the Sandbox's net value left out $250K of loop equity).
      netValueUsd: summary.netValueUsd + stakeUsd + loopsOutside.collateralUsd - loopsOutside.debtUsd,
      netApyPct: summary.hasNetApy ? summary.netApyPct : null,
      suppliedUsd: lendMetrics.totalSuppliedUsd,
      suppliedApyPct: lendMetrics.totalSuppliedUsd > 0 ? lendMetrics.netApyPct : null,
      borrowedUsd,
      borrowedCaption:
        symbols.length > 0 ? `${symbols.slice(0, 2).join(", ")} · ${formatApy(weightedApr)} APR` : null,
      lowestHealthFactor: loopIsLowest ? loopHf : borrowHf,
      lowestHealthWhere: loopIsLowest
        ? `${loopKindLabel(riskyLoop!.market)} · ${riskyLoop!.market.pairLabel}`
        : (weakest?.group.venue ?? null),
      availableToBorrowUsd: borrow.groups.reduce((sum, group) => sum + group.availableUsd, 0),
      spokeCount: borrow.groups.length,
    }
  }, [borrow.groups, lendMetrics.netApyPct, lendMetrics.totalSuppliedUsd, loops.rows, loopsOutside.collateralUsd, loopsOutside.debtUsd, loopsOutside.debts, stakeUsd, summary])

  return { summary, lend, borrow, loops, wallet, figures }
}

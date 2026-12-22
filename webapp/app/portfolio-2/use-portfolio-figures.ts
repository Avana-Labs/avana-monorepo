"use client"

import { useMemo } from "react"
import { isAddress } from "viem"
import { buildLendBalanceMetrics } from "@/app/dashboard/dashboard-tab-metrics"
import { useDashboardPortfolioSummary } from "@/app/dashboard/use-dashboard-portfolio-summary"
import { formatApy } from "@/app/lib/format"
import { useIsSandbox, useNetworkMode } from "@/app/lib/network-mode/client"
import { useUmbrellaStakes } from "@/app/lib/umbrella/use-umbrella-stakes"
import { weakestAccount } from "./borrow-groups"
import { loopKindLabel, loopsOutsideBorrow } from "./loop-groups"
import type { PortfolioFigures } from "./portfolio-hero"
import { usePortfolioLendData } from "./tabs/earn-tab"
import { usePortfolioLoops } from "./tabs/loop-tab"
import { usePortfolioNetValue } from "./use-net-value"
import { useDepositableTokens } from "./use-depositable-tokens"
import { usePricesLive } from "./use-live-prices"
import { usePortfolioBorrow } from "./use-portfolio-borrow"
import { useSteadyFigures } from "./use-steady-figures"
import { useUnpledgedPools } from "./unpledged-pools"

/**
 * The Portfolio's data and its hero figures (net value, supplied, borrowed, lowest health factor...), read once so the
 * Portfolio page and Ask AI's Sandbox snapshot show the same numbers.
 */
export function usePortfolioFigures(walletId: string | null | undefined) {
  const summary = useDashboardPortfolioSummary(walletId ?? undefined)
  const netValue = usePortfolioNetValue(walletId)
  const lend = usePortfolioLendData()
  const lendMetrics = buildLendBalanceMetrics(lend.data)
  const borrow = usePortfolioBorrow()
  const loops = usePortfolioLoops()
  const wallet = useDepositableTokens(walletId)
  const unpledged = useUnpledgedPools(walletId)
  const umbrella = useUmbrellaStakes()
  const stakeUsd = umbrella.totalUsd

  // Loop debt and collateral the Borrow accounts do not already hold (the Sandbox's loops), so Borrowed and the Borrow
  // tab's Debt count every loan.
  const sandbox = useIsSandbox()
  const loopsOutside = useMemo(() => {
    const accountsWithDebt = new Set(
      borrow.groups.flatMap((group) => group.accounts.filter((block) => block.borrowedUsd > 0).map((block) => block.accountId)),
    )
    return loopsOutsideBorrow(loops.rows, accountsWithDebt, !sandbox)
  }, [borrow.groups, loops.rows, sandbox])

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
      netValueUsd: netValue.netValueUsd,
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
      pledgedUsd: borrow.groups.reduce((sum, group) => sum + group.collateralUsd, 0),
      stakedUsd: stakeUsd,
      lpBorrowUsd: unpledged.borrowUsd,
      // The rest of net value, so the summary's rows add up to it (N12): the wallet, and the loops' collateral whose
      // debt Borrowed already counts.
      walletUsd: summary.walletBalanceUsd,
      loopUsd: loopsOutside.collateralUsd,
      spokeCount: borrow.groups.length,
    }
  }, [borrow.groups, lendMetrics.netApyPct, lendMetrics.totalSuppliedUsd, loops.rows, loopsOutside.collateralUsd, loopsOutside.debts, netValue.netValueUsd, stakeUsd, summary, unpledged.borrowUsd])

  // One number only (17 Dec): the hero shows the figures once the wallet, Lend, Borrow, Loop and Umbrella parts are all
  // in. On a chain, this device's last full figures stand in until then. The Sandbox keeps no copy (its wallet is the
  // tab's), so it shows the loading frame until its sessions have hydrated, never their seed's $0 (21 Dec).
  const mode = useNetworkMode()
  const scope = figuresScope(mode, walletId)
  // The live prices too: figures priced from the server's seed are provisional (the Wallet tab read $466,419, then
  // $463,263 once the Sandbox's prices answered), so they never show.
  const pricesLive = usePricesLive()
  const settled = netValue.ready && !loops.loading && pricesLive
  const steady = useSteadyFigures(scope ?? (sandbox ? "sandbox" : null), figures, settled, { keepCopy: scope !== null })

  // The Borrow tab's Total debt and Lowest health factor count the loops' debt the Borrow accounts do not hold (the
  // Sandbox's loops), as the hero's Borrowed does: the hero read $125,000 beside the tab's "$0.00 · No debt".
  const loopsOutsideHealth = useMemo(() => {
    if (!(loopsOutside.debtUsd > 0)) return null
    const healths = loops.rows
      .filter((row) => row.position.debtValueUsd > 0 && row.position.healthFactor != null)
      .map((row) => row.position.healthFactor as number)
    return healths.length ? Math.min(...healths) : null
  }, [loops.rows, loopsOutside.debtUsd])
  const loopDebt = { debtUsd: loopsOutside.debtUsd, lowestHealthFactor: loopsOutsideHealth }

  return {
    summary,
    lend,
    borrow,
    loops,
    wallet,
    unpledged,
    umbrella,
    figures,
    loopDebt,
    heroFigures: steady ?? figures,
    figuresPending: steady === null,
    figuresSettled: settled,
  }
}

/**
 * Where the hero keeps its last full figures: a wallet on a network. None in the Sandbox, and none for a guest
 * ("guest-wallet", no address): it has nothing to wait for, so its $0 figures show at once, never the loading frame.
 */
export function figuresScope(mode: string | null | undefined, walletId: string | null | undefined): string | null {
  return walletId && isAddress(walletId) && mode && mode !== "sandbox" ? `${mode}:${walletId}` : null
}

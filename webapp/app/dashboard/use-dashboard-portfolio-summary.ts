"use client"

import { useMemo } from "react"
import { buildDashboardWalletBalanceRows, selectDashboardWalletValueRows } from "@/app/lib/swap-system"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useBorrowSessionContext, useLendSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { buildPortfolioLendData } from "@/app/lib/lend-system/read-model"
import { buildBorrowBalanceMetrics, buildLendDashboardMetrics, repriceLendInvestments } from "@/app/dashboard/dashboard-tab-metrics"
import { sumWalletValueUsd } from "@/app/dashboard/dashboard-wallet-tab"
import { blendEquityWeightedNetApyPct, resolveDashboardNetApyPct } from "@/app/dashboard/portfolio-headline-metrics"

type DashboardPortfolioSummary = {
  /** Net Portfolio Value (Assets − Debt), aggregated across products. */
  netValueUsd: number
  /** Value-weighted blended Net APY. */
  netApyPct: number
  /** False without a Lend or Borrow position: there is no Net APY to show, so the card shows a dash. */
  hasNetApy: boolean
  /** Wallet-accessible funds, including returned available product balances (same scope as the Wallet tab). */
  walletBalanceUsd: number
  /**
   * Whether every input has arrived: the wallet's balances and the Lend and Borrow positions. Before that the net value
   * is a partial sum (the account panel shows a placeholder instead, AN-11).
   */
  ready: boolean
}

/**
 * Your Dashboard headlines: Wallet Balance (wallet-accessible), Net Value (all products),
 * and Net APY (equity-weighted blend of Lend / Borrow session metrics).
 */
export function useDashboardPortfolioSummary(walletId: string | undefined): DashboardPortfolioSummary {
  // False only in the server's page and the render that adopts it: a page opened by a click reads its figures in its
  // first render, so it never draws its loading frame first and its whole content again.
  const hasMounted = useHydrated()
  const balances = useConvexProductWalletBalances(walletId)
  const priceFor = useCanonicalPriceFor()
  const borrowSession = useBorrowSessionContext()
  const lendSession = useLendSessionContext()

  const walletRows = selectDashboardWalletValueRows(
    buildDashboardWalletBalanceRows({
      walletId: walletId ?? "",
      balances: balances ?? undefined,
      priceFor,
    }),
  )
  const walletBalanceUsd = sumWalletValueUsd(walletRows)

  const clientMetrics = useMemo(() => {
    if (!hasMounted || !walletId) return { netApyPct: null as number | null, positionEquityUsd: 0, legCount: 0 }

    const legs: Array<{ equityUsd: number; netApyPct: number }> = []
    let positionEquityUsd = 0

    try {
      const lendTab = repriceLendInvestments(buildPortfolioLendData(walletId, lendSession.state), priceFor)
      const lendMetrics = buildLendDashboardMetrics(lendTab)
      if (lendMetrics.totalSuppliedUsd > 0) {
        legs.push({ equityUsd: lendMetrics.totalSuppliedUsd, netApyPct: lendMetrics.netApyPct })
      }
      positionEquityUsd += lendMetrics.totalSuppliedUsd
    } catch {
      // Session may not be hydrated yet.
    }

    try {
      if (borrowSession.state.accounts[walletId]) {
        const borrow = buildBorrowBalanceMetrics(borrowSession.state, walletId)
        if (borrow.netValueUsd > 0) {
          legs.push({ equityUsd: borrow.netValueUsd, netApyPct: borrow.netApyPct })
        }
        positionEquityUsd += borrow.netValueUsd
      }
    } catch {
      // ignore
    }

    return { netApyPct: blendEquityWeightedNetApyPct(legs), positionEquityUsd, legCount: legs.length }
  }, [borrowSession.state, hasMounted, lendSession.state, priceFor, walletId])

  return {
    walletBalanceUsd,
    // Wallet holdings exclude pledged and deposited assets. The current on-chain position
    // balances already include accrued interest, so include each product's equity once.
    netValueUsd: walletBalanceUsd + clientMetrics.positionEquityUsd,
    netApyPct: resolveDashboardNetApyPct(clientMetrics.netApyPct, undefined),
    hasNetApy: clientMetrics.legCount > 0,
    ready:
      hasMounted &&
      Boolean(walletId) &&
      balances !== undefined &&
      Boolean(borrowSession.positionsLoaded) &&
      Boolean(lendSession.positionsLoaded),
  }
}

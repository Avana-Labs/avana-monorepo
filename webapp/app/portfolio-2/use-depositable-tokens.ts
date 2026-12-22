"use client"

import { useMemo } from "react"
import { useLendSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import type { LendMarket } from "@/app/lib/lend-system/model/types"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import {
  buildDashboardWalletBalanceRows,
  selectDashboardWalletValueRows,
  type DashboardWalletBalanceRow,
} from "@/app/lib/swap-system/wallet-balances"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"

/** A wallet token a Lend market accepts, with that market's APY. */
export type DepositableToken = {
  marketId: string
  symbol: string
  balance: number
  valueUsd: number
  /** Percent. */
  apyPct: number
}

/** Below this a token is dust: not worth a deposit suggestion. */
const MIN_DEPOSIT_VALUE_USD = 1

/**
 * Wallet tokens × Lend markets: each liquid token a live Lend market takes, with its APY, largest yearly earnings
 * first, then largest value. LP tokens and unpriced tokens are left out. A market at 0% still takes deposits (a fresh
 * test network has no borrowers yet), so it stays in the list.
 */
export function joinDepositableTokens(
  rows: readonly DashboardWalletBalanceRow[],
  markets: Readonly<Record<string, LendMarket>>,
): DepositableToken[] {
  const bySymbol = new Map<string, { slug: string; market: LendMarket }>()
  for (const [slug, market] of Object.entries(markets)) {
    if (market.status !== "active") continue
    const key = market.asset.symbol.toUpperCase()
    const current = bySymbol.get(key)
    if (!current || market.supplyApy > current.market.supplyApy) bySymbol.set(key, { slug, market })
  }
  const totals = new Map<string, DepositableToken>()
  for (const row of rows) {
    if (row.isLpToken || row.priceUnavailable) continue
    if (row.sourceType !== "wallet" && row.sourceType !== "lend_available") continue
    const match = bySymbol.get(row.symbol.toUpperCase())
    if (!match) continue
    const current = totals.get(match.slug)
    totals.set(match.slug, {
      marketId: match.slug,
      symbol: match.market.asset.symbol,
      balance: (current?.balance ?? 0) + row.amount,
      valueUsd: (current?.valueUsd ?? 0) + row.valueUsd,
      // Supply APY, the rate My deposits, /lend and the deposit form show: totalApy added the rewards APR on top, so
      // frxUSD read 4.99% deposited and 5.99% available (run 7).
      apyPct: match.market.supplyApy * 100,
    })
  }
  return [...totals.values()]
    .filter((token) => token.valueUsd >= MIN_DEPOSIT_VALUE_USD)
    .sort(
      (left, right) => right.valueUsd * right.apyPct - left.valueUsd * left.apyPct || right.valueUsd - left.valueUsd,
    )
}

/** A liquid token the wallet holds (no LP tokens), its balances summed. */
export type WalletHolding = { symbol: string; balance: number; valueUsd: number }

/** The wallet's liquid priced tokens, largest value first (For you's Loop card reads which tokens it holds). */
export function walletHoldings(rows: readonly DashboardWalletBalanceRow[]): WalletHolding[] {
  const bySymbol = new Map<string, WalletHolding>()
  for (const row of rows) {
    if (row.isLpToken || row.priceUnavailable || !(row.valueUsd > 0)) continue
    if (row.sourceType !== "wallet" && row.sourceType !== "lend_available") continue
    const key = row.symbol.toUpperCase()
    const current = bySymbol.get(key)
    bySymbol.set(key, {
      symbol: current?.symbol ?? row.symbol,
      balance: (current?.balance ?? 0) + row.amount,
      valueUsd: (current?.valueUsd ?? 0) + row.valueUsd,
    })
  }
  return [...bySymbol.values()].sort((left, right) => right.valueUsd - left.valueUsd)
}

/** The wallet's depositable tokens, its liquid holdings, and how many priced holdings the Wallet tab lists. */
export function useDepositableTokens(walletId: string | null | undefined): {
  tokens: DepositableToken[]
  holdings: WalletHolding[]
  walletRowCount: number
  walletValueUsd: number
  /** False while the wallet's balances load. */
  loaded: boolean
} {
  const balances = useConvexProductWalletBalances(walletId)
  const priceFor = useCanonicalPriceFor()
  const lendSession = useLendSessionContext()
  return useMemo(() => {
    const rows = selectDashboardWalletValueRows(
      buildDashboardWalletBalanceRows({ walletId: walletId ?? "", balances: balances ?? undefined, priceFor }),
    )
    const priced = rows.filter((row) => !row.priceUnavailable && row.valueUsd > 0)
    return {
      tokens: joinDepositableTokens(rows, lendSession.state.markets),
      holdings: walletHoldings(rows),
      walletRowCount: priced.length,
      walletValueUsd: priced.reduce((sum, row) => sum + row.valueUsd, 0),
      loaded: balances !== undefined,
    }
  }, [balances, lendSession.state.markets, priceFor, walletId])
}

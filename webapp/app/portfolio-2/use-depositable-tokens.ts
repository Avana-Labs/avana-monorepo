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
 * first. LP tokens and unpriced tokens are left out.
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
    if (!current || market.totalApy > current.market.totalApy) bySymbol.set(key, { slug, market })
  }
  const totals = new Map<string, DepositableToken>()
  for (const row of rows) {
    if (row.isLpToken || row.priceUnavailable) continue
    if (row.sourceType !== "wallet" && row.sourceType !== "lend_available") continue
    const match = bySymbol.get(row.symbol.toUpperCase())
    if (!match || !(match.market.totalApy > 0)) continue
    const current = totals.get(match.slug)
    totals.set(match.slug, {
      marketId: match.slug,
      symbol: match.market.asset.symbol,
      balance: (current?.balance ?? 0) + row.amount,
      valueUsd: (current?.valueUsd ?? 0) + row.valueUsd,
      apyPct: match.market.totalApy * 100,
    })
  }
  return [...totals.values()]
    .filter((token) => token.valueUsd >= MIN_DEPOSIT_VALUE_USD)
    .sort((left, right) => right.valueUsd * right.apyPct - left.valueUsd * left.apyPct)
}

/** The wallet's depositable tokens, and how many priced holdings the Wallet tab lists. */
export function useDepositableTokens(walletId: string | null | undefined): {
  tokens: DepositableToken[]
  walletRowCount: number
  walletValueUsd: number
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
      walletRowCount: priced.length,
      walletValueUsd: priced.reduce((sum, row) => sum + row.valueUsd, 0),
    }
  }, [balances, lendSession.state.markets, priceFor, walletId])
}

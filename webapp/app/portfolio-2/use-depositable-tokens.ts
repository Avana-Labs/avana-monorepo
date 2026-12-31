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

/** Each token's Earn market by upper-cased symbol: the active one paying the most, where a deposit of it goes. */
export function activeLendMarketsBySymbol(
  markets: Readonly<Record<string, LendMarket>>,
): Map<string, { slug: string; market: LendMarket }> {
  const bySymbol = new Map<string, { slug: string; market: LendMarket }>()
  for (const [slug, market] of Object.entries(markets)) {
    if (market.status !== "active") continue
    const key = market.asset.symbol.toUpperCase()
    const current = bySymbol.get(key)
    if (!current || market.supplyApy > current.market.supplyApy) bySymbol.set(key, { slug, market })
  }
  return bySymbol
}

export function joinDepositableTokens(
  rows: readonly DashboardWalletBalanceRow[],
  markets: Readonly<Record<string, LendMarket>>,
): DepositableToken[] {
  const bySymbol = activeLendMarketsBySymbol(markets)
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
      apyPct: match.market.supplyApy * 100,
    })
  }
  return [...totals.values()]
    .filter((token) => token.valueUsd >= MIN_DEPOSIT_VALUE_USD)
    .sort(
      (left, right) => right.valueUsd * right.apyPct - left.valueUsd * left.apyPct || right.valueUsd - left.valueUsd,
    )
}

export type WalletHolding = { symbol: string; balance: number; valueUsd: number }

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

export function useDepositableTokens(walletId: string | null | undefined): {
  tokens: DepositableToken[]
  holdings: WalletHolding[]
  walletRowCount: number
  walletValueUsd: number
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

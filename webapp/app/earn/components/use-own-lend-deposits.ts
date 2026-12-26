"use client"

import { useContext, useEffect, useMemo, useState } from "react"
import { AvanaIdentityContext, LendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useWalletConnected } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import type { PortfolioLendTabData } from "@/app/lib/data/providers/portfolio/types"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"

type Investment = PortfolioLendTabData["investments"][number]
export type OwnDepositFor = (row: { marketId?: string; symbol: string }) => number | undefined

const NONE: OwnDepositFor = () => undefined

/** The wallet's open deposits by market id (and by symbol where a row has no market id), valued at the shown price. */
export function ownDepositsByMarket(
  investments: readonly Investment[],
  priceFor: (symbol: string) => number | undefined,
): { byMarket: ReadonlyMap<string, number>; bySymbol: ReadonlyMap<string, number> } {
  const byMarket = new Map<string, number>()
  const bySymbol = new Map<string, number>()
  for (const investment of investments) {
    if (investment.status === "closed") continue
    const price = priceFor(investment.symbol)
    const usd = price !== undefined ? investment.balance * price : investment.suppliedUsd
    if (!(usd > 0)) continue
    const symbol = investment.symbol.toLowerCase()
    bySymbol.set(symbol, (bySymbol.get(symbol) ?? 0) + usd)
    if (investment.marketId) {
      const id = investment.marketId.toLowerCase()
      byMarket.set(id, (byMarket.get(id) ?? 0) + usd)
    }
  }
  return { byMarket, bySymbol }
}

/** The connected wallet's deposit in an Earn row, read the way Portfolio's Earn tab reads it (both networks). */
export function useOwnLendDeposits(): OwnDepositFor {
  const walletId = useContext(AvanaIdentityContext)?.walletId ?? null
  const lend = useContext(LendSessionContext)
  const connected = useWalletConnected()
  const priceFor = useCanonicalPriceFor()
  const adapter = lend?.readAdapter
  const state = lend?.state
  const history = lend?.transactionHistory
  // Held with the wallet and network it was read for: another wallet's figure is never shown, not even while its own loads.
  const [read, setRead] = useState<{ walletId: string; adapter: unknown; data: PortfolioLendTabData | null } | null>(null)
  useEffect(() => {
    if (!connected || !walletId || !adapter) return
    let cancelled = false
    adapter.readPortfolioLend(walletId).then(
      (next) => {
        if (!cancelled) setRead({ walletId, adapter, data: next })
      },
      () => {
        if (!cancelled) setRead((held) => (held?.walletId === walletId && held.adapter === adapter ? held : null))
      },
    )
    return () => {
      cancelled = true
    }
  }, [adapter, connected, history, state, walletId])
  const data = read && read.walletId === walletId && read.adapter === adapter ? read.data : null

  return useMemo(() => {
    if (!data || !connected) return NONE
    const { byMarket, bySymbol } = ownDepositsByMarket(data.investments, priceFor)
    if (byMarket.size === 0 && bySymbol.size === 0) return NONE
    return (row) => {
      if (row.marketId) {
        const own = byMarket.get(row.marketId.toLowerCase())
        if (own !== undefined) return own
        // A deposit read without its market id is matched by token, never one that names another market.
        return byMarket.size === 0 ? bySymbol.get(row.symbol.toLowerCase()) : undefined
      }
      return bySymbol.get(row.symbol.toLowerCase())
    }
  }, [connected, data, priceFor])
}

"use client"

import { useCallback, useContext } from "react"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatTokenAmount } from "@/app/lib/format"
import { DETAIL_FIGURE_CLASS, DETAIL_FIGURE_MUTED_CLASS } from "@/app/lib/ui/detail-table"
import {
  AvanaIdentityContext,
  BorrowSessionContext,
  LendSessionContext,
} from "@/app/lib/avana-session/avana-sessions-context"
import { usd6ToNumber } from "@/app/lib/borrow-system/model/units"
import { resolveLendMarketId } from "@/app/lib/lend-system/market-ids"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useTransactAccess } from "@/app/lib/transact-access"

/** A wallet's balance of one token: the amount, and its USD value when the token has a price. */
export type DetailWalletTokenBalance = { amount: number; usd: number | undefined }

export type DetailWalletBalances = {
  /** A wallet is connected (the Sandbox wallet counts): the tables show their Wallet balance column. */
  connected: boolean
  /** The wallet's balance of a token, by symbol, from the Lend session's wallet read. */
  token: (symbol: string) => DetailWalletTokenBalance
  /** The USD value of the wallet's LP for a Borrow market (the session's walletLpBalancesUsd6). */
  lpUsd: (marketId: string) => number
}

/**
 * The connected wallet's balances for a detail page's tables (D7), from the session data the detail sidebars already
 * read: the Lend session's token balances and the Borrow session's LP balances. No query of its own.
 */
export function useDetailWalletBalances(): DetailWalletBalances {
  const access = useTransactAccess()
  const identity = useContext(AvanaIdentityContext)
  const lend = useContext(LendSessionContext)
  const borrow = useContext(BorrowSessionContext)
  const priceFor = useCanonicalPriceFor()
  const walletId = identity?.walletId ?? null
  const connected = access !== "guest" && walletId !== null

  const lendState = lend?.state
  const token = useCallback(
    (symbol: string): DetailWalletTokenBalance => {
      const balances = walletId ? lendState?.walletBalances[walletId] : undefined
      let amount = 0
      if (balances && lendState) {
        const wanted = symbol.toLowerCase()
        for (const market of Object.values(lendState.markets)) {
          if (market.asset.symbol.toLowerCase() !== wanted) continue
          amount = Math.max(amount, balances[market.marketId] ?? 0)
        }
        amount = Math.max(amount, balances[resolveLendMarketId(symbol)] ?? 0)
      }
      const price = priceFor(symbol)
      return { amount, usd: price === undefined ? undefined : amount * price }
    },
    [lendState, priceFor, walletId],
  )

  const accounts = borrow?.state.accounts
  const lpUsd = useCallback(
    (marketId: string) => {
      const value = walletId ? accounts?.[walletId]?.walletLpBalancesUsd6[marketId] : undefined
      return value === undefined ? 0 : usd6ToNumber(value)
    },
    [accounts, walletId],
  )

  return { connected, token, lpUsd }
}

/**
 * A Wallet balance cell in the detail tables' look (lib/ui/detail-table.ts), on one line and right-aligned: the amount,
 * then its USD value muted (a token held at zero reads "0 DAI $0.00"). An LP's balance is read in USD only, so it shows
 * the USD value alone, as the figure, or a muted "—" when there is none.
 */
export function WalletBalanceCell({ amount, symbol, usd }: { amount?: number; symbol?: string; usd: number | undefined }) {
  const { exact } = useCurrency()
  // A token the wallet holds none of reads "0 DAI $0.00" like its neighbours; only an empty LP, read in USD alone, is a dash.
  const held = amount !== undefined || (usd ?? 0) > 0
  return (
    // On a phone the amount and its value stack, so the column stays narrow enough for the screen.
    <div className="flex items-center justify-end gap-2 max-sm:flex-col max-sm:items-end max-sm:gap-0">
      {!held ? (
        <span className={DETAIL_FIGURE_MUTED_CLASS}>—</span>
      ) : amount === undefined ? (
        <span className={DETAIL_FIGURE_CLASS}>{exact(usd ?? 0)}</span>
      ) : (
        <>
          <span className={DETAIL_FIGURE_CLASS}>{formatTokenAmount(amount, symbol)}</span>
          {/* Nothing held is worth $0.00 whatever the price, so a zero row needs no price to say so. */}
          {usd !== undefined || amount === 0 ? <span className={DETAIL_FIGURE_MUTED_CLASS}>{exact(usd ?? 0)}</span> : null}
        </>
      )}
    </div>
  )
}

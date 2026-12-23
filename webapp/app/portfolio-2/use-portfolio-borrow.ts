"use client"

import { useMemo } from "react"
import { borrowSectionTitle } from "@/app/lib/borrow-market-rows"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import { selectBorrowableAssets } from "@/app/lib/borrow-system/selectors"
import { useWalletBorrowAccounts } from "@/app/lib/borrow-system/use-wallet-borrow-accounts"
import { groupBorrowAccountsBySpoke, type BorrowSpokeGroup, type MarketPlacement } from "./borrow-groups"

/** The market's Spoke, the venue shown for it (the Spoke's name, else the DEX), its Hub and its DEX. */
export function marketPlacement(state: Pick<BorrowSystemState, "markets">, marketId: string): MarketPlacement | undefined {
  const market = state.markets[marketId]
  if (!market) return undefined
  return {
    spokeId: market.spokeId,
    // The /borrow list's section name: "Aerodrome Slipstream LPs", never the raw "Aerodrome Concentrated 10".
    venue: borrowSectionTitle(market.spokeName ?? market.display.venue),
    hub: market.hubLabel ?? (market.display.chain ? `${market.display.chain} Hub` : ""),
    dex: market.display.venue,
  }
}

/**
 * The lowest borrow APR the market's own account would pay (percent), over the assets it lends: the rate the Borrow
 * list and action page quote, from the same selector. Undefined when the market lends nothing priced.
 */
export function cheapestBorrowAprPct(state: BorrowSystemState, walletId: string, marketId: string): number | undefined {
  if (!state.markets[marketId]) return undefined
  const rates = selectBorrowableAssets(state, walletId, marketId)
    .map((asset) => asset.borrowApr)
    .filter((apr) => Number.isFinite(apr) && apr > 0)
  return rates.length ? Math.min(...rates) : undefined
}

/** Each account without debt gets its market's quoted borrow APR, for its card. */
function withQuotedRates(groups: BorrowSpokeGroup[], state: BorrowSystemState, walletId: string | null | undefined) {
  if (!walletId) return groups
  for (const group of groups) {
    for (const block of group.accounts) {
      if (block.debts.length === 0) block.quoteBorrowAprPct = cheapestBorrowAprPct(state, walletId, block.accountId)
    }
  }
  return groups
}

/** The wallet's Borrow accounts (`useWalletBorrowAccounts`, the reader the pickers share), grouped by Spoke. */
export function usePortfolioBorrow() {
  const { supplies, debts, session, walletId, loaded } = useWalletBorrowAccounts()
  const groups = useMemo(
    () =>
      withQuotedRates(
        groupBorrowAccountsBySpoke(supplies, debts, (id) => marketPlacement(session.state, id)),
        session.state,
        walletId,
      ),
    [debts, session.state, supplies, walletId],
  )
  return { groups, session, walletId, loaded }
}

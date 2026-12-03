"use client"

import { useMemo } from "react"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import { useWalletBorrowAccounts } from "@/app/lib/borrow-system/use-wallet-borrow-accounts"
import { groupBorrowAccountsBySpoke, type MarketPlacement } from "./borrow-groups"

/** The market's Spoke, the venue shown for it (the Spoke's name, else the DEX), its Hub and its DEX. */
export function marketPlacement(state: Pick<BorrowSystemState, "markets">, marketId: string): MarketPlacement | undefined {
  const market = state.markets[marketId]
  if (!market) return undefined
  return {
    spokeId: market.spokeId,
    venue: market.spokeName ?? market.display.venue,
    hub: market.hubLabel ?? (market.display.chain ? `${market.display.chain} Hub` : ""),
    dex: market.display.venue,
  }
}

/** The wallet's Borrow accounts (`useWalletBorrowAccounts`, the reader the pickers share), grouped by Spoke. */
export function usePortfolioBorrow() {
  const { supplies, debts, session, walletId, loaded } = useWalletBorrowAccounts()
  const groups = useMemo(
    () => groupBorrowAccountsBySpoke(supplies, debts, (id) => marketPlacement(session.state, id)),
    [debts, session.state, supplies],
  )
  return { groups, session, walletId, loaded }
}

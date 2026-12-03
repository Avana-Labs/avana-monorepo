"use client"

import { useMemo } from "react"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { grantHoldings, type GrantHoldings } from "./grant-progress"

/**
 * What the grant has put in the wallet so far, from the app's own wallet read (`useConvexProductWalletBalances`: the
 * chain, read again on every new block and once more when the grant lands). A null wallet reads nothing, so the card
 * asks the chain only after "Enter the testnet" is clicked. Undefined while the first read loads.
 */
export function useGrantHoldings(wallet: string | null): GrantHoldings | undefined {
  const balances = useConvexProductWalletBalances(wallet)
  return useMemo(() => (wallet ? grantHoldings(balances) : undefined), [balances, wallet])
}

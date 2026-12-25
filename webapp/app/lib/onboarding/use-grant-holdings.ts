"use client"

import { useMemo } from "react"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { grantHoldings, type GrantHoldings } from "./grant-progress"

export function useGrantHoldings(wallet: string | null): GrantHoldings | undefined {
  const balances = useConvexProductWalletBalances(wallet)
  return useMemo(() => (wallet ? grantHoldings(balances) : undefined), [balances, wallet])
}

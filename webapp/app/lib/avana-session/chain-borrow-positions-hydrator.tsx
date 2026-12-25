"use client"

import { useEffect } from "react"
import { setPledgeableLps } from "@/app/lib/borrow-system/chain-refs"
import { pledgeableFromWallet } from "@/app/lib/borrow-system/pledgeable-lps"
import { useChainBorrowPositions } from "@/app/lib/borrow-system/use-chain-borrow-positions"
import { useLendHubAssetRefs } from "@/app/lib/lend-system/chain-lend-refs"
import { useWalletLpPositions } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { useBorrowSessionContext } from "./avana-sessions-context"

export function ChainBorrowPositionsHydrator({ walletId }: { walletId: string }) {
  useChainBorrowPositions(walletId)
  useLendHubAssetRefs()
  const lps = useWalletLpPositions(walletId)
  const { hydrateWalletLpBalances } = useBorrowSessionContext()
  useEffect(() => {
    setPledgeableLps(walletId, lps ? pledgeableFromWallet(lps) : null)
    if (!lps) return
    const balances: Record<string, bigint> = {}
    for (const lp of lps) {
      if (!lp.market) continue
      const slug = lp.market.poolSlug
      balances[slug] = (balances[slug] ?? 0n) + lp.market.valueUsd6
    }
    hydrateWalletLpBalances(walletId, balances)
  }, [walletId, lps, hydrateWalletLpBalances])
  return null
}

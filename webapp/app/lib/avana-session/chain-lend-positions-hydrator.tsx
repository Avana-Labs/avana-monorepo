"use client"

import { useChainLendPositions } from "@/app/lib/lend-system/use-chain-lend-positions"

export function ChainLendPositionsHydrator({ walletId }: { walletId: string }) {
  useChainLendPositions(walletId)
  return null
}

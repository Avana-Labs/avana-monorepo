"use client"

import { useEffect, useSyncExternalStore } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { SWAP_CHAIN_ID } from "./catalog"
import { cowSupportsChain } from "./providers/cow-swap"

/**
 * What a swap needs from the swap chain's release manifest (`deployments.swapContractsOf`): the chain's tokens by
 * symbol, and the fee recipient that receives the swap's partner fee.
 */
export type SwapContracts = {
  chainId: number
  tokens: ReadonlyArray<{ symbol: string; address: string }>
  feeRecipient: string | null
}

let current: SwapContracts | null = null
const listeners = new Set<() => void>()

export function swapContracts(): SwapContracts | null {
  return current
}

export function setSwapContracts(next: SwapContracts | null) {
  current = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function SwapContractsQuery() {
  const contracts = useQuery(api.deployments.swapContractsOf, { chainId: SWAP_CHAIN_ID })
  useEffect(() => {
    if (contracts === undefined) return
    setSwapContracts(contracts ? { chainId: contracts.chainId, tokens: contracts.tokens, feeRecipient: contracts.feeRecipient } : null)
  }, [contracts])
  return null
}

/** Loads the swap chain's tokens and fee recipient from Convex, on a chain CoW Protocol serves. */
export function SwapContractsSync() {
  return hasConvexClient && cowSupportsChain(SWAP_CHAIN_ID) ? <SwapContractsQuery /> : null
}

/** The swap chain's tokens and fee recipient; null until loaded or on a chain with no swap. */
export function useSwapContracts(): SwapContracts | null {
  return useSyncExternalStore(subscribe, swapContracts, () => null)
}

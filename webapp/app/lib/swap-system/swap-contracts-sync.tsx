"use client"

import { useEffect, useSyncExternalStore } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { SWAP_CHAIN_ID } from "./catalog"
import { swapProviderFor } from "./providers"

/** A pool Avana deployed for swaps, as the manifest lists it (A11: Ethereum Sepolia's Uniswap swaps). */
export type ManifestSwapPool =
  | { venue: "uniswap-v4"; currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string }
  | { venue: "uniswap-v3"; token0: string; token1: string; fee: number }

/**
 * What a swap needs from the swap chain's release manifest (`deployments.swapContractsOf`): the chain's tokens by
 * symbol, and the fee recipient that receives the swap's front-end fee. A Uniswap swap (Ethereum Sepolia) also reads
 * each venue's router and quoter by their manifest names ("uniswap-v4": UniswapV4UniversalRouter and UniswapV4Quoter;
 * "uniswap-v3": UniswapV3QuoterV2), Permit2 and the pools; they are optional until every manifest serves them.
 */
export type SwapContracts = {
  chainId: number
  tokens: ReadonlyArray<{ symbol: string; address: string }>
  feeRecipient: string | null
  venues?: ReadonlyArray<{ venue: string; router: string; quoter: string }>
  /** Permit2 on the chain; the routers' Permit2 (`routerAddresses`) stands in while the query does not serve it. */
  permit2?: string | null
  /** The v3 QuoterV2 when the manifest names one without a v3 router (`venues` lists a venue only with both). */
  v3Quoter?: string | null
  pools?: ReadonlyArray<ManifestSwapPool>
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

/** The A11 fields `swapContractsOf` is to serve; read loosely, since a deployment may not serve them yet. */
type ServedSwapExtras = { permit2?: string | null; v3Quoter?: string | null; pools?: ManifestSwapPool[] }

function SwapContractsQuery() {
  const contracts = useQuery(api.deployments.swapContractsOf, { chainId: SWAP_CHAIN_ID })
  useEffect(() => {
    if (contracts === undefined) return
    if (!contracts) {
      setSwapContracts(null)
      return
    }
    const served = contracts as typeof contracts & ServedSwapExtras
    setSwapContracts({
      chainId: served.chainId,
      tokens: served.tokens,
      feeRecipient: served.feeRecipient,
      venues: served.venues ?? [],
      permit2: served.permit2 ?? null,
      v3Quoter: served.v3Quoter ?? null,
      pools: served.pools ?? [],
    })
  }, [contracts])
  return null
}

/** Loads the swap chain's swap contracts from Convex, on a chain with a swap provider (Uniswap or CoW). */
export function SwapContractsSync() {
  return hasConvexClient && swapProviderFor(SWAP_CHAIN_ID) !== null ? <SwapContractsQuery /> : null
}

/** The swap chain's swap contracts; null until loaded or on a chain with no swap. */
export function useSwapContracts(): SwapContracts | null {
  return useSyncExternalStore(subscribe, swapContracts, () => null)
}

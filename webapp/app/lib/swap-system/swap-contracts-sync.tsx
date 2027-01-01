"use client"

import { useEffect, useSyncExternalStore } from "react"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { SWAP_CHAIN_ID } from "./catalog"
import { swapProviderFor } from "./providers"

export type ManifestSwapPool =
  | { venue: "uniswap-v4"; currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string }
  | { venue: "uniswap-v3"; token0: string; token1: string; fee: number }

/**
 * What a swap needs from the swap chain's release manifest (`deployments.swapContractsOf`): the chain's tokens by
 * symbol, and the fee recipient that receives the swap's front-end fee. A Uniswap swap (Ethereum Sepolia) also reads
 * each venue's router and quoter (Convex reads the manifest's names, "uniswap-v4": UniversalRouter and UniswapV4Quoter),
 * Permit2, the v3 quoter and the pools; they are optional until every deployment row serves them.
 */
export type SwapContracts = {
  chainId: number
  tokens: ReadonlyArray<{ symbol: string; address: string }>
  feeRecipient: string | null
  venues?: ReadonlyArray<{ venue: string; router: string; quoter: string }>
  /** Permit2 on the chain; the routers' Permit2 (`routerAddresses`) stands in while the query does not serve it. */
  permit2?: string | null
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

type ServedSwapExtras = { permit2?: string | null; v3Quoter?: string | null; pools?: ManifestSwapPool[] }
type ServedSwapContracts = NonNullable<FunctionReturnType<typeof api.deployments.swapContractsOf>>

function fromServed(contracts: ServedSwapContracts): SwapContracts {
  const served = contracts as ServedSwapContracts & ServedSwapExtras
  return {
    chainId: served.chainId,
    tokens: served.tokens,
    feeRecipient: served.feeRecipient,
    venues: served.venues ?? [],
    permit2: served.permit2 ?? null,
    v3Quoter: served.v3Quoter ?? null,
    pools: served.pools ?? [],
  }
}

function SwapContractsQuery() {
  const contracts = useQuery(api.deployments.swapContractsOf, { chainId: SWAP_CHAIN_ID })
  useEffect(() => {
    if (contracts === undefined) return
    setSwapContracts(contracts ? fromServed(contracts) : null)
  }, [contracts])
  return null
}

let reading: Promise<void> | null = null

/**
 * Reads the swap chain's contracts once, without a Convex session: a guest's Home has none, so its token picker
 * listed every catalog token, ones the chain does not have among them. A session's own query replaces it.
 */
export function readSwapContractsOnce(): void {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL
  if (current || reading || !hasConvexClient || !url || swapProviderFor(SWAP_CHAIN_ID) === null) return
  reading = import("convex/browser")
    .then(({ ConvexHttpClient }) => new ConvexHttpClient(url).query(api.deployments.swapContractsOf, { chainId: SWAP_CHAIN_ID }))
    .then((served) => {
      if (served && !current) setSwapContracts(fromServed(served))
    })
    .catch(() => {
      reading = null
    })
}

/** Loads the swap chain's swap contracts from Convex, on a chain with a swap provider (Uniswap or CoW). */
export function SwapContractsSync() {
  return hasConvexClient && swapProviderFor(SWAP_CHAIN_ID) !== null ? <SwapContractsQuery /> : null
}

/** The swap chain's swap contracts; null until loaded or on a chain with no swap. */
export function useSwapContracts(): SwapContracts | null {
  return useSyncExternalStore(subscribe, swapContracts, () => null)
}

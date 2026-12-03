import { useSyncExternalStore } from "react"
import type { Address } from "viem"

/**
 * The Avana routers of a chain, as Convex serves them from the release manifest (`deployments.routers`). Every app
 * action that moves value is one call to one of them, its front-end fee inside the call (contracts/design/routers.md):
 * the borrow router for Borrow and Loop, the action router for Lend, Umbrella and swaps. Permit2 takes the wallet's
 * tokens for both.
 */
export type RouterAddresses = {
  chainId: number
  borrowRouter: Address
  actionRouter: Address
  permit2: Address
  /** The chain's Uniswap V4Quoter, which prices a GHO Loop's multi-hop legs; null when the manifest names none. */
  v4Quoter?: Address | null
}

/** Shown when the chain's manifest names no Avana routers yet. */
export const ROUTERS_UNAVAILABLE = "Avana's routers are not available on this network yet."

let current: readonly RouterAddresses[] = []
const listeners = new Set<() => void>()

/** Set by `RoutersSync` whenever Convex answers. */
export function setRouterAddresses(next: readonly RouterAddresses[]) {
  current = next
  for (const listener of listeners) listener()
}

/** The routers of `chainId`, or null before they load or on a chain whose manifest has none. */
export function routerAddresses(chainId: number): RouterAddresses | null {
  return current.find((entry) => entry.chainId === chainId) ?? null
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const snapshot = () => current
const EMPTY: readonly RouterAddresses[] = []

/** Every chain's routers, re-rendering when they load. */
export function useRouterAddresses(): readonly RouterAddresses[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY)
}

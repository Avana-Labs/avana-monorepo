"use client"

import { api } from "@/convex/_generated/api"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useNetworkMode } from "./client"
import { networkModeFor } from "./modes"

/**
 * How far the tab's chain runs ahead of the wall clock, ms (services/convex `deployments.clocks`). A local chain whose
 * time was advanced stamps its blocks in the future, so an age against the wall clock would always read "1s ago".
 * 0 in Sandbox, while loading, and on a live network. Call it under a Convex provider.
 */
export function useChainClockAheadMs(): number {
  const mode = useNetworkMode()
  const chainId = mode && mode !== "sandbox" ? networkModeFor(mode).chainId : undefined
  const clocks = useFastQuery(api.deployments.clocks, chainId === undefined ? "skip" : {})
  return clocks?.find((clock) => clock.chainId === chainId)?.aheadMs ?? 0
}

/** "Now" on the tab's chain, ms: the wall clock plus the chain's lead. Ages of indexed events are measured from it. */
export function useChainNowMs(): number {
  return Date.now() + useChainClockAheadMs()
}

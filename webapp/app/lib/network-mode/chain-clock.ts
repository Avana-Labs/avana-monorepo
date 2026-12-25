"use client"

import { api } from "@/convex/_generated/api"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useNetworkMode } from "./client"
import { networkModeFor } from "./modes"

export function useChainClockAheadMs(): number {
  const mode = useNetworkMode()
  const chainId = mode && mode !== "sandbox" ? networkModeFor(mode).chainId : undefined
  const clocks = useFastQuery(api.deployments.clocks, chainId === undefined ? "skip" : {})
  return clocks?.find((clock) => clock.chainId === chainId)?.aheadMs ?? 0
}

export function useChainNowMs(): number {
  return Date.now() + useChainClockAheadMs()
}

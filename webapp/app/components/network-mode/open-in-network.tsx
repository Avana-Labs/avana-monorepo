"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { beginNetworkSwitch, useNetworkMode } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"

/**
 * A market page asked for in a tab on another network: a Sepolia market's link opened in Sandbox, where every new
 * visitor starts. It showed "404, this page isn't available" for a market that exists. The tab moves to the market's
 * network and the same address is rendered again there. A market its own network does not have still gets the 404,
 * because the page only renders this for another network's address (`networkOfMissingMarket`).
 */
export function OpenInNetwork({ mode }: { mode: NetworkModeId }) {
  const router = useRouter()
  const current = useNetworkMode()
  useEffect(() => {
    if (!beginNetworkSwitch(mode, current)) return
    // The chain session tree, which a Sandbox page leaves out of its bundle.
    void import("@/app/components/chain-session-tree").catch(() => undefined)
    router.refresh()
  }, [current, mode, router])
  return <main aria-busy="true" data-testid="open-in-network" className="min-h-[calc(100dvh-12rem)] bg-background" />
}

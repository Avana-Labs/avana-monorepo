"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { beginNetworkSwitch, useNetworkMode } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"

/** A market its own network does not have still gets the 404, because the page only renders this for another network's address (`networkOfMissingMarket`). */
export function OpenInNetwork({ mode }: { mode: NetworkModeId }) {
  const router = useRouter()
  const current = useNetworkMode()
  useEffect(() => {
    if (!beginNetworkSwitch(mode, current)) return
    void import("@/app/components/chain-session-tree").catch(() => undefined)
    router.refresh()
  }, [current, mode, router])
  return <main aria-busy="true" data-testid="open-in-network" className="min-h-[calc(100dvh-12rem)] bg-background" />
}

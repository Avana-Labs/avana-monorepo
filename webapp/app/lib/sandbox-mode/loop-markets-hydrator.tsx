"use client"

import { startTransition, useEffect } from "react"
import { useQuery } from "@sandbox/app/lib/sandbox-runtime/react"
import { api } from "@sandbox/app/lib/sandbox-engine/_generated/api"
import { useLoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { sandboxLoopMarkets, type SandboxMultiplySnapshotRow } from "./loop-markets"

/** Fills the Loop session with the Sandbox's Multiply markets (the Sandbox side of LoopMarketsHydrator). */
export function SandboxLoopMarketsHydrator() {
  const { hydrateMarkets } = useLoopSessionContext()
  const rows = useQuery(api.markets.listMultiplyMarketSnapshots, {}) as SandboxMultiplySnapshotRow[] | undefined
  useEffect(() => {
    if (rows) startTransition(() => hydrateMarkets(sandboxLoopMarkets(rows)))
  }, [hydrateMarkets, rows])
  return null
}

"use client"

import { useMemo } from "react"
import { useQueries } from "convex/react"
import { api } from "@/convex/_generated/api"
import { usePublicRead } from "@/app/lib/convex/public-reads"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import type { MarketVisualsRow } from "./with-visuals"

const NO_ARGS = {}

/**
 * The list rows' icons (`markets.listMarketVisuals`), or undefined: from their CDN copy, and from Convex only when that
 * fails. A failed read (a deployment without the query yet) yields undefined instead of throwing, so the rows keep
 * whatever icons they carry.
 */
export function useMarketVisuals(enabled: boolean): MarketVisualsRow[] | undefined {
  const sandbox = useIsSandbox()
  const copy = usePublicRead("markets:listMarketVisuals", enabled && !sandbox ? NO_ARGS : null)
  const ask = enabled && (copy === null || copy.status === "failed")
  const queries: Parameters<typeof useQueries>[0] = useMemo(
    () => (ask ? { visuals: { query: api.markets.listMarketVisuals, args: {} } } : ({} as Parameters<typeof useQueries>[0])),
    [ask],
  )
  const result = useQueries(queries) as { visuals?: MarketVisualsRow[] | Error }
  if (copy?.status === "ready") return copy.value as MarketVisualsRow[]
  return result.visuals instanceof Error ? undefined : result.visuals
}

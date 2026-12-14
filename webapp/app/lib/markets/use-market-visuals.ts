"use client"

import { useMemo } from "react"
import { useQueries } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { MarketVisualsRow } from "./with-visuals"

/**
 * The list rows' icons (`markets.listMarketVisuals`), or undefined. A failed read (a deployment without the query yet)
 * yields undefined instead of throwing, so the rows keep whatever icons they carry.
 */
export function useMarketVisuals(enabled: boolean): MarketVisualsRow[] | undefined {
  const queries: Parameters<typeof useQueries>[0] = useMemo(
    () => (enabled ? { visuals: { query: api.markets.listMarketVisuals, args: {} } } : ({} as Parameters<typeof useQueries>[0])),
    [enabled],
  )
  const result = useQueries(queries) as { visuals?: MarketVisualsRow[] | Error }
  return result.visuals instanceof Error ? undefined : result.visuals
}

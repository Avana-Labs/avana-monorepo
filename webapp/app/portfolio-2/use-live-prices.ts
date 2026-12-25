"use client"

import { useContext, useEffect, useState } from "react"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { PriceStatusContext } from "@/app/lib/prices/token-prices-context"

/** How long the page waits for the live prices before it shows the server's: a failed prices read never blocks it. */
export const LIVE_PRICES_WAIT_MS = 6_000

/** Whether the page's prices are the live ones. Without a Convex client the seed is all there is; if the live read never answers, the seed stands after `LIVE_PRICES_WAIT_MS`. */
export function usePricesLive(): boolean {
  const status = useContext(PriceStatusContext)
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    if (!hasConvexClient || status !== undefined) return
    const timer = window.setTimeout(() => setWaited(true), LIVE_PRICES_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [status])
  return !hasConvexClient || status !== undefined || waited
}

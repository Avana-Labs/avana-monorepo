"use client"

import { useContext, useEffect, useState } from "react"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { PriceStatusContext } from "@/app/lib/prices/token-prices-context"

/** How long the page waits for the live prices before it shows the server's: a failed prices read never blocks it. */
export const LIVE_PRICES_WAIT_MS = 6_000

/**
 * Whether the page's prices are the live ones. Until the realtime prices answer, the price map is the server's seed
 * (fetched while the page was drawn), and in the Sandbox the engine's own prices differ from it: the Wallet tab read
 * $466,419 with a P/L of +$3,164 on the seed, then $463,263 and +$7.45 a moment later (AAVE $90.63, then $90.79). A
 * figure priced from the seed is provisional, so the Portfolio waits for this before it shows one. Without a Convex
 * client the seed is all there is; if the live read never answers, the seed stands after `LIVE_PRICES_WAIT_MS`.
 */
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

"use client"

import { useCallback } from "react"
import { useBandMarkets } from "@/app/portfolio-2/use-band-markets"

/**
 * A listed band market's range as the Portfolio rows name it ("Full range", "Custom range"), by the market's id; null
 * for a market that is not a band. The action cards and pickers read it too, so one pool reads alike everywhere.
 */
export function usePoolRangeKey(needed = true): (poolId: string) => "Full range" | "Custom range" | null {
  const bands = useBandMarkets(needed)
  return useCallback(
    (poolId: string) => {
      const doc = bands.find((band) => band.slug === poolId)
      return doc ? (doc.kind === "full-range" ? "Full range" : "Custom range") : null
    },
    [bands],
  )
}

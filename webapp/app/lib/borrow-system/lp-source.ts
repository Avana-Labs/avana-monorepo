"use client"

import { useEffect, useState } from "react"
import { useConvex } from "convex/react"
import { api } from "@/convex/_generated/api"
import { chainIds } from "@/app/lib/chains"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { venuePoolHref, type CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"

export const VENUE_POOLS_PAGES: Readonly<Record<string, string>> = {
  uniswap: "https://app.uniswap.org/explore/pools",
  curve: "https://www.curve.finance/dex/ethereum/pools/",
  aerodrome: "https://aerodrome.finance/liquidity",
  raydium: "https://raydium.io/liquidity-pools/",
  meteora: "https://app.meteora.ag/",
  orca: "https://www.orca.so/pools",
  pumpswap: "https://swap.pump.fun/",
}

export function venuePoolsPageHref(venueLabel: string | null | undefined): string | null {
  const label = venueLabel?.toLowerCase() ?? ""
  if (!label) return null
  return Object.entries(VENUE_POOLS_PAGES).find(([name]) => label.includes(name))?.[1] ?? null
}

const MAINNET_CHAIN_IDS: ReadonlySet<number> = new Set([1, 8453])

export function isTestNetwork(mode: NetworkModeId | null): boolean {
  if (mode === "sandbox") return false
  const ids: readonly (number | undefined)[] = mode ? [networkModeFor(mode).chainId] : Object.values(chainIds())
  return ids.some((id) => id === undefined || !MAINNET_CHAIN_IDS.has(id))
}

export function usePoolVenueHref(marketId: string, enabled: boolean): string | null {
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined
  const [venue, setVenue] = useState<{ marketId: string; href: string | null } | null>(null)

  useEffect(() => {
    if (!convex || !enabled || !marketId) return
    let cancelled = false
    convex
      .query(api.collateralMarkets.list, {})
      .then((rows) => {
        const doc = (rows as unknown as CollateralMarketDoc[]).find((row) => row.slug === marketId)
        if (!cancelled) setVenue({ marketId, href: doc ? venuePoolHref(doc.integrationKind, doc.chainId, doc.pool) : null })
      })
      .catch(() => {
        if (!cancelled) setVenue({ marketId, href: null })
      })
    return () => {
      cancelled = true
    }
  }, [convex, enabled, marketId])

  return enabled && venue?.marketId === marketId ? venue.href : null
}

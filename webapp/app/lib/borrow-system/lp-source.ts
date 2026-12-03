"use client"

import { useEffect, useState } from "react"
import { useConvex } from "convex/react"
import { api } from "@/convex/_generated/api"
import { chainIds } from "@/app/lib/chains"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { venuePoolHref, type CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"

/**
 * Where a wallet gets a pool's LP when it holds none: on a test network the faucet, whose grant includes LP; on mainnet
 * the pool's page on its venue, where liquidity is added. Sandbox shows the mainnet step, but a simulated pool has no
 * address, so it opens the venue's own pools page (`venuePoolsPageHref`).
 */

/**
 * Each venue's own pools page, where a user browses pools to add liquidity, keyed by a name the market's venue label
 * contains ("Uniswap", "Curve Stable LPs"). Balancer has none: its app stopped taking new liquidity on 30 Oct 2026
 * (BIP-928), so a Balancer pool gets no Add liquidity link.
 */
export const VENUE_POOLS_PAGES: Readonly<Record<string, string>> = {
  uniswap: "https://app.uniswap.org/explore/pools",
  curve: "https://www.curve.finance/dex/ethereum/pools/",
  aerodrome: "https://aerodrome.finance/liquidity",
  raydium: "https://raydium.io/liquidity-pools/",
  meteora: "https://app.meteora.ag/",
  orca: "https://www.orca.so/pools",
  pumpswap: "https://swap.pump.fun/",
}

/** The pools page of the venue a market's label names, or null for a venue without one. */
export function venuePoolsPageHref(venueLabel: string | null | undefined): string | null {
  const label = venueLabel?.toLowerCase() ?? ""
  if (!label) return null
  return Object.entries(VENUE_POOLS_PAGES).find(([name]) => label.includes(name))?.[1] ?? null
}

/** Ethereum's and Base's mainnet chain ids. Any other id a build gives its chains is a local or test network. */
const MAINNET_CHAIN_IDS: ReadonlySet<number> = new Set([1, 8453])

/**
 * Whether the page runs on a test network: a chain mode off mainnet (Anvil, Ethereum Sepolia and Base Sepolia today),
 * or, with network modes off, a build whose chains are not all mainnet's. Sandbox runs on no network, so it is not one.
 */
export function isTestNetwork(mode: NetworkModeId | null): boolean {
  if (mode === "sandbox") return false
  const ids: readonly (number | undefined)[] = mode ? [networkModeFor(mode).chainId] : Object.values(chainIds())
  return ids.some((id) => id === undefined || !MAINNET_CHAIN_IDS.has(id))
}

/**
 * The pool's page on its venue (Uniswap, Aerodrome), the link the Collateral bands section shows, from the market's
 * listing (`collateralMarkets.list`). Read once, and only while `enabled`. Null until it loads, outside a Convex
 * provider, for a market that is not listed, and where the venue has no page for the chain (a local or test chain).
 */
export function usePoolVenueHref(marketId: string, enabled: boolean): string | null {
  // Undefined outside a ConvexProvider: nothing to read from.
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
        // An unreadable listing leaves the card without the link; its status line still says what is missing.
        if (!cancelled) setVenue({ marketId, href: null })
      })
    return () => {
      cancelled = true
    }
  }, [convex, enabled, marketId])

  return enabled && venue?.marketId === marketId ? venue.href : null
}

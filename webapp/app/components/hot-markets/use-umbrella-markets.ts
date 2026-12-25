"use client"

import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { useEffect, useMemo, useState } from "react"
import { useOptionalAvanaSessions as useSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"

/** One Umbrella stake market as Hot markets ranks it: its reward APY and the USD value staked in it. */
export type UmbrellaMarketFigures = {
  id: string
  symbol: string
  apyPct: number
  tvlUsd: number
  active: boolean
  /** On a chain: the Hub asset the stake covers, so a Hub asset page can find its own cover. */
  chainId?: number
  hub?: string
  assetId?: number
}

const NONE: UmbrellaMarketFigures[] = []

/** Each chain's stake markets as this tab last read them. */
const lastChainMarkets = new Map<number, UmbrellaMarketFigures[]>()

/** The stake markets, and whether they are still being read (Hot markets holds its rows meanwhile). */
export type UmbrellaMarketsState = { markets: UmbrellaMarketFigures[]; loading: boolean }

/** Sandbox: the markets the Sandbox's Umbrella page lists (its session's order), from that session once it hydrated. */
function useSandboxUmbrellaMarkets(): UmbrellaMarketsState {
  const umbrella = useSandboxSessions()?.umbrella
  return useMemo(() => {
    const loading = umbrella != null && umbrella.isHydrated === false
    if (!umbrella?.markets) return { markets: NONE, loading }
    const markets = umbrella.markets as Record<string, { symbol: string; apy: number; totalStakedUsd: number } | undefined>
    const rows = umbrella.marketOrder.flatMap((id) => {
      const market = markets[id]
      return market
        ? [{ id, symbol: market.symbol, apyPct: aprToApyPct(market.apy), tvlUsd: market.totalStakedUsd, active: true }]
        : []
    })
    return { markets: rows, loading }
  }, [umbrella])
}

/**
 * A chain network: its Umbrella deployments' stake markets, read from the chain once per visit by a module loaded only
 * then (`umbrella-chain-markets.ts`), so a Sandbox page or a page without Umbrella never loads the reader.
 */
function useChainUmbrellaMarkets(chainId: number | null): UmbrellaMarketsState {
  // The read is kept with the chain it was made for, so a network switch never shows another network's markets.
  const [read, setRead] = useState<{ chainId: number; markets: UmbrellaMarketFigures[] } | null>(null)

  useEffect(() => {
    if (chainId === null) return
    let current = true
    void import("./umbrella-chain-markets")
      .then((module) => module.readUmbrellaChainMarkets(chainId))
      .then((markets) => {
        lastChainMarkets.set(chainId, markets)
        if (current) setRead({ chainId, markets })
      })
      // A failed read lists no stake market rather than holding the rows forever.
      .catch(() => {
        if (current) setRead({ chainId, markets: NONE })
      })
    return () => {
      current = false
    }
  }, [chainId])

  // Until this page's own read lands, the chain's markets as this tab last read them (a page opened earlier): the rows
  // that wait for them are drawn in the first frame.
  const shown = read !== null && read.chainId === chainId ? read.markets : chainId === null ? undefined : lastChainMarkets.get(chainId)
  return useMemo(
    () => ({ markets: shown ?? NONE, loading: chainId !== null && shown === undefined }),
    [chainId, shown],
  )
}

/** The Umbrella stake markets of the tab's network: the Sandbox's own, or the chain's deployments read live. */
export function useUmbrellaMarkets(): UmbrellaMarketsState {
  const mode = useNetworkMode()
  const sandbox = useSandboxUmbrellaMarkets()
  const chainId = mode && mode !== "sandbox" ? (networkModeFor(mode).chainId ?? null) : null
  const chain = useChainUmbrellaMarkets(chainId)
  return mode === "sandbox" ? sandbox : chain
}

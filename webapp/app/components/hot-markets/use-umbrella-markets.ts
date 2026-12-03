"use client"

import { useEffect, useMemo, useState } from "react"
import { useOptionalAvanaSessions as useSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"

/** One Umbrella stake market as Hot markets ranks it: its reward APR and the USD value staked in it. */
export type UmbrellaMarketFigures = { id: string; symbol: string; apyPct: number; tvlUsd: number; active: boolean }

const NONE: UmbrellaMarketFigures[] = []

/** Sandbox: the markets the Sandbox's Umbrella page lists (its session's order), from that session. */
function useSandboxUmbrellaMarkets(): UmbrellaMarketFigures[] {
  const umbrella = useSandboxSessions()?.umbrella
  return useMemo(() => {
    if (!umbrella?.markets) return NONE
    const markets = umbrella.markets as Record<string, { symbol: string; apy: number; totalStakedUsd: number } | undefined>
    return umbrella.marketOrder.flatMap((id) => {
      const market = markets[id]
      return market
        ? [{ id, symbol: market.symbol, apyPct: market.apy, tvlUsd: market.totalStakedUsd, active: true }]
        : []
    })
  }, [umbrella])
}

/**
 * A chain network: its Umbrella deployments' stake markets, read from the chain once per visit by a module loaded only
 * then (`umbrella-chain-markets.ts`), so a Sandbox page or a page without Umbrella never loads the reader.
 */
function useChainUmbrellaMarkets(chainId: number | null): UmbrellaMarketFigures[] {
  // The read is kept with the chain it was made for, so a network switch never shows another network's markets.
  const [read, setRead] = useState<{ chainId: number; markets: UmbrellaMarketFigures[] } | null>(null)

  useEffect(() => {
    if (chainId === null) return
    let current = true
    void import("./umbrella-chain-markets")
      .then((module) => module.readUmbrellaChainMarkets(chainId))
      .then((markets) => {
        if (current) setRead({ chainId, markets })
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [chainId])

  return read !== null && read.chainId === chainId ? read.markets : NONE
}

/** The Umbrella stake markets of the tab's network: the Sandbox's own, or the chain's deployments read live. */
export function useUmbrellaMarkets(): UmbrellaMarketFigures[] {
  const mode = useNetworkMode()
  const sandbox = useSandboxUmbrellaMarkets()
  const chainId = mode && mode !== "sandbox" ? (networkModeFor(mode).chainId ?? null) : null
  const chain = useChainUmbrellaMarkets(chainId)
  return mode === "sandbox" ? sandbox : chain
}

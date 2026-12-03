"use client"

import { useEffect, useMemo, useState } from "react"
import { useOptionalAvanaSessions as useSandboxSessions } from "@sandbox/app/lib/avana-session/avana-sessions-context"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor } from "@/app/lib/network-mode/modes"
import { umbrellaDeployments, type UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { umbrellaStakeUsd } from "./hot-markets-model"

/** One Umbrella stake market as Hot markets ranks it: its reward APR and the USD value staked in it. */
export type UmbrellaMarketFigures = { id: string; symbol: string; apyPct: number; tvlUsd: number; active: boolean }

const NONE: UmbrellaMarketFigures[] = []

/** The build's Umbrella deployments (the public records the Umbrella page reads); none when unset or invalid. */
function configuredDeployments(): UmbrellaDeployment[] {
  try {
    return umbrellaDeployments(process.env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS ?? "[]")
  } catch {
    return []
  }
}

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
 * A chain network: each stake token of the network's Umbrella deployments, read from the chain once per visit (the
 * Umbrella page's reader; its reads go out as one multicall per chain). A market whose read fails is left out.
 */
function useChainUmbrellaMarkets(chainId: number | null): UmbrellaMarketFigures[] {
  const groups = useMemo<[string, UmbrellaDeployment[]][]>(() => {
    if (chainId === null) return []
    // One market per stake token; several covered Spokes of one token are one market, as on the Umbrella page.
    const byStakeToken = new Map<string, UmbrellaDeployment[]>()
    for (const deployment of configuredDeployments()) {
      if (deployment.chainId !== chainId) continue
      const key = `${deployment.chainId}:${deployment.stakeToken.toLowerCase()}`
      byStakeToken.set(key, [...(byStakeToken.get(key) ?? []), deployment])
    }
    return [...byStakeToken]
  }, [chainId])
  // The read is kept with the groups it was made for, so a network switch never shows another network's markets.
  const [read, setRead] = useState<{ groups: typeof groups; markets: UmbrellaMarketFigures[] } | null>(null)

  useEffect(() => {
    if (groups.length === 0) return
    let current = true
    void import("@/app/lib/umbrella/chain")
      .then(async (chain) => {
        const results = await Promise.all(
          groups.map(async ([id, deployments]): Promise<UmbrellaMarketFigures[]> => {
            try {
              const market = await chain.readUmbrellaMarketGroup(deployments)
              return [
                {
                  id,
                  symbol: market.symbol,
                  // Rewards paid in another token than the staked one have no APR here: the market is left out.
                  apyPct: market.rewardApr ?? Number.NaN,
                  tvlUsd: umbrellaStakeUsd(market.staked, market.decimals, market.priceUsd8),
                  active: market.active,
                },
              ]
            } catch {
              return []
            }
          }),
        )
        if (current) setRead({ groups, markets: results.flat() })
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [groups])

  return read !== null && read.groups === groups ? read.markets : NONE
}

/** The Umbrella stake markets of the tab's network: the Sandbox's own, or the chain's deployments read live. */
export function useUmbrellaMarkets(): UmbrellaMarketFigures[] {
  const mode = useNetworkMode()
  const sandbox = useSandboxUmbrellaMarkets()
  const chainId = mode && mode !== "sandbox" ? (networkModeFor(mode).chainId ?? null) : null
  const chain = useChainUmbrellaMarkets(chainId)
  return mode === "sandbox" ? sandbox : chain
}

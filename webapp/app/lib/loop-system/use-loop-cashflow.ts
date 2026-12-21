"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useConvex } from "convex/react"
import { api } from "@/convex/_generated/api"
import { useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { onActionMined } from "@/app/lib/chain/shared-reads"
import { usePriceFor } from "@/app/lib/prices/token-prices-context"
import { loopPositionCashflowUsd, type LoopPositionView } from "./data"
import type { LoopMarket, LoopPosition, LoopPositionCashflow } from "./types"

/**
 * One position's cash flow: the chain reads (current debt, claimable fees) go to `loop.position` as `live`, which
 * returns swap fees earned, verified donations, borrow interest and the loops' one-time costs; valued here at the live
 * token prices. Null until it loads, without a Convex client or a session, or when the reads fail; read once per
 * position and again after an action, so a new price only values it again.
 */
export function useLoopPositionCashflow(market: LoopMarket | null, position: LoopPosition | null) {
  // Undefined outside a ConvexProvider (guest detail pages): no read.
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined
  const session = useLoopSessionContextOptional()
  const priceFor = usePriceFor()
  const [view, setView] = useState<{ key: string; view: LoopPositionView } | null>(null)
  const [mined, setMined] = useState(0)
  useEffect(() => onActionMined(() => setMined((count) => count + 1)), [])
  const latest = useRef({ market, position })
  latest.current = { market, position }
  const key = market && position ? `${market.id}:${position.id}:${position.liquidity}` : null
  const readLive = session?.readLive
  const token0Price = market ? (priceFor(market.token0.symbol) ?? null) : null
  const token1Price = market ? (priceFor(market.token1.symbol) ?? null) : null
  const ethPrice = priceFor("ETH") ?? null

  useEffect(() => {
    const { market, position } = latest.current
    if (!convex || !readLive || !key || !market || !position) return
    let cancelled = false
    void (async () => {
      try {
        const reads = await readLive(market, position)
        if (!reads || cancelled) return
        const view = await convex.query(api.loop.position, {
          chainId: market.chainId,
          lpVault: reads.lpVault,
          positionKey: position.positionKey,
          live: reads.live,
        })
        if (!cancelled && view) setView({ key, view })
      } catch {
        // The figures stay unknown; nothing else on the page depends on them.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [convex, key, mined, readLive])

  return useMemo<LoopPositionCashflow | null>(
    () =>
      market && view && view.key === key
        ? loopPositionCashflowUsd(view.view, market, { token0: token0Price, token1: token1Price, eth: ethPrice })
        : null,
    [ethPrice, key, market, token0Price, token1Price, view],
  )
}

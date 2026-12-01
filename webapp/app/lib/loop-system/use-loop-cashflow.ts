"use client"

import { useEffect, useState } from "react"
import { useConvex } from "convex/react"
import { api } from "@/convex/_generated/api"
import { useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { usePriceFor } from "@/app/lib/prices/token-prices-context"
import { loopPositionCashflowUsd } from "./data"
import type { LoopMarket, LoopPosition, LoopPositionCashflow } from "./types"

/**
 * One position's cash flow: the chain reads (current debt, claimable fees) go to `loop.position` as `live`, which
 * returns swap fees earned, verified donations, borrow interest and the loops' one-time costs; valued here at the live
 * token prices. Null until it loads, without a Convex client or a session, or when the reads fail; a one-shot read,
 * so a failure never breaks the page.
 */
export function useLoopPositionCashflow(market: LoopMarket | null, position: LoopPosition | null) {
  // Undefined outside a ConvexProvider (guest detail pages): no read.
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined
  const session = useLoopSessionContextOptional()
  const priceFor = usePriceFor()
  const [cashflow, setCashflow] = useState<LoopPositionCashflow | null>(null)
  const readLive = session?.readLive
  const token0Price = market ? (priceFor(market.token0.symbol) ?? null) : null
  const token1Price = market ? (priceFor(market.token1.symbol) ?? null) : null
  const ethPrice = priceFor("ETH") ?? null

  useEffect(() => {
    setCashflow(null)
    if (!convex || !readLive || !market || !position) return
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
        if (cancelled || !view) return
        setCashflow(loopPositionCashflowUsd(view, market, { token0: token0Price, token1: token1Price, eth: ethPrice }))
      } catch {
        if (!cancelled) setCashflow(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [convex, ethPrice, market, position, readLive, token0Price, token1Price])

  return cashflow
}

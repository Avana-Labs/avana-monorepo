"use client"

import { Component, useEffect, type ReactNode } from "react"
import { api } from "@/convex/_generated/api"
import { loopMarketsFromRows } from "@/app/lib/loop-system/data"
import { useBorrowSessionContext, useLoopSessionContext } from "./avana-sessions-context"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

function LoopMarketsSubscription() {
  const { hydrateMarkets } = useLoopSessionContext()
  // A Loop market is a Borrow LP market × a debt reserve: its debt figures are the Borrow session's.
  const { getBorrowableAssetsForMarket } = useBorrowSessionContext()
  const rows = useFastQuery(api.loop.markets, {})
  useEffect(() => {
    if (rows) hydrateMarkets(loopMarketsFromRows(rows, (slug) => ({ assets: getBorrowableAssetsForMarket(slug) })))
  }, [getBorrowableAssetsForMarket, hydrateMarkets, rows])
  return null
}

/** A failing subscription leaves the Loop pages on their empty state instead of breaking them. */
class LoopMarketsBoundary extends Component<{ children: ReactNode; onFailed: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onFailed()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

/**
 * Fills the Loop session with the Loop markets (`loop.markets`). The wallet's loops come from the chain alone: the index
 * trails it by the blocks a chain takes to finalize. Renders nothing.
 */
export function LoopMarketsHydrator() {
  const { hydrateMarkets } = useLoopSessionContext()
  return (
    <LoopMarketsBoundary onFailed={() => hydrateMarkets([])}>
      <LoopMarketsSubscription />
    </LoopMarketsBoundary>
  )
}

"use client"

import { Component, useEffect, type ReactNode } from "react"
import { useQuery } from "convex/react"
import { isAddress } from "viem"
import { api } from "@/convex/_generated/api"
import { loopMarketsFromRows } from "@/app/lib/loop-system/data"
import { useBorrowSessionContext, useLoopSessionContext } from "./avana-sessions-context"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"

function LoopMarketsSubscription({ walletId }: { walletId: string }) {
  const { hydrateMarkets, hydratePositionRefs } = useLoopSessionContext()
  // A Loop market is a Borrow LP market × a debt reserve: its debt figures are the Borrow session's.
  const { getBorrowableAssetsForMarket } = useBorrowSessionContext()
  const rows = useFastQuery(api.loop.markets, {})
  const refs = useQuery(api.loop.positionsForWallet, isAddress(walletId) ? { wallet: walletId } : "skip")
  useEffect(() => {
    if (rows) hydrateMarkets(loopMarketsFromRows(rows, (slug) => ({ assets: getBorrowableAssetsForMarket(slug) })))
  }, [getBorrowableAssetsForMarket, hydrateMarkets, rows])
  useEffect(() => {
    if (refs) hydratePositionRefs(refs)
  }, [hydratePositionRefs, refs])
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
 * Fills the Loop session from services/convex: the Loop markets (`loop.markets`) and the wallet's NFTs in them
 * (`loop.positionsForWallet`). Renders nothing.
 */
export function LoopMarketsHydrator({ walletId }: { walletId: string }) {
  const { hydrateMarkets } = useLoopSessionContext()
  return (
    <LoopMarketsBoundary onFailed={() => hydrateMarkets([])}>
      <LoopMarketsSubscription walletId={walletId} />
    </LoopMarketsBoundary>
  )
}

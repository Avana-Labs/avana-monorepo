"use client"

import { useMemo } from "react"
import { useDashboardBorrowLive } from "@/app/dashboard/use-dashboard-borrow-live"
import { useAvanaIdentity, useBorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { buildPortfolioBorrowData } from "@/app/lib/borrow-system/read-model"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import { useHasMounted } from "@/app/lib/ui/use-has-mounted"
import { groupBorrowAccountsBySpoke, type MarketPlacement } from "./borrow-groups"

/** The market's Spoke, the venue shown for it (the Spoke's name, else the DEX), its Hub and its DEX. */
export function marketPlacement(state: Pick<BorrowSystemState, "markets">, marketId: string): MarketPlacement | undefined {
  const market = state.markets[marketId]
  if (!market) return undefined
  return {
    spokeId: market.spokeId,
    venue: market.spokeName ?? market.display.venue,
    hub: market.hubLabel ?? (market.display.chain ? `${market.display.chain} Hub` : ""),
    dex: market.display.venue,
  }
}

/**
 * The borrow accounts, as the current Portfolio reads them (the live session once the wallet's account is in it,
 * else the read adapter), grouped by Spoke.
 */
export function usePortfolioBorrow() {
  const hasMounted = useHasMounted()
  const { walletId } = useAvanaIdentity()
  const session = useBorrowSessionContext()
  const adapterData = useDashboardBorrowLive(walletId, session)
  const sessionData = useMemo(() => {
    if (!hasMounted || !walletId || !session.state.accounts[walletId]) return null
    return buildPortfolioBorrowData(session.state, walletId)
  }, [hasMounted, session.state, walletId])
  const data = hasMounted ? (sessionData ?? adapterData) : null
  const supplies = (data?.collateralPositions ?? []) as SupplyRowContext[]
  const debts = (data?.debtPositions ?? []) as DebtRowContext[]
  const groups = useMemo(
    () => groupBorrowAccountsBySpoke(supplies, debts, (id) => marketPlacement(session.state, id)),
    [debts, session.state, supplies],
  )
  return { groups, session, walletId, loaded: Boolean(data) }
}

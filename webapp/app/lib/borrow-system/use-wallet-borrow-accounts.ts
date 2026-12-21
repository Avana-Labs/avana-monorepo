"use client"

import { useMemo } from "react"
import { useDashboardBorrowLive } from "@/app/dashboard/use-dashboard-borrow-live"
import { useAvanaIdentity, useBorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { buildPortfolioBorrowData } from "@/app/lib/borrow-system/read-model"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import { useHasMounted } from "@/app/lib/ui/use-has-mounted"

const NO_SUPPLIES: SupplyRowContext[] = []
const NO_DEBTS: DebtRowContext[] = []

/**
 * The wallet's Borrow accounts as Portfolio reads them: the live session once the wallet's account is in it (Sandbox
 * and chain alike), else the session's read adapter. Portfolio's Borrow tab and every collateral or position picker
 * read this one hook, so a picker lists the accounts Portfolio shows, with the same values and health factors.
 */
export function useWalletBorrowAccounts() {
  const hasMounted = useHasMounted()
  const { walletId } = useAvanaIdentity()
  const session = useBorrowSessionContext()
  const hasAccount = Boolean(walletId && session.state.accounts[walletId])
  // The adapter is read only while the session has no account for the wallet.
  const adapterData = useDashboardBorrowLive(walletId, !hasAccount && session.readAdapter ? session : null)
  const sessionData = useMemo(() => {
    if (!hasMounted || !hasAccount) return null
    return buildPortfolioBorrowData(session.state, walletId)
  }, [hasAccount, hasMounted, session.state, walletId])
  const data = hasMounted ? (sessionData ?? adapterData) : null
  const supplies = (data?.collateralPositions as SupplyRowContext[] | undefined) ?? NO_SUPPLIES
  const debts = (data?.debtPositions as DebtRowContext[] | undefined) ?? NO_DEBTS
  // Loaded once the session has the wallet's positions too: before Sandbox hydrates, the read adapter answers with no
  // accounts, and the tab flashed "No borrow accounts yet" over a wallet that has them (21 Dec).
  return { supplies, debts, session, walletId, loaded: Boolean(data) && session.positionsLoaded !== false }
}

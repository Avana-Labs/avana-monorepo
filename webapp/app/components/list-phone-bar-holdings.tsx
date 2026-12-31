"use client"

import { useMemo } from "react"
import { buildDashboardLoopRows } from "@/app/dashboard/dashboard-loop-tab"
import { claimSelectItemsForWallet } from "@/app/lib/action-system/resolve-borrow-context"
import { useLoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useWalletBorrowAccounts } from "@/app/lib/borrow-system/use-wallet-borrow-accounts"
import { useUnpledgedPools } from "@/app/portfolio-2/unpledged-pools"
import { listPhoneBar, ListPhoneBarView, NOTHING_HELD, type ListPhoneBarPage } from "./list-phone-bar"

/** The list page's bar from the wallet's own positions, read as Portfolio reads them. */
export function HeldListPhoneBar({ page }: { page: ListPhoneBarPage }) {
  return page === "borrow" ? <BorrowHeldBar /> : <LoopHeldBar />
}

function BorrowHeldBar() {
  const { supplies, debts, session, walletId } = useWalletBorrowAccounts()
  const unpledged = useUnpledgedPools(walletId)
  const held = useMemo(
    () => ({
      ...NOTHING_HELD,
      // As the Remove and Collect pickers count a pledge: one whose price cannot be read still holds collateral.
      pledged: supplies.some((supply) => supply.priceUnavailable || supply.pool.collateralUsd > 0),
      walletLp: unpledged.pools.length > 0,
      debt: debts.some((debt) => debt.borrowedUsd > 0),
      fees: claimSelectItemsForWallet(session, walletId).length > 0,
    }),
    [debts, session, supplies, unpledged.pools.length, walletId],
  )
  return <ListPhoneBarView page="borrow" bar={listPhoneBar("borrow", held)} />
}

function LoopHeldBar() {
  const { positions, markets } = useLoopSessionContext()
  const leverage = useMemo(() => buildDashboardLoopRows(positions, markets).length > 0, [markets, positions])
  return <ListPhoneBarView page="loop" bar={listPhoneBar("loop", { ...NOTHING_HELD, leverage })} />
}

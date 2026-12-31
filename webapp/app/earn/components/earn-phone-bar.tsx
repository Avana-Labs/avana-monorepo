"use client"

import { useContext, useMemo } from "react"
import { MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { PhoneActionPair, type PhoneAction } from "@/app/components/phone-action-pair"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { AvanaIdentityContext, useLendSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"

/**
 * Earn's one pinned phone bar, as the Borrow and Leverage lists': Deposit first, then what the wallet can do with
 * what it holds. No market is named for Withdraw, so its page opens on the picker of what is held.
 */
export function earnPhoneBar(depositHref: string, holdsDeposits: boolean): { main: PhoneAction; more: PhoneAction[] } {
  return {
    main: { key: "deposit", label: "Deposit", href: depositHref },
    more: holdsDeposits ? [{ key: "withdraw", label: "Withdraw", href: actionPagePath("lend", "withdraw") }] : [],
  }
}

/** Whether the wallet holds an Earn deposit, as the Withdraw picker counts one; a guest's page has no session and holds none. */
function useHoldsDeposits(): boolean {
  const session = useLendSessionContextOptional()
  const walletId = useContext(AvanaIdentityContext)?.walletId
  const positions = session?.state.positions
  return useMemo(
    () =>
      Boolean(walletId && positions) &&
      Object.values(positions!).some(
        (position) => position.walletId === walletId && position.status === "active" && position.currentSuppliedAmount > 0,
      ),
    [positions, walletId],
  )
}

export function EarnPhoneBar({ depositHref }: { depositHref: string }) {
  const bar = earnPhoneBar(depositHref, useHoldsDeposits())
  return (
    <MobileDetailActionBar className={bar.more.length > 0 ? "grid grid-cols-2 gap-3" : "grid grid-cols-1"}>
      <PhoneActionPair main={bar.main} more={bar.more} />
    </MobileDetailActionBar>
  )
}

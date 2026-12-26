"use client"

import { useMemo, type ReactNode } from "react"
import { useBorrowSession } from "@/app/lib/borrow-system/use-borrow-session"
import { useLendSession } from "@/app/lib/lend-system/use-lend-session"
import { useLoopSession } from "@/app/lib/loop-system/use-loop-session"
import { useSwapSession } from "@/app/lib/swap-system/use-swap-session"
import { setActionLinkScope } from "@/app/lib/action-system/action-links"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { useAvanaSession } from "./use-avana-session"
import {
  AvanaIdentityContext,
  AvanaSessionsContext,
  BorrowSessionContext,
  LendSessionContext,
  LoopSessionContext,
  SwapSessionContext,
} from "./avana-sessions-context"
import type { AvanaIdentity, AvanaSessions } from "./avana-sessions-provider"

/** Mounts the per-wallet Borrow, Lend, Swap and Loop state. Markets are filled from services/convex by `ConvexMarketSnapshotHydrators`; wallet positions and balances stay empty until the chain reads are wired. */
export function AvanaSessionsProvider({ walletId, children }: { walletId?: string; children: ReactNode }) {
  const avana = useAvanaSession(walletId)
  const mode = useNetworkMode()
  // Before the pages under it write their action links: each link is this network's and this wallet's.
  setActionLinkScope(`${mode ?? ""}:${avana.walletId.toLowerCase()}`)
  const borrow = useBorrowSession({ walletId: avana.walletId })
  const lend = useLendSession({ walletId: avana.walletId })
  const swap = useSwapSession({ walletId: avana.walletId })
  const loop = useLoopSession({ walletId: avana.walletId })

  const value = useMemo<AvanaSessions>(
    () => ({ walletId: avana.walletId, walletAddress: avana.walletAddress, borrow, lend, swap, loop }),
    [avana.walletId, avana.walletAddress, borrow, lend, swap, loop],
  )
  const identity = useMemo<AvanaIdentity>(
    () => ({ walletId: avana.walletId, walletAddress: avana.walletAddress }),
    [avana.walletId, avana.walletAddress],
  )

  return (
    <AvanaSessionsContext.Provider value={value}>
      <AvanaIdentityContext.Provider value={identity}>
        <BorrowSessionContext.Provider value={borrow}>
          <LendSessionContext.Provider value={lend}>
            <SwapSessionContext.Provider value={swap}>
              <LoopSessionContext.Provider value={loop}>{children}</LoopSessionContext.Provider>
            </SwapSessionContext.Provider>
          </LendSessionContext.Provider>
        </BorrowSessionContext.Provider>
      </AvanaIdentityContext.Provider>
    </AvanaSessionsContext.Provider>
  )
}

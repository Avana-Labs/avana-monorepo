// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { ReactNode } from "react"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import { TransactAccessContext } from "@/app/lib/transact-access"

/**
 * Renders `node` as a connected wallet sees it, so the market tables keep their Wallet balance and Your deposit
 * columns (useWalletConnected); `connected: false` renders it as a guest, with those columns gone.
 */
export function asViewer(node: ReactNode, connected = true) {
  if (!connected) return node
  return (
    <TransactAccessContext.Provider value="ready">
      <AvanaIdentityContext.Provider value={{ walletId: "w1", walletAddress: "0x1" }}>{node}</AvanaIdentityContext.Provider>
    </TransactAccessContext.Provider>
  )
}

"use client"

import { useIsSandbox } from "@/app/lib/network-mode/client"
import { ChainTransactionClient } from "./chain-transaction-client"
import { SyntheticTransactionClient } from "./synthetic-transaction-client"

/** One receipt route for every mode: Sandbox reads the tab's Sandbox engine, a chain mode reads the network. */
export function TransactionReceiptPage({ hash }: { hash: string }) {
  return useIsSandbox() ? <SyntheticTransactionClient hash={hash} /> : <ChainTransactionClient hash={hash} />
}

"use client"

import { useIsSandbox } from "@/app/lib/network-mode/client"
import { ChainTransactionClient } from "./chain-transaction-client"
import { SyntheticTransactionClient } from "./synthetic-transaction-client"

export function TransactionReceiptPage({ hash }: { hash: string }) {
  return useIsSandbox() ? <SyntheticTransactionClient hash={hash} /> : <ChainTransactionClient hash={hash} />
}

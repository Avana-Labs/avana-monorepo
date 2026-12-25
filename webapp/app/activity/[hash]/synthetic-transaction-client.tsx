"use client"

import { useEffect, useState } from "react"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"
import { ActionStatusLine } from "@/app/components/action-page/action-status-line"
import { TransactionReceipt } from "@/app/components/action-page/transaction-receipt"
import { ReceiptPageLayout, withReceiptDate } from "./receipt-page-layout"
import { ReceiptSkeleton } from "./receipt-skeleton"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { useRememberedReceipt } from "@/app/lib/activity/receipt-snapshots"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import {
  storedReceiptData,
  swapTransactionToReceiptData,
  type SandboxReceiptRow,
} from "@/app/lib/transactions/stored-receipt-view"

const transactionByHashRef = makeFunctionReference<"query">("sandbox/transactions:getTransactionByHash")
/** How long the Sandbox engine may take to answer before the page says it is not answering. */
export const SANDBOX_RECEIPT_TIMEOUT_MS = 8_000

export function SyntheticTransactionClient({ hash }: { hash: string }) {
  const { t } = useTranslation()
  const sandbox = useIsSandbox()
  const swap = useSwapSessionContext()
  const priceOf = useCanonicalPriceFor()
  const remembered = useRememberedReceipt(hash)
  const receipt = useQuery(transactionByHashRef, sandbox && !remembered ? { wallet: SANDBOX_WALLET_ADDRESS, hash } : "skip") as
    SandboxReceiptRow | null | undefined
  const swapTransaction = swap.transactionHistory.find(
    (transaction) =>
      transaction.id === hash ||
      transaction.swapTransactionHash === hash ||
      transaction.approvalTransactionHash === hash,
  )

  const [timedOut, setTimedOut] = useState(false)
  useEffect(() => {
    if (!sandbox || remembered || receipt !== undefined) return
    const timer = setTimeout(() => setTimedOut(true), SANDBOX_RECEIPT_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [receipt, remembered, sandbox])

  return (
    <ReceiptPageLayout>
      {sandbox && remembered ? (
        <TransactionReceipt data={withReceiptDate(remembered)} />
      ) : swapTransaction ? (
        <TransactionReceipt data={withReceiptDate(swapTransactionToReceiptData(swapTransaction))} />
      ) : !sandbox || receipt === null ? (
        <ActionStatusLine>{t(STATUS_LINES.receiptNotFound)}</ActionStatusLine>
      ) : receipt === undefined ? (
        timedOut ? (
          <ActionStatusLine>{t(STATUS_LINES.receiptNoResponse)}</ActionStatusLine>
        ) : (
          <ReceiptSkeleton />
        )
      ) : (
        <TransactionReceipt data={withReceiptDate(storedReceiptData(receipt, priceOf))} />
      )}
    </ReceiptPageLayout>
  )
}

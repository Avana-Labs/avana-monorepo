"use client"

import { useCallback, useEffect, useState } from "react"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"
import { ActionStatusLine } from "@/app/components/action-page/action-status-line"
import { TransactionReceipt } from "@/app/components/action-page/transaction-receipt"
import { ReceiptPageLayout, withReceiptDate } from "./receipt-page-layout"
import { ReceiptSkeleton } from "./receipt-skeleton"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { useRememberedReceipt } from "@/app/lib/activity/receipt-snapshots"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useLoopSessionContextOptional, useSwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import {
  storedReceiptData,
  swapTransactionToReceiptData,
  type SandboxReceiptRow,
} from "@/app/lib/transactions/stored-receipt-view"

/** One stored Sandbox transaction, answered in this tab by the Sandbox engine. */
const transactionByHashRef = makeFunctionReference<"query">("sandbox/transactions:getTransactionByHash")
/** How long the Sandbox engine may take to answer before the page says it is not answering. */
export const SANDBOX_RECEIPT_TIMEOUT_MS = 8_000

/**
 * The receipt of a simulated Sandbox transaction, in the one receipt every action ends on: the receipt the action
 * showed when this browser kept it, else the same layout rebuilt from the Sandbox engine running in this tab (or the
 * swap session's own record). Outside Sandbox there is no simulated transaction to show; the page renders the chain
 * receipt there instead (`ChainTransactionClient`).
 */
export function SyntheticTransactionClient({ hash }: { hash: string }) {
  const { t } = useTranslation()
  const sandbox = useIsSandbox()
  const swap = useSwapSessionContext()
  const priceOf = useCanonicalPriceFor()
  const remembered = useRememberedReceipt(hash)
  // A starter loop's row stored no leverage: its receipt reads the leverage its position runs at.
  const loop = useLoopSessionContextOptional()
  const loopLeverageOf = useCallback(
    (slug: string) => {
      const poolSlug = loop?.markets.find((market) => market.id === slug || market.poolSlug === slug)?.poolSlug ?? slug
      return loop?.positions.find((position) => position.marketSlug === poolSlug || position.marketSlug === slug)?.leverage
    },
    [loop?.markets, loop?.positions],
  )
  const receipt = useQuery(transactionByHashRef, sandbox && !remembered ? { wallet: SANDBOX_WALLET_ADDRESS, hash } : "skip") as
    SandboxReceiptRow | null | undefined
  const swapTransaction = swap.transactionHistory.find(
    (transaction) =>
      transaction.id === hash ||
      transaction.swapTransactionHash === hash ||
      transaction.approvalTransactionHash === hash,
  )

  // When the engine cannot answer, the query stays `undefined`: time out so the user gets a status line instead of
  // an empty card under the title. The lines are the chain receipt's, so both modes read the same.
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
        <TransactionReceipt data={withReceiptDate(storedReceiptData(receipt, priceOf, { loopLeverageOf }))} />
      )}
    </ReceiptPageLayout>
  )
}

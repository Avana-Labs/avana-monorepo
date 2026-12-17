"use client"

import { useEffect, useState } from "react"
import { useQuery } from "convex/react"
import { makeFunctionReference } from "convex/server"
import { ActionStatusLine } from "@/app/components/action-page/action-status-line"
import { activityKindLabelKey } from "@/app/components/detail-transaction-table/kind-configs"
import { TransactionReceipt, type TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"
import { ReceiptPageLayout } from "./receipt-page-layout"
import { ReceiptSkeleton } from "./receipt-skeleton"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { syntheticBlockFromTime, syntheticNetworkFeeUsdFromHash } from "@/app/lib/action-system/synthetic-receipt"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { formatTokenAmount } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useSwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { getSwapAsset } from "@/app/lib/swap-system/catalog"
import type { SwapTransactionRecord } from "@/app/lib/swap-system/quote-types"

/** One stored Sandbox transaction, answered in this tab by the Sandbox engine. */
const transactionByHashRef = makeFunctionReference<"query">("sandbox/transactions:getTransactionByHash")
/** How long the Sandbox engine may take to answer before the page says it is not answering. */
export const SANDBOX_RECEIPT_TIMEOUT_MS = 8_000

/** A stored Sandbox transaction as the engine returns it. */
export type SandboxReceiptRow = {
  at: number
  syntheticTxHash: string
  amountUsd: number
  product?: string
  kind?: string
  status?: string
  marketSlug?: string | null
  assetId?: string | null
  swapInputSymbol?: string
  swapOutputSymbol?: string
  swapInputAmount?: number
  swapOutputAmount?: number
  swapProvider?: string
  swapQuoteId?: string
  swapNetworkFeeUsd?: number
  swapMinOutputAmount?: number
  swapPriceImpactPct?: number
  swapSlippageBps?: number
}

const KIND_VERB: Record<string, string> = {
  borrow: "Borrow",
  deposit: "Deposit",
  withdraw: "Withdraw",
  repay: "Repay",
  claim: "Claim",
  multiply: "Loop",
  deleverage: "Deleverage",
  liquidate: "Liquidate",
}

function prettyKind(kind: string) {
  return KIND_VERB[kind] ?? `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`
}

/**
 * The verb a stored transaction's receipt names it by. Borrow's fee claim, Umbrella's reward claim and the Rewards
 * redemption are all stored as "claim"; the fee claim reads "Collect fees", as the wallet's Activity names it
 * (`activityKindLabelKey`), and the others keep "Claim" (empty-states spec, decision 10).
 */
function receiptVerb(kind: string, product: string | undefined) {
  return activityKindLabelKey(kind, product) === "collectFees" ? "Collect fees" : prettyKind(kind)
}

/** The front-end fee action of a stored transaction (a Sandbox Multiply is a Loop). */
function feeAction(kind: string | undefined) {
  return kind === "multiply" ? "loop" : (kind ?? "")
}

export function inferLegacyDebtAssetId(receipt: { product?: string; kind?: string; marketSlug?: string | null }) {
  if (receipt.product !== "borrow" || (receipt.kind !== "borrow" && receipt.kind !== "repay")) return undefined
  const token = receipt.marketSlug?.split("-").at(-1)?.trim()
  return token || undefined
}

/**
 * Shared swap-receipt builder so the in-session record and the stored row render an identical breakdown.
 * `succeeded` picks the summary line; optional economics are shown only when present (a failed swap has no
 * meaningful min-received / impact).
 */
function buildSwapReceiptData(input: {
  inputSymbol: string
  outputSymbol: string
  inputAmount: number
  outputAmount: number
  amountUsd: number
  hash: string
  dateMs: number
  succeeded: boolean
  failureReason?: string
  provider?: string | null
  networkFeeUsd?: number
  minOutputAmount?: number
  priceImpactPct?: number
  slippageBps?: number
  quoteId?: string
}): TransactionReceiptData {
  const metrics: NonNullable<TransactionReceiptData["metrics"]> = []
  if (input.minOutputAmount !== undefined) {
    metrics.push({
      id: "minimum-received",
      label: "Minimum received",
      value: `${formatTokenAmount(input.minOutputAmount, input.outputSymbol)}`,
    })
  }
  if (input.priceImpactPct !== undefined) {
    metrics.push({ id: "price-impact", label: "Price impact", value: `${input.priceImpactPct.toFixed(2)}%` })
  }
  if (input.slippageBps !== undefined) {
    metrics.push({ id: "slippage", label: "Max slippage", value: `${(input.slippageBps / 100).toFixed(2)}%` })
  }
  return {
    title: `Swap ${input.inputSymbol} for ${input.outputSymbol}`,
    description: input.succeeded
      ? `${formatTokenAmount(input.inputAmount, input.inputSymbol)} swapped for ${formatTokenAmount(input.outputAmount, input.outputSymbol)}.`
      : (input.failureReason ?? "Swap did not complete."),
    symbol: input.inputSymbol,
    amountRowLabel: "Sold",
    amountLabel: formatTokenAmount(input.inputAmount, input.inputSymbol),
    amountUsd: input.amountUsd,
    rateLabel: "Received",
    rateValue: formatTokenAmount(input.outputAmount, input.outputSymbol),
    marketValue: input.provider ?? null,
    // The platform fee is Avana's front-end fee on the swap, as the review showed it; the network cost is its own row
    // (the receipt printed the network cost as the platform fee: $0.24 vs the review's $2.11).
    platformFeeUsd: frontendFeeUsd("swap", input.amountUsd),
    networkCostLabel: `~ $${(input.networkFeeUsd ?? syntheticNetworkFeeUsdFromHash(input.hash)).toFixed(2)}`,
    block: syntheticBlockFromTime(input.dateMs),
    dateMs: input.dateMs,
    hash: input.hash,
    metrics: metrics.length ? metrics : undefined,
    quoteId: input.quoteId,
  }
}

/** Map a stored Sandbox transaction to the shared receipt shape. */
export function toReceiptData(receipt: SandboxReceiptRow): TransactionReceiptData {
  const hash = receipt.syntheticTxHash
  if (receipt.product === "swap") {
    return buildSwapReceiptData({
      inputSymbol: receipt.swapInputSymbol ?? "Asset",
      outputSymbol: receipt.swapOutputSymbol ?? "Asset",
      inputAmount: receipt.swapInputAmount ?? 0,
      outputAmount: receipt.swapOutputAmount ?? 0,
      amountUsd: receipt.amountUsd,
      hash,
      dateMs: receipt.at,
      succeeded: receipt.status !== "failed",
      provider: receipt.swapProvider,
      networkFeeUsd: receipt.swapNetworkFeeUsd,
      minOutputAmount: receipt.swapMinOutputAmount,
      priceImpactPct: receipt.swapPriceImpactPct,
      slippageBps: receipt.swapSlippageBps,
      quoteId: receipt.swapQuoteId,
    })
  }
  // Prefer the traded asset for the icon/title, then fall back to the market slug so a row that only recorded its
  // market (common for lend deposits) still resolves a real token icon.
  const assetId = receipt.assetId ?? inferLegacyDebtAssetId(receipt)
  const symbol = (assetId ?? receipt.marketSlug ?? "").toUpperCase() || "Asset"
  const verb = receipt.kind ? receiptVerb(receipt.kind, receipt.product) : "Transaction"
  return {
    title: symbol !== "Asset" ? `${verb} ${symbol}` : verb,
    symbol,
    amountRowLabel: verb,
    amountUsd: receipt.amountUsd,
    // Market slugs are stored lowercase ("usdc"); show the ticker uppercased ("USDC").
    marketValue: receipt.marketSlug ? receipt.marketSlug.toUpperCase() : null,
    // The same front-end fee the action's review showed.
    platformFeeUsd: frontendFeeUsd(feeAction(receipt.kind), receipt.amountUsd),
    block: syntheticBlockFromTime(receipt.at),
    dateMs: receipt.at,
    hash,
  }
}

export function swapTransactionToReceiptData(transaction: SwapTransactionRecord): TransactionReceiptData {
  const inputAsset = getSwapAsset(transaction.inputAssetId)
  const outputAsset = getSwapAsset(transaction.outputAssetId)
  const hash = transaction.swapTransactionHash ?? transaction.approvalTransactionHash ?? transaction.id
  return buildSwapReceiptData({
    inputSymbol: inputAsset?.symbol ?? transaction.inputAssetId.toUpperCase(),
    outputSymbol: outputAsset?.symbol ?? transaction.outputAssetId.toUpperCase(),
    inputAmount: transaction.inputAmount,
    outputAmount: transaction.outputAmount,
    amountUsd: transaction.inputAmount * (inputAsset?.priceUsd ?? 0),
    hash,
    dateMs: transaction.confirmedAt ?? transaction.createdAt,
    succeeded: transaction.status === "confirmed",
    failureReason: transaction.failureReason,
    provider: transaction.provider,
    networkFeeUsd: transaction.networkFeeUsd,
    minOutputAmount: transaction.minimumOutputAmount,
    priceImpactPct: transaction.priceImpactPct,
    slippageBps: transaction.slippageBps,
    quoteId: transaction.quoteId,
  })
}

/**
 * The receipt of a simulated Sandbox transaction: read from the Sandbox engine running in this tab (or the swap
 * session's own record). Outside Sandbox there is no simulated transaction to show; the page renders the chain
 * receipt there instead (`ChainTransactionClient`).
 */
export function SyntheticTransactionClient({ hash }: { hash: string }) {
  const { t } = useTranslation()
  const sandbox = useIsSandbox()
  const swap = useSwapSessionContext()
  const receipt = useQuery(transactionByHashRef, sandbox ? { wallet: SANDBOX_WALLET_ADDRESS, hash } : "skip") as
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
    if (!sandbox || receipt !== undefined) return
    const timer = setTimeout(() => setTimedOut(true), SANDBOX_RECEIPT_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [receipt, sandbox])

  return (
    <ReceiptPageLayout>
      {swapTransaction ? (
        <TransactionReceipt data={swapTransactionToReceiptData(swapTransaction)} />
      ) : !sandbox || receipt === null ? (
        <ActionStatusLine>{t(STATUS_LINES.receiptNotFound)}</ActionStatusLine>
      ) : receipt === undefined ? (
        timedOut ? (
          <ActionStatusLine>{t(STATUS_LINES.receiptNoResponse)}</ActionStatusLine>
        ) : (
          <ReceiptSkeleton />
        )
      ) : (
        <TransactionReceipt data={toReceiptData(receipt)} />
      )}
    </ReceiptPageLayout>
  )
}

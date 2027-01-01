"use client"

import { FIT_ROOT_ATTRIBUTE } from "@/app/components/action-page/use-fits-screen"
import { useEffect, useState } from "react"
import type { Hex } from "viem"
import type { ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { ActionFooter } from "@/app/components/action-page/action-amount-card"
import { TransactionReceipt, type TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"
import { loadChainPublicClient } from "@/app/lib/chain/chain-rpc"
import { syntheticBlockFromTime } from "@/app/lib/action-system/synthetic-receipt"
import { NETWORK_COST_UNAVAILABLE, useNetworkCostLabel, type NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { networkCostText } from "@/app/lib/action-system/network-cost-text"
import { actionPaidEth, actionTransactionHashes } from "@/app/lib/action-system/action-transactions"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { chainExplorerBase, explorerButtonLabel, explorerTxUrl, REAL_TX_HASH } from "@/app/lib/activity/receipt-links"
import { rememberIntentToken } from "@/app/lib/activity/intent-token-hints"
import { rememberReceipt } from "@/app/lib/activity/receipt-snapshots"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { successGlowRef } from "@/app/lib/motion/distortion-wave"
import { formatDate } from "@/app/lib/format"

/** Sandbox receipts carry `sim-…` hashes: simulated in this tab, never sent to a chain. */
export function isSimulatedHash(hash: string | null | undefined): hash is string {
  return typeof hash === "string" && hash.startsWith("sim-")
}

export function ActionSuccessStage({
  success,
  closeHref,
  onPrimary,
  onSecondary,
  secondaryLabel,
  networkCost,
}: {
  success: ActionSuccessUi
  closeHref?: string
  onPrimary?: () => void
  onSecondary?: () => void
  secondaryLabel?: string
  networkCost?: NetworkCostAction
}) {
  const receipt = success.receiptContext
  const { t } = useTranslation()
  const networkCostLabel = useNetworkCostLabel(networkCost)
  const hash = success.receiptHash
  const [confirmed, setConfirmed] = useState<{
    hash: string
    chainId: number
    block: number
    dateMs: number
    paidEth: number
  } | null>(null)
  const chainId = success.receiptChainId
  // This action's own hashes, approvals first, kept from the moment its receipt opens: the shared list starts over with the next action.
  const [sent] = useState(actionTransactionHashes)
  useEffect(() => {
    if (chainId === undefined || !hash || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return
    let cancelled = false
    void loadChainPublicClient(chainId).then(async (client) => {
      if (!client || cancelled) return
      const receipt = await client.getTransactionReceipt({ hash: hash as Hex })
      const [block, paidEth] = await Promise.all([client.getBlock({ blockNumber: receipt.blockNumber }), actionPaidEth(client, chainId, hash, sent)])
      if (cancelled) return
      setConfirmed({
        hash,
        chainId,
        block: Number(receipt.blockNumber),
        dateMs: Number(block.timestamp) * 1000,
        paidEth,
      })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [chainId, hash, sent])
  const [simulatedAt] = useState(() => Date.now())
  // Every Sandbox receipt is simulated, a swap's too, though its hash looks mined (it had no Block or date rows).
  const sandbox = useNetworkMode() === "sandbox"
  const simulated =
    hash && (sandbox || isSimulatedHash(hash)) ? { block: syntheticBlockFromTime(simulatedAt), dateMs: simulatedAt } : null
  const mined = confirmed?.hash === hash && confirmed.chainId === chainId ? confirmed : null
  // What the network charged, once the receipt is read; the estimate until then.
  const ethUsd = useCanonicalPriceFor()("ETH")
  const costLabel = !simulated && mined && mined.paidEth > 0 && ethUsd ? networkCostText(mined.paidEth, ethUsd) : networkCostLabel
  const metadata = simulated ?? mined
  // The block's time once it is read; the moment it confirmed until then.
  const dateMs = metadata?.dateMs ?? (hash ? simulatedAt : null)
  const compact = success.compactReceipt ?? true
  const receiptRows =
    compact && dateMs != null && !(success.receiptRows ?? []).some((row) => row.id === "date")
      ? [...(success.receiptRows ?? []), { id: "date", label: "Transaction date", value: formatDate(dateMs, { dateStyle: "medium", timeStyle: "short" }) }]
      : success.receiptRows

  // A pledge's amount is in dollars: its pool ("WETH / USDC") is the market, so the receipt and the Activity row name the pair instead of a grey icon and the hash.
  const PAIR = /([A-Za-z][A-Za-z0-9.-]*)\s\/\s([A-Za-z][A-Za-z0-9.-]*)$/
  const lastWord = receipt?.amountLabel.split(" ").slice(-1)[0] ?? ""
  const tokenAmount = /^[A-Za-z][A-Za-z0-9.-]*$/.test(lastWord)
  const TWO_TOKENS = /([A-Za-z][A-Za-z0-9.-]*)\s\+\s\S+\s([A-Za-z][A-Za-z0-9.-]*)$/
  const pairMatch =
    receipt?.iconPair?.trim().match(PAIR) ??
    receipt?.amountLabel.match(PAIR) ??
    receipt?.amountLabel.match(TWO_TOKENS) ??
    (tokenAmount ? null : receipt?.marketValue?.trim().match(PAIR))
  const symbol = pairMatch ? pairMatch[1]! : /^[A-Za-z][A-Za-z0-9.-]*$/.test(lastWord) ? lastWord : ""

  // A mined hash links to its chain's block explorer (Etherscan on Ethereum Sepolia); a simulated Sandbox hash has no page there and renders as plain text.
  const explorerBase = !sandbox && hash && REAL_TX_HASH.test(hash) ? chainExplorerBase(chainId ?? null, undefined) : null
  const explorerHref = explorerBase && hash ? explorerTxUrl(explorerBase, hash) : null
  // The hash opens the app's own transaction page; the explorer stays one click away on its button.
  const hashHref = hash ? `/activity/${encodeURIComponent(hash)}` : null
  const explorerLabel = explorerBase ? explorerButtonLabel(explorerBase) : null

  // The Activity list's in-flight row for this hash shows the same token until the indexer names it.
  const pairSymbol = pairMatch?.[2]
  const amountLabel = receipt?.amountLabel
  useEffect(() => {
    if (!hash || !REAL_TX_HASH.test(hash) || !symbol) return
    rememberIntentToken(hash, { symbol, ...(pairSymbol ? { pairSymbol } : {}), ...(amountLabel ? { amountLabel } : {}) })
  }, [amountLabel, hash, pairSymbol, symbol])

  const data: TransactionReceiptData = {
    title: success.title,
    description: success.description,
    symbol,
    pairSymbol,
    amountRowLabel: receipt?.verb,
    amountLabel: receipt?.amountLabel,
    amountUsd: receipt?.amountUsd ?? null,
    rateLabel: receipt?.rateLabel ?? null,
    rateValue: receipt?.rateValue ?? null,
    ratePremium: receipt?.ratePremium ?? null,
    marketValue: receipt?.marketValue ?? null,
    platformFeeUsd: hash ? (receipt?.platformFeeUsd ?? null) : null,
    platformFeeTokens: receipt?.platformFeeTokens ?? null,
    walletSends: receipt?.walletSends ?? null,
    walletReceives: receipt?.walletReceives ?? null,
    networkCostLabel: hash && costLabel !== NETWORK_COST_UNAVAILABLE ? (costLabel ?? null) : null,
    block: metadata?.block ?? null,
    dateMs,
    hash,
    hashHref,
    hashExternal: false,
    explorerHref,
    explorerLabel,
    // Configure and Review already showed the before -> after comparison; the receipt keeps only plain result rows. Every action ends on Swap's one small receipt (amount, rate, hash): no barcode or rows card.
    compact,
    receiptRows,
    metrics: compact ? [] : success.metrics.filter((row) => row.before === undefined && row.after === undefined),
    quoteId: success.quoteId,
  }

  // The Activity row for this hash opens this same receipt (/activity/[hash]).
  const remembered = hash ? JSON.stringify(data) : null
  useEffect(() => {
    if (!hash || !remembered) return
    rememberReceipt(hash, JSON.parse(remembered) as TransactionReceiptData)
  }, [hash, remembered])

  return (
    <div
      ref={successGlowRef}
      data-testid="action-success-stage"
      {...{ [FIT_ROOT_ATTRIBUTE]: "" }}
      data-receipt={receipt?.amountLabel ? `${t(receipt.verb)} ${receipt.amountLabel}` : undefined}
      data-receipt-fee={data.platformFeeUsd ? (data.platformFeeUsd < 0.01 ? "<$0.01" : `$${data.platformFeeUsd.toFixed(2)}`) : undefined}
      className="space-y-4"
    >
      <TransactionReceipt data={data} />

      {/* Pinned on a phone like the form's and the review's: a receipt taller than the sheet cut Done and View
          portfolio off below the screen (Ask AI sheet at 375 px). */}
      <ActionFooter
        sticky
        primaryLabel={success.primaryCtaLabel}
        secondaryLabel={secondaryLabel ?? success.secondaryCtaLabel ?? null}
        primaryHref={onPrimary ? undefined : success.primaryCtaHref}
        secondaryHref={onSecondary ? undefined : closeHref}
        onPrimary={onPrimary}
        onSecondary={onSecondary}
      />
    </div>
  )
}

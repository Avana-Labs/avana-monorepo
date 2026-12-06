"use client"

import { useEffect, useState } from "react"
import type { Hex } from "viem"
import type { ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { ActionFooter } from "@/app/components/action-page/action-amount-card"
import { TransactionReceipt, type TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { syntheticBlockFromTime } from "@/app/lib/action-system/synthetic-receipt"
import { useNetworkCostLabel, type NetworkCostAction } from "@/app/lib/action-system/network-cost"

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
  /** The action whose Network cost Configure and Review stated; the receipt repeats it. None: no row. */
  networkCost?: NetworkCostAction
}) {
  const receipt = success.receiptContext
  const networkCostLabel = useNetworkCostLabel(networkCost)
  const hash = success.receiptHash
  const [confirmed, setConfirmed] = useState<{ hash: string; chainId: number; block: number; dateMs: number } | null>(null)
  const chainId = success.receiptChainId
  useEffect(() => {
    if (chainId === undefined || !hash || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return
    const client = chainPublicClient(chainId)
    if (!client) return
    let cancelled = false
    void client.getTransactionReceipt({ hash: hash as Hex }).then(async (receipt) => {
      const block = await client.getBlock({ blockNumber: receipt.blockNumber })
      if (!cancelled) setConfirmed({ hash, chainId, block: Number(receipt.blockNumber), dateMs: Number(block.timestamp) * 1000 })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [chainId, hash])
  // A simulated receipt's time is when it showed; its block follows from that time, so later receipts sit in later blocks.
  const [simulatedAt] = useState(() => Date.now())
  const simulated = isSimulatedHash(hash) ? { block: syntheticBlockFromTime(simulatedAt), dateMs: simulatedAt } : null
  const metadata = simulated ?? (confirmed?.hash === hash && confirmed.chainId === chainId ? confirmed : null)

  // The amount's token symbol drives the icon; an amount in dollars (a Loop's position value) has none. An LP pair
  // ("… WETH / USDC") shows both tokens.
  const pairMatch = receipt?.amountLabel.match(/([A-Za-z][A-Za-z0-9.-]*)\s\/\s([A-Za-z][A-Za-z0-9.-]*)$/)
  const lastWord = receipt?.amountLabel.split(" ").slice(-1)[0] ?? ""
  const symbol = pairMatch ? pairMatch[1]! : /^[A-Za-z][A-Za-z0-9.-]*$/.test(lastWord) ? lastWord : ""

  // Transactions have no permalink page yet, so the hash renders as plain text.
  const hashHref: string | null = null

  const data: TransactionReceiptData = {
    title: success.title,
    description: success.description,
    symbol,
    pairSymbol: pairMatch?.[2],
    amountRowLabel: receipt?.verb,
    amountLabel: receipt?.amountLabel,
    amountUsd: receipt?.amountUsd ?? null,
    rateLabel: receipt?.rateLabel ?? null,
    rateValue: receipt?.rateValue ?? null,
    marketValue: receipt?.marketValue ?? null,
    // The front-end fee the action's mapper computed (Q-409), the same figure as the review row.
    platformFeeUsd: hash ? (receipt?.platformFeeUsd ?? null) : null,
    networkCostLabel: hash ? (networkCostLabel ?? null) : null,
    block: metadata?.block ?? null,
    dateMs: metadata?.dateMs ?? null,
    hash,
    hashHref,
    // Configure and Review already showed the before -> after comparison; the receipt keeps only plain result rows.
    metrics: success.metrics.filter((row) => row.before === undefined && row.after === undefined),
    quoteId: success.quoteId,
  }

  return (
    <div data-testid="action-success-stage" className="space-y-4">
      <TransactionReceipt data={data} />

      <ActionFooter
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

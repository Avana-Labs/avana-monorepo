"use client"

import type { Address } from "viem"
import { Skeleton } from "@/components/ui/skeleton"
import { TransactionReceipt } from "@/app/components/action-page/transaction-receipt"
import {
  explorerButtonLabel,
  explorerTxUrl,
  REAL_TX_HASH,
  useActiveChainExplorerBase,
  useActiveChainId,
} from "@/app/lib/activity/receipt-links"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { chainReceiptView } from "@/app/lib/transactions/chain-receipt-view"
import { useTrustedReceiptContracts } from "@/app/lib/transactions/trusted-contracts"
import { useChainReceipt } from "@/app/lib/transactions/use-chain-receipt"
import { ReceiptPageLayout } from "./receipt-page-layout"

/**
 * The receipt of a transaction on the tab's network, read from its RPC: status, block and confirmations, addresses,
 * gas and time, and the Avana action its logs carry. A pending transaction shows as pending and turns into its
 * receipt once mined. The explorer button shows only on a network with a public explorer (not Anvil).
 */
export function ChainTransactionClient({ hash }: { hash: string }) {
  const { t } = useTranslation()
  const chainId = useActiveChainId()
  const trusted = useTrustedReceiptContracts(chainId)
  const { authedWallet } = useSiweAuth()
  const viewer = authedWallet && /^0x[0-9a-fA-F]{40}$/.test(authedWallet) ? (authedWallet as Address) : null
  const state = useChainReceipt(hash, chainId, trusted, viewer)
  const explorerBase = useActiveChainExplorerBase()
  const priceOf = useCanonicalPriceFor()
  const { exact } = useCurrency()

  const explorer =
    explorerBase && REAL_TX_HASH.test(hash)
      ? { href: explorerTxUrl(explorerBase, hash), label: explorerButtonLabel(explorerBase) }
      : null

  let body
  if (state.phase === "found") {
    const view = chainReceiptView({
      facts: state.facts,
      action: state.action,
      pendingKind: state.pendingKind,
      priceOf,
      formatUsd: exact,
    })
    body = <TransactionReceipt data={{ ...view.data, metrics: view.details }} />
  } else if (state.phase === "loading") {
    body = <Skeleton className="h-32 rounded-3xl" />
  } else {
    body = (
      <p className="text-muted-foreground">
        {state.phase === "not-found"
          ? t("We couldn't find this transaction on this network.")
          : t("We couldn't load this receipt right now.")}
      </p>
    )
  }

  return <ReceiptPageLayout explorer={explorer}>{body}</ReceiptPageLayout>
}

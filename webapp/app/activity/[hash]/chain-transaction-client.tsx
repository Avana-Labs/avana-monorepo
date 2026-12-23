"use client"

import type { Address } from "viem"
import { ActionStatusLine } from "@/app/components/action-page/action-status-line"
import { TransactionReceipt } from "@/app/components/action-page/transaction-receipt"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import {
  explorerButtonLabel,
  explorerTxUrl,
  REAL_TX_HASH,
  useActiveChainExplorerBase,
  useActiveChainId,
} from "@/app/lib/activity/receipt-links"
import { useRememberedReceipt } from "@/app/lib/activity/receipt-snapshots"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { chainReceiptView } from "@/app/lib/transactions/chain-receipt-view"
import { useTrustedReceiptContracts } from "@/app/lib/transactions/trusted-contracts"
import { useChainReceipt } from "@/app/lib/transactions/use-chain-receipt"
import { ReceiptPageLayout, withReceiptDate } from "./receipt-page-layout"
import { ReceiptSkeleton } from "./receipt-skeleton"

/**
 * The receipt of a transaction on the tab's network, in the one receipt every action ends on: the receipt the action
 * showed when this browser kept it (receipt-snapshots), else the Avana action its logs carry, read from the RPC. A
 * pending transaction shows as pending and turns into its receipt once mined; a reverted one says so. A hash the
 * network does not know, or a network that does not answer, gets a status line. The explorer button shows in every
 * state, so the transaction can be checked there while this page waits or finds nothing; a network without a public
 * explorer (Anvil) has none.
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
  const remembered = useRememberedReceipt(hash)

  const explorer =
    explorerBase && REAL_TX_HASH.test(hash)
      ? { href: explorerTxUrl(explorerBase, hash), label: explorerButtonLabel(explorerBase) }
      : null

  const links = explorer ? { hashHref: explorer.href, hashExternal: true, explorerLabel: explorer.label } : {}
  const reverted = state.phase === "found" && state.facts.status === "reverted"

  let body
  if (remembered && !reverted) {
    // The action's own receipt was shown for a mined transaction; the chain only ever adds that it reverted.
    body = <TransactionReceipt data={withReceiptDate({ ...remembered, ...links })} />
  } else if (state.phase === "found") {
    const data = chainReceiptView({
      facts: state.facts,
      action: state.action,
      pendingKind: state.pendingKind,
      priceOf,
    })
    body = <TransactionReceipt data={withReceiptDate({ ...data, ...links })} />
  } else if (state.phase === "loading") {
    body = <ReceiptSkeleton />
  } else {
    const statusLine =
      state.phase === "not-found"
        ? t(STATUS_LINES.receiptNotFound)
        : state.phase === "timeout"
          ? t(STATUS_LINES.receiptNoResponse)
          : t(STATUS_LINES.cantLoad)
    body = <ActionStatusLine>{statusLine}</ActionStatusLine>
  }

  return <ReceiptPageLayout explorer={explorer}>{body}</ReceiptPageLayout>
}

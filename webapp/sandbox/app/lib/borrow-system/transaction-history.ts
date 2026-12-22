import type { BorrowSystemState } from "@sandbox/app/lib/credit-engine"
import type { TransactionHistoryItem } from "./contracts"

/*
 * The Borrow session's history on every Sandbox page. Apart from `read-model.ts`, whose detail pages bring the seeded
 * pool and asset details, their charts and the animation library along.
 */

export function buildLegacyTransactionHistory(state: BorrowSystemState, walletId: string): TransactionHistoryItem[] {
  return state.transactions
    .filter((transaction) => transaction.walletId === walletId)
    .map((transaction) => ({
      id: transaction.id,
      intentId: `legacy-${transaction.id}`,
      walletId: transaction.walletId,
      marketId: transaction.marketId,
      assetId: transaction.assetId,
      kind: transaction.kind,
      status: "success",
      requestedAmountUsd6: transaction.amountUsd6,
      executedAmountUsd6: transaction.amountUsd6,
      simulated: true,
      timestamp: transaction.at,
      hash: `sim_${transaction.id}`,
    }))
}

export function buildSyntheticReceipts(history: TransactionHistoryItem[]) {
  return history.map((item) => ({
    id: item.id,
    hash: item.hash,
    status: item.status,
    actionType: item.kind,
    simulated: item.simulated,
    timestamp: item.timestamp,
  }))
}

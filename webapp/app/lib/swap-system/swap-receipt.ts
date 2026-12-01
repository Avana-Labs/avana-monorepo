import type { ActionMetricRow } from "@/app/lib/action-system/contracts"
import type { SwapTransactionRecord } from "./quote-types"

/** A CoW order uid shortened for a receipt row: its first 10 and last 6 characters. */
export function shortOrderId(orderId: string): string {
  return orderId.length > 20 ? `${orderId.slice(0, 10)}…${orderId.slice(-6)}` : orderId
}

/** The receipt rows of a filled swap: the review's rows, then the CoW order it was filled as. */
export function swapSuccessMetrics(
  metrics: readonly ActionMetricRow[],
  transaction: Pick<SwapTransactionRecord, "orderId" | "orderUrl">,
  t: (key: string) => string,
): ActionMetricRow[] {
  if (!transaction.orderId) return [...metrics]
  return [
    ...metrics,
    {
      id: "cow-order",
      label: t("CoW order"),
      value: shortOrderId(transaction.orderId),
      ...(transaction.orderUrl ? { tooltip: transaction.orderUrl } : {}),
    },
  ]
}

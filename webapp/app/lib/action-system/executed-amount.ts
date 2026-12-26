import type { ActionPreviewUi } from "./contracts"
import { formatActionAmount, formatActionApproxUsd } from "./formatters"

/**
 * A receipt's amount as the chain moved it (read from the transaction's transfers), in place of the reviewed one;
 * the review's figures stay when the chain's is unknown.
 */
export function withExecutedAmount<T extends Pick<ActionPreviewUi, "amountLabel" | "amountUsd" | "amountUsdLabel">>(
  preview: T,
  executed: number | null | undefined,
  { symbol, priceUsd, digits }: { symbol: string; priceUsd?: number | null; digits?: number },
): T {
  if (executed == null || !Number.isFinite(executed) || executed <= 0) return preview
  const usd = priceUsd && Number.isFinite(priceUsd) && priceUsd > 0 ? executed * priceUsd : null
  return {
    ...preview,
    amountLabel: formatActionAmount(executed, symbol, digits),
    ...(usd !== null ? { amountUsd: usd, amountUsdLabel: formatActionApproxUsd(usd) } : {}),
  }
}

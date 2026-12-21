import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatActionApproxUsd, formatActionUsd } from "@/app/lib/action-system/formatters"
import { feeUsdLabel } from "@/app/lib/action-system/wallet-flow"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"

/** The summary's total of a fee claim. The review tells a claim apart by it, as by Umbrella's "Claim total". */
export const CLAIM_FEES_TOTAL_LABEL = "Total fees"

/**
 * The fee of an LP fee claim as `AvanaBorrowRouter.collectFees` takes it: one fee per claimed token, in that token, so
 * each token's USD cap applies to that token alone. The sum of the per-token fees, in USD.
 */
export function claimFeesPlatformFeeUsd(tokenTotals: Record<string, number>): number {
  return Object.values(tokenTotals).reduce((sum, usd) => sum + (usd > 0 ? frontendFeeUsd("claimFees", usd) : 0), 0)
}

export function mapBorrowRewardsClaimPreviewToActionUi(options: {
  allowed: boolean
  claimUsd: number
  marketLabel: string
  tokenTotals: Record<string, number>
  blockedReason?: string | null
  /** The network cost now, once known: collecting less than it costs loses money, and the review says so (SM-3). */
  networkCostUsd?: number | null
}): ActionPreviewUi {
  const tokenRows = Object.entries(options.tokenTotals)
    .filter(([, usd]) => usd > 0)
    .sort((left, right) => right[1] - left[1])
    .map(([symbol, usd], index) => ({
      id: `claim-${symbol.toLowerCase()}`,
      label: symbol,
      value: formatActionUsd(usd),
      tone: "positive" as const,
      // The four largest tokens show; any further ones sit behind "Details".
      ...(index >= 4 ? { priority: "detail" as const } : {}),
    }))

  // The claim total sits next to per-token rows that always show cents (each is
  // < $100). Format the total exactly too, so $68.99 + $42.11 reads "$111.10" and
  // not a cents-dropping "$111". (#25)
  const claimTotalLabel = formatActionUsd(options.claimUsd, { exact: true })

  const feeUsd =
    Object.keys(options.tokenTotals).length > 0
      ? claimFeesPlatformFeeUsd(options.tokenTotals)
      : frontendFeeUsd("claimFees", options.claimUsd)

  return {
    allowed: options.allowed,
    amountValue: claimTotalLabel,
    amountLabel: claimTotalLabel,
    amountUsd: options.claimUsd,
    amountUsdLabel: formatActionApproxUsd(options.claimUsd),
    assetLabel: options.marketLabel,
    assetSymbol: Object.keys(options.tokenTotals)[0] ?? "Rewards",
    // A fee claim reads "Collect fees" everywhere (decision 10), so its total is "Total fees"; Umbrella keeps "Claim total".
    rateLabel: CLAIM_FEES_TOTAL_LABEL,
    rateValue: claimTotalLabel,
    marketLabel: "Market",
    marketValue: options.marketLabel,
    balanceLabel: "Claimable",
    balanceValue: claimTotalLabel,
    maxAmount: options.claimUsd,
    metrics: tokenRows,
    // Claiming LP fees is a Q-409 action: 10 bps of each claimed token, in that token (AvanaBorrowRouter.collectFees).
    ...(options.claimUsd > 0
      ? { walletReceives: formatActionUsd(Math.max(0, options.claimUsd - feeUsd), { exact: true }) }
      : {}),
    platformFeeUsd: feeUsd,
    platformFeeLabel: feeUsdLabel(feeUsd),
    risk:
      options.allowed && options.networkCostUsd != null && options.networkCostUsd > options.claimUsd
        ? {
            level: "warning",
            about: "cost",
            title: "Costs more than it collects",
            message: "The network cost is higher than these fees. They keep adding up until you collect them.",
          }
        : null,
    blockedReason: options.allowed ? null : (options.blockedReason ?? "Nothing to claim"),
    validationErrors: options.blockedReason ? [options.blockedReason] : [],
    warnings: [],
  }
}

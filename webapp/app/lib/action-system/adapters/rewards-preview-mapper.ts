import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatPointsValue } from "@/app/lib/format"

export type RewardsRedeemLabels = {
  points: string
  /** "2 bps off" */
  discount: string
  validUntil: string
  pointsLeft: string
}

export function mapRewardsRedeemPreviewToActionUi(options: {
  allowed: boolean
  points: number
  labels: RewardsRedeemLabels
  blockedReason?: string | null
  warning?: string
}): ActionPreviewUi {
  const { labels } = options
  return {
    allowed: options.allowed,
    // The points spent, with their unit: the receipt's amount row reads it ("Redeem · 1,000 AVA").
    amountLabel: `${formatPointsValue(options.points)} AVA`,
    amountValue: String(options.points),
    assetLabel: "AVA",
    assetSymbol: "AVA",
    amountUsdLabel: "",
    rateLabel: "Fee discount",
    rateValue: labels.discount,
    marketLabel: "Program",
    marketValue: "",
    balanceLabel: "Redeemable",
    balanceValue: labels.points,
    maxAmount: options.points,
    metrics: options.allowed
      ? [
          { id: "redeem-valid-until", label: "Valid until", value: labels.validUntil },
          { id: "redeem-points-left", label: "AVA left", value: labels.pointsLeft, priority: "detail" },
        ]
      : [],
    platformFeeLabel: "",
    risk: null,
    blockedReason: options.allowed ? null : (options.blockedReason ?? "Not enough AVA"),
    validationErrors: options.blockedReason ? [options.blockedReason] : [],
    warnings: options.warning ? [options.warning] : [],
  }
}

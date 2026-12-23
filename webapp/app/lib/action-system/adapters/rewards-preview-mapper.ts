import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatPointsValue } from "@/app/lib/format"

/** The texts of the redeem preview, already localized by the page. */
export type RewardsRedeemLabels = {
  /** "1,000 AVA" */
  points: string
  /** "2 bps off" */
  discount: string
  /** The date the discount ends, localized. */
  validUntil: string
  /** "300 AVA": the points left after the redemption. */
  pointsLeft: string
}

/**
 * The preview of redeeming points for a temporary fee discount, in the same rows as every other action page: the points
 * spent as the amount, the discount as the rate row, when it ends and the points left as metrics.
 */
export function mapRewardsRedeemPreviewToActionUi(options: {
  allowed: boolean
  points: number
  labels: RewardsRedeemLabels
  blockedReason?: string | null
  /** A note the review shows, such as the amount settling on whole blocks. */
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
    // Points have no dollar value; the discount is the rate row, not the amount's USD line.
    amountUsdLabel: "",
    rateLabel: "Fee discount",
    rateValue: labels.discount,
    marketLabel: "Program",
    marketValue: "",
    balanceLabel: "Redeemable",
    balanceValue: labels.points,
    maxAmount: options.points,
    // A12 (Josue, 3 Dec 2026): the discount, when it ends and the fees always show; the points left under "Show more".
    metrics: options.allowed
      ? [
          { id: "redeem-valid-until", label: "Valid until", value: labels.validUntil },
          { id: "redeem-points-left", label: "AVA left", value: labels.pointsLeft, priority: "detail" },
        ]
      : [],
    // Recorded off chain: no transaction, so neither a fee nor a network cost, and no row that says "$0.00".
    platformFeeLabel: "",
    risk: null,
    blockedReason: options.allowed ? null : (options.blockedReason ?? "Not enough AVA"),
    validationErrors: options.blockedReason ? [options.blockedReason] : [],
    warnings: options.warning ? [options.warning] : [],
  }
}

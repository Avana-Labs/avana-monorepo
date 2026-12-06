import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatActionFeeSummary, formatActionNetworkFee } from "@/app/lib/action-system/formatters"
import { formatPointsValue } from "@/app/lib/format"

/** The texts of the redeem preview, already localized by the page. */
export type RewardsRedeemLabels = {
  /** "1,000 pts" */
  points: string
  /** "2 bps off" */
  discount: string
  /** The date the discount ends, localized. */
  validUntil: string
  /** "300 pts": the points left after the redemption. */
  pointsLeft: string
}

/**
 * The preview of redeeming points for a temporary fee discount, in the same rows as every other action page: the points
 * spent as the amount, the discount as the rate row, when it ends and the points left as metrics, and the platform fee
 * row (a redemption moves no tokens, so it pays no fee; not a Q-409 action).
 */
export function mapRewardsRedeemPreviewToActionUi(options: {
  allowed: boolean
  points: number
  labels: RewardsRedeemLabels
  blockedReason?: string | null
}): ActionPreviewUi {
  const { labels } = options
  return {
    allowed: options.allowed,
    // The points spent, with their unit: the receipt's amount row reads it ("Redeem · 1,000 PTS").
    amountLabel: `${formatPointsValue(options.points)} PTS`,
    amountValue: String(options.points),
    assetLabel: "PTS",
    assetSymbol: "PTS",
    // Points are no token: the unit is plain text, not a token chip whose missing icon repeated "PTS".
    amountUnitLabel: "PTS",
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
          { id: "redeem-points-left", label: "Points left", value: labels.pointsLeft, priority: "detail" },
        ]
      : [],
    platformFeeLabel: formatActionFeeSummary("redeem", 0),
    // A redemption is recorded off chain and sends no transaction: no network cost.
    networkCostLabel: formatActionNetworkFee(0),
    risk: null,
    blockedReason: options.allowed ? null : (options.blockedReason ?? "Not enough points to redeem."),
    validationErrors: options.blockedReason ? [options.blockedReason] : [],
    warnings: [],
  }
}

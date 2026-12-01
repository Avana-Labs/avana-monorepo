import { describe, expect, it } from "vitest"
import {
  claimFeesPlatformFeeUsd,
  mapBorrowRewardsClaimPreviewToActionUi,
} from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"
import { setFrontendFeeRules } from "@/app/lib/fees/front-end-fee"
import { DEFAULT_FEE_RULES } from "@/convex/lib/fees"

describe("LP fee claim preview", () => {
  it("charges each claimed token on its own, as the borrow router takes the fee in each token", () => {
    setFrontendFeeRules(DEFAULT_FEE_RULES)
    // 10 bps of $120 of USDC and of $80 of WETH.
    expect(claimFeesPlatformFeeUsd({ USDC: 120, WETH: 80 })).toBeCloseTo(0.2, 6)
    // A per-token USD cap applies to each token alone.
    setFrontendFeeRules({ ...DEFAULT_FEE_RULES, maxFeeUsd: 0.05 })
    expect(claimFeesPlatformFeeUsd({ USDC: 120, WETH: 80 })).toBeCloseTo(0.1, 6)
    setFrontendFeeRules(DEFAULT_FEE_RULES)
  })

  it("shows the per-token fee sum in the platform fee row", () => {
    const ui = mapBorrowRewardsClaimPreviewToActionUi({
      allowed: true,
      claimUsd: 2_000,
      marketLabel: "WETH / USDC",
      tokenTotals: { USDC: 1_200, WETH: 800 },
    })
    expect(ui.platformFeeLabel).toBe("~ $2.00")
    expect(ui.metrics.map((row) => row.label)).toEqual(["USDC", "WETH"])
  })
})

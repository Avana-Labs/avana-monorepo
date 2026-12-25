import { describe, expect, it } from "vitest"
import { claimFeesPlatformFeeUsd, mapBorrowRewardsClaimPreviewToActionUi } from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"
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

  // $0.06 of fees cost about $0.35 to collect, with no word of it.
  it("warns only when collecting costs more than the fees", () => {
    const claim = { allowed: true, claimUsd: 0.06, marketLabel: "WETH / USDC", tokenTotals: { USDC: 0.06 } }
    expect(mapBorrowRewardsClaimPreviewToActionUi({ ...claim, networkCostUsd: 0.35 }).risk).toMatchObject({ about: "cost" })
    expect(mapBorrowRewardsClaimPreviewToActionUi({ ...claim, networkCostUsd: 0.01 }).risk).toBeNull()
    expect(mapBorrowRewardsClaimPreviewToActionUi({ ...claim, networkCostUsd: null }).risk).toBeNull()
  })
})

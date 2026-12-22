import { describe, expect, it } from "vitest"
import {
  CLAIM_FEES_TOTAL_LABEL,
  claimFeesPlatformFeeUsd,
  mapBorrowRewardsClaimPreviewToActionUi,
} from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"
import { setFrontendFeeRules } from "@/app/lib/fees/front-end-fee"
import { translate, TRANSLATIONS } from "@/app/lib/i18n/translations"
import { DEFAULT_FEE_RULES } from "@/convex/lib/fees"

// A6 (3 Dec 2026): a fee claim reads "Collect fees" everywhere, so its summary total is "Total fees", not "Claim total".
describe("LP fee claim total", () => {
  it("is Total fees, translated in every locale", () => {
    const ui = mapBorrowRewardsClaimPreviewToActionUi({
      allowed: true,
      claimUsd: 10,
      marketLabel: "WETH / USDC",
      tokenTotals: { USDC: 10 },
    })
    expect(ui.rateLabel).toBe("Total fees")
    expect(CLAIM_FEES_TOTAL_LABEL).toBe("Total fees")
    // The summary translates its labels at render, so the key-parity scan does not see this one.
    for (const lang of Object.keys(TRANSLATIONS).filter((code) => code !== "EN")) {
      expect(translate(lang as keyof typeof TRANSLATIONS, "Total fees"), lang).not.toBe("Total fees")
    }
  })
})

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

  // SM-3: $0.06 of fees cost about $0.35 to collect, with no word of it.
  it("warns only when collecting costs more than the fees", () => {
    const claim = { allowed: true, claimUsd: 0.06, marketLabel: "WETH / USDC", tokenTotals: { USDC: 0.06 } }
    expect(mapBorrowRewardsClaimPreviewToActionUi({ ...claim, networkCostUsd: 0.35 }).risk).toMatchObject({ about: "cost" })
    expect(mapBorrowRewardsClaimPreviewToActionUi({ ...claim, networkCostUsd: 0.01 }).risk).toBeNull()
    expect(mapBorrowRewardsClaimPreviewToActionUi({ ...claim, networkCostUsd: null }).risk).toBeNull()
  })

  it("shows the per-token fee sum in the platform fee row", () => {
    const ui = mapBorrowRewardsClaimPreviewToActionUi({
      allowed: true,
      claimUsd: 2_000,
      marketLabel: "WETH / USDC",
      tokenTotals: { USDC: 1_200, WETH: 800 },
    })
    expect(ui.platformFeeLabel).toBe("$2.00")
    expect(ui.metrics.map((row) => row.label)).toEqual(["USDC", "WETH"])
  })
})

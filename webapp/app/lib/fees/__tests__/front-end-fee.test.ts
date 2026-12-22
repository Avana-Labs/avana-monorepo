import { afterEach, describe, expect, it } from "vitest"
import { DEFAULT_FEE_RULES, quoteFee } from "@/convex/lib/fees"
import {
  amountBeforeFee,
  feeActionForKind,
  fillFeeRate,
  frontendFeeAmount,
  frontendFeeBps,
  frontendFeeRules,
  frontendFeeUsd,
  setFrontendFeeRules,
  setFrontendMemberDiscount,
  statedFeeBps,
} from "@/app/lib/fees/front-end-fee"

describe("front-end fee (Q-409)", () => {
  it("is the same amount quoteFee gives, rounded down", () => {
    const fromConvex = quoteFee(DEFAULT_FEE_RULES, {
      action: "supply",
      basis: { kind: "amount", amount: 1_234_567_891n, decimals: 6, priceUsd8: 100_000_000n },
      gas: { gasUnits: 0n, baseFeeWei: 0n, priorityFeeWei: 0n, l1FeeWei: 0n, nativeUsd8: 0n },
    })
    expect(frontendFeeUsd("supply", 1234.567891)).toBe(Number(fromConvex.feeAmount) / 1e6)
    expect(frontendFeeUsd("supply", 1234.567891)).toBe(1.234567)
  })

  it("values pledge and withdraw collateral on the position's USD value", () => {
    expect(frontendFeeUsd("pledge", 43_750)).toBe(43.75)
    expect(frontendFeeUsd("withdrawCollateral", 1000)).toBe(1)
  })

  it("charges every value-moving action and leaves token-free ones free", () => {
    for (const action of ["loop", "close", "stake", "unstake", "claimRewards", "claimFees"])
      expect(frontendFeeUsd(action, 1000), action).toBe(1)
    // A loop borrowing 9,000 USDC in three steps pays 9 USDC; a close repaying 5,000 USDC pays 5.
    expect(frontendFeeAmount("loop", 9_000_000_000n, 6)).toBe(9_000_000n)
    expect(frontendFeeAmount("close", 5_000_000_000n, 6)).toBe(5_000_000n)
    // An LP fee claim is charged on each claimed token, in that token: 10 bps of 5,000 USDC claimed.
    expect(frontendFeeAmount("claimFees", 5_000_000_000n, 6)).toBe(5_000_000n)
    for (const action of ["cooldown", "redeem"]) expect(frontendFeeUsd(action, 1000), action).toBe(0)
  })

  it("maps action page kinds to Q-409 actions, a claim of LP fees included", () => {
    expect(
      ["borrow", "repay", "supply", "pledge", "remove", "deposit", "withdraw", "claim", "redeem"].map(feeActionForKind),
    ).toEqual(["borrow", "repay", "pledge", "pledge", "withdrawCollateral", "supply", "withdraw", "claimFees", null])
    expect(frontendFeeBps("claim")).toBe(0)
    expect(frontendFeeBps("claimFees")).toBe(10)
    expect(frontendFeeBps("swap")).toBe(10)
    expect(statedFeeBps()).toBe(10)
  })
})

describe("member fee discount", () => {
  afterEach(() => {
    setFrontendMemberDiscount(0)
    setFrontendFeeRules(DEFAULT_FEE_RULES)
  })

  it("lowers the stated rate, the fee row and the transferred amount from the same rules", () => {
    setFrontendMemberDiscount(3)
    expect(statedFeeBps()).toBe(7)
    expect(frontendFeeBps("supply")).toBe(7)
    expect(frontendFeeUsd("supply", 10_000)).toBe(7)
    expect(frontendFeeAmount("supply", 10_000_000_000n, 6)).toBe(7_000_000n)
    expect(frontendFeeAmount("swap", 10_000_000_000n, 6)).toBe(7_000_000n)
  })

  it("keeps the discount when the Convex rules load after it, and drops it for a guest", () => {
    setFrontendMemberDiscount(2)
    setFrontendFeeRules({ ...DEFAULT_FEE_RULES, defaultBps: 12 })
    expect(frontendFeeBps("repay")).toBe(10)
    expect(frontendFeeRules().memberDiscountBps).toBe(2)
    setFrontendMemberDiscount(0)
    expect(frontendFeeBps("repay")).toBe(12)
    expect(frontendFeeRules().memberDiscountBps).toBeUndefined()
  })

  it("ignores a discount that is not a positive number", () => {
    for (const bps of [-1, 0, Number.NaN, Number.POSITIVE_INFINITY]) {
      setFrontendMemberDiscount(bps)
      expect(frontendFeeBps("supply")).toBe(10)
    }
  })

  // S7-73: 100 AVA take 0.2 bps off. A discount with a tenth was dropped to 0, so the wallet paid the full rate.
  it("takes a discount in tenths of a bps: the rate, the fee row and the amount sent", () => {
    setFrontendMemberDiscount(0.2)
    expect(statedFeeBps()).toBe(9.8)
    expect(frontendFeeBps("supply")).toBe(9.8)
    expect(frontendFeeUsd("supply", 10_000)).toBe(9.8)
    expect(frontendFeeAmount("supply", 10_000_000_000n, 6)).toBe(9_800_000n)
    // 0.2 + 0.4 + 0.6 carries no float drift.
    setFrontendMemberDiscount(0.2 + 0.4 + 0.6)
    expect(statedFeeBps()).toBe(8.8)
    expect(frontendFeeBps("pledge")).toBe(8.8)
  })

  it("states a rate with a tenth to three decimals, a whole rate as before", () => {
    expect(fillFeeRate("{bps} bps ({pct}%)", 9.8)).toBe("9.8 bps (0.098%)")
    expect(fillFeeRate("{bps} bps ({pct}%)", 10)).toBe("10 bps (0.10%)")
    expect(fillFeeRate("{bps} Basispunkten ({pct} %)", 9.8, "DE")).toBe("9,8 Basispunkten (0,098 %)")
  })

  // Umbrella's stake threw on BigInt(9.8).
  it("sizes the most a wallet can send with the fee on top, at a rate with a tenth", () => {
    expect(amountBeforeFee(1_000_000_000n, 10)).toBe(999_000_999n)
    const most = amountBeforeFee(1_000_000_000n, 9.8)
    expect(most).toBe(999_020_959n)
    setFrontendMemberDiscount(0.2)
    expect(most + frontendFeeAmount("stake", most, 6)).toBeLessThanOrEqual(1_000_000_000n)
    expect(amountBeforeFee(0n, 9.8)).toBe(0n)
  })
})

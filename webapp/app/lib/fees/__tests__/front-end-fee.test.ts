import { afterEach, describe, expect, it } from "vitest"
import { DEFAULT_FEE_RULES, quoteFee } from "@/convex/lib/fees"
import {
  feeActionForKind,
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

  it("ignores a discount that is not a whole positive number of bps", () => {
    for (const bps of [-1, 0.5, Number.NaN]) {
      setFrontendMemberDiscount(bps)
      expect(frontendFeeBps("supply")).toBe(10)
    }
  })
})

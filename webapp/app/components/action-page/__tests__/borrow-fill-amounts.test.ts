import { describe, expect, it } from "vitest"
import { pledgeFillAmount, repayMaxFillAmount } from "@/app/components/action-page/borrow-action-selection"

describe("Borrow fill amounts (M26)", () => {
  // The float floor of 570.67 × 100 is 57066.99999999999, which filled 570.66.
  it("fills a picked LP's whole value to the cent, never a cent low", () => {
    expect(String(Math.floor(570.67 * 100) / 100)).toBe("570.66")
    expect(pledgeFillAmount(570_670_000n)).toBe("570.67")
    expect(pledgeFillAmount(570_679_999n)).toBe("570.67")
    expect(pledgeFillAmount(0n)).toBe("")
  })

  // Repay's Max is cut from the raw USD6 debt and price, not from a float quotient.
  it("fills Repay's Max with the exact debt in tokens, never above it", () => {
    expect(repayMaxFillAmount(944_830_000n, 1_000_000n)).toBe("944.83")
    // $0.30 owed at $0.10 is 3 tokens; the float quotient is 2.9999999999999996.
    expect(0.3 / 0.1).toBe(2.9999999999999996)
    expect(repayMaxFillAmount(300_000n, 100_000n)).toBe("3")
    // $1,000 owed at $3,000: floored at 6 decimals.
    expect(repayMaxFillAmount(1_000_000_000n, 3_000_000_000n)).toBe("0.333333")
    // Without a price, the debt in USD.
    expect(repayMaxFillAmount(944_830_000n, 0n)).toBe("944.83")
    expect(repayMaxFillAmount(0n, 1_000_000n)).toBe("0")
  })
})

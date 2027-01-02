import { describe, expect, it } from "vitest"
import { estimatedSwapFeeUsd, swapBuyValueUsd, swapFeeUsd } from "@/app/lib/swap-system/swap-labels"

describe("swapFeeUsd", () => {
  // 0.5 WETH sold for 752.82 USDC: the router took 0.752824 USDC ($0.75), while 0.1 % of the WETH at the feed read $0.80.
  it("values a fee taken from the tokens bought at the bought token's price", () => {
    expect(swapFeeUsd({ feeAmount: 0.752824, feeInOutput: true }, 1592, 1)).toBeCloseTo(0.75, 2)
  })

  it("values a fee taken from the tokens sold at the sold token's price", () => {
    expect(swapFeeUsd({ feeAmount: 0.0005 }, 1592, 1)).toBeCloseTo(0.796, 3)
  })
})

describe("estimatedSwapFeeUsd", () => {
  // The quote's basis: 0.1 % of the 752.82 USDC bought, $0.75, not 0.1 % of the WETH sold at the feed ($0.80).
  it("values the fee on the tokens bought", () => {
    expect(estimatedSwapFeeUsd(752.82, 1, 10)).toBeCloseTo(0.75, 2)
    expect(estimatedSwapFeeUsd(0, 1, 10)).toBe(0)
  })
})

describe("swapBuyValueUsd", () => {
  // 100 USDC at $0.9999 buys 0.06677 WETH from a pool near $1,499 while the WETH feed reads $1,528.43.
  it("never values the tokens bought above the amount sold less the fee", () => {
    const value = swapBuyValueUsd(0.06677, 1528.43, 100, 0.9999, 9)
    expect(value).toBeCloseTo(99.9, 2)
    expect(value).toBeLessThan(100 * 0.9999)
  })

  it("keeps a real loss at the feed price", () => {
    expect(swapBuyValueUsd(0.06, 1528.43, 100, 0.9999, 9)).toBeCloseTo(91.71, 2)
  })

  it("uses the feed price alone before an amount is sold", () => {
    expect(swapBuyValueUsd(0.06677, 1528.43, null, 0.9999, 9)).toBeCloseTo(102.05, 2)
  })
})

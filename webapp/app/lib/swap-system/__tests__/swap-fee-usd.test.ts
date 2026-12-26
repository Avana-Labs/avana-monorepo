import { describe, expect, it } from "vitest"
import { swapFeeUsd } from "@/app/lib/swap-system/swap-labels"

describe("swapFeeUsd", () => {
  // 0.5 WETH sold for 752.82 USDC: the router took 0.752824 USDC ($0.75), while 0.1 % of the WETH at the feed read $0.80.
  it("values a fee taken from the tokens bought at the bought token's price", () => {
    expect(swapFeeUsd({ feeAmount: 0.752824, feeInOutput: true }, 1592, 1)).toBeCloseTo(0.75, 2)
  })

  it("values a fee taken from the tokens sold at the sold token's price", () => {
    expect(swapFeeUsd({ feeAmount: 0.0005 }, 1592, 1)).toBeCloseTo(0.796, 3)
  })
})

import { describe, expect, it } from "vitest"
import { flippedSwapAmount } from "../flip"

// The Swap form had no switch between Sell and Buy.
describe("the Sell amount after switching Sell and Buy", () => {
  it("sells what Buy showed, cut to the new Sell token's decimals", () => {
    expect(flippedSwapAmount(1527.7468, "1", 2)).toBe("1527.74")
    expect(flippedSwapAmount(0.000653219, "1", 6)).toBe("0.000653")
  })
})

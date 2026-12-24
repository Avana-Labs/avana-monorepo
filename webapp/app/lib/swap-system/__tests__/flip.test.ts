import { describe, expect, it } from "vitest"
import { flippedSwapAmount } from "../flip"

// QA #12 (23 Dec): the Swap form had no switch between Sell and Buy.
describe("the Sell amount after switching Sell and Buy", () => {
  it("sells what Buy showed, cut to the new Sell token's decimals", () => {
    expect(flippedSwapAmount(1527.7468, "1", 2)).toBe("1527.74")
    expect(flippedSwapAmount(0.000653219, "1", 6)).toBe("0.000653")
  })

  it("keeps the typed amount while Buy has no quote", () => {
    expect(flippedSwapAmount(null, "12", 2)).toBe("12")
    expect(flippedSwapAmount(0, "12", 2)).toBe("12")
    expect(flippedSwapAmount(0.0000001, "12", 2)).toBe("12")
  })
})

import { describe, expect, it } from "vitest"
import { pairSwapFeeBps } from "@/app/lib/swap-system/swap-labels"

describe("the fee rate a pair is quoted at", () => {
  it("is none on a wrap or an unwrap, the front-end rate on any other swap", () => {
    expect(pairSwapFeeBps("ETH", "WETH", 10)).toBe(0)
    expect(pairSwapFeeBps("weth", "eth", 10)).toBe(0)
    expect(pairSwapFeeBps("ETH", "USDC", 10)).toBe(10)
    expect(pairSwapFeeBps("WETH", "GHO", 10)).toBe(10)
    expect(pairSwapFeeBps(undefined, "WETH", 10)).toBe(10)
  })
})

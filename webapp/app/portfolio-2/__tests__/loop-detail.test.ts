import { describe, expect, it } from "vitest"
import { loopDetail } from "../tabs/loop-tab"

const t = (key: string) => key

describe("a loop's second line", () => {
  it("names its kind and what it borrows, short enough for the 1024px row", () => {
    expect(loopDetail({ category: "blue-chip", debt: { symbol: "GHO" } } as never, t)).toBe("Blue-chip · GHO debt")
    expect(loopDetail({ category: "stable", debt: { symbol: "USDC" } } as never, t)).toBe("Stable · USDC debt")
    expect(loopDetail({ category: "smart", debt: { symbol: "WBTC" } } as never, t)).toBe("Smart · WBTC debt")
  })
})

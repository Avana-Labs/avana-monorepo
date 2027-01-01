import { describe, expect, it } from "vitest"
import { loopMarketsShort } from "@/app/components/detail-page/spoke-distribution"

describe("a Loop Spoke's markets on its one line", () => {
  it("names the first market and how many more when the list does not fit", () => {
    expect(loopMarketsShort(["USDC / USDT", "USDC / DAI", "USDC / USDS", "USDC / USDe"])).toBe("USDC / USDT +3")
  })

  it("names a lone market whole", () => {
    expect(loopMarketsShort(["GHO / USDC"])).toBe("GHO / USDC")
    expect(loopMarketsShort([])).toBe("")
  })
})

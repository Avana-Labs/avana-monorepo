import { describe, expect, it } from "vitest"
import { compactCapacityValue } from "../risk-parameters"

describe("a cap in Key Statistics", () => {
  it("reads in the compact form of the dollar figures beside it", () => {
    expect(compactCapacityValue("10,000,000 USDC")).toBe("10.00M USDC")
    expect(compactCapacityValue("10,000,000 GHO")).toBe("10.00M GHO")
    expect(compactCapacityValue("250,000 cbBTC")).toBe("250.00K cbBTC")
  })

  it("keeps a small cap, Unlimited and any other wording as it is", () => {
    expect(compactCapacityValue("5,000 WBTC")).toBe("5,000 WBTC")
    expect(compactCapacityValue("Unlimited")).toBe("Unlimited")
    expect(compactCapacityValue("—")).toBe("—")
  })
})

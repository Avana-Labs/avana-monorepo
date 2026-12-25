import { describe, expect, it } from "vitest"
import { nameRepeatsTicker, tokenRowName } from "@/app/lib/markets/token-names"

describe("a token row prints its token once", () => {
  it("names a token given only by its ticker with the catalog's name", () => {
    expect(tokenRowName("USDC", "USDC")).toBe("USD Coin")
    expect(tokenRowName("usdc", "USDC")).toBe("USD Coin")
  })

  it("keeps a given name that is not the ticker", () => {
    expect(tokenRowName("Wrapped Ether", "WETH")).toBe("Wrapped Ether")
  })

  it("keeps the ticker when the catalog names the token by it", () => {
    expect(tokenRowName("GHO", "GHO")).toBe("GHO")
    expect(nameRepeatsTicker(tokenRowName("GHO", "GHO"), "GHO")).toBe(true)
  })

  it("leaves the ticker beside a name that differs", () => {
    expect(nameRepeatsTicker("USD Coin", "USDC")).toBe(false)
    expect(nameRepeatsTicker(" gho ", "GHO")).toBe(true)
  })
})

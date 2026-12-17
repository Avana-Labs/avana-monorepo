import { describe, expect, it } from "vitest"
import { searchTokens } from "../token-search"

const tokens = [
  { symbol: "USDT", name: "Tether USD" },
  { symbol: "WETH", name: "Wrapped Ether" },
  { symbol: "ETH", name: "Ether" },
  { symbol: "GHO", name: "GHO" },
]

describe("searchTokens", () => {
  it("puts the exact symbol first, so Enter picks ETH, not Tether", () => {
    expect(searchTokens(tokens, "eth", (t) => t).map((t) => t.symbol)).toEqual(["ETH", "WETH", "USDT"])
  })

  it("keeps every token for an empty query", () => {
    expect(searchTokens(tokens, " ", (t) => t)).toHaveLength(4)
  })
})

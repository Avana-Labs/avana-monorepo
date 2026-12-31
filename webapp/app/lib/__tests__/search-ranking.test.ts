import { describe, expect, it } from "vitest"
import { rankResults } from "../search-ranking"

const result = (title: string, eyebrow: string, keywords: string, symbol?: string) => ({
  title,
  subtitle: "",
  eyebrow,
  keywords,
  ...(symbol ? { symbol } : {}),
})

describe("search ranking", () => {
  // Searching "usdc" listed the Leverage markets first and the USDC asset under the fold.
  it("puts the asset whose ticker is the query above the markets that hold it", () => {
    const ranked = rankResults(
      [
        result("USDC / USDT", "Leverage", "usdc-usdt loop leverage"),
        result("USDC / GHO", "Leverage", "usdc-gho loop leverage"),
        result("USD Coin", "Deposit asset", "usdc USDC USD Coin lend deposit", "USDC"),
      ],
      "usdc",
    )
    expect(ranked.map((entry) => entry.title)).toEqual(["USD Coin", "USDC / USDT", "USDC / GHO"])
  })

  it("ranks by the words alone when no ticker is the query", () => {
    const ranked = rankResults(
      [result("USD Coin", "Deposit asset", "usdc lend", "USDC"), result("USDC / USDT", "Leverage", "usdc-usdt loop")],
      "usd",
    )
    expect(ranked[0]!.title).toBe("USD Coin")
    expect(rankResults([result("USD Coin", "Deposit asset", "usdc lend", "USDC")], "gho")).toEqual([])
  })
})

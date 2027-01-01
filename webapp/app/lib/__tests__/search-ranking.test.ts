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

  it("opens a token's Earn page first for its exact ticker, ahead of its Borrow rows", () => {
    const ranked = rankResults(
      [
        { ...result("GHO", "Borrow asset", "gho GHO borrow", "GHO"), tab: "borrow" },
        { ...result("GHO", "Borrow asset", "gho GHO borrow", "GHO"), tab: "borrow" },
        { ...result("GHO", "Deposit asset", "gho GHO lend deposit", "GHO"), tab: "lend" },
      ],
      "gho",
    )
    expect(ranked[0]!.tab).toBe("lend")
  })

  it("finds a token by its pasted address, its Earn page first", () => {
    const usdc = "0x8568ab70011e5ffec977259db83aa249e48412a0"
    const ranked = rankResults(
      [
        { ...result("USDC / USDT", "Collateral pool", `usdc usdt pool ${usdc}`), tab: "pools" },
        { ...result("USD Coin", "Borrow asset", `usdc borrow ${usdc}`, "USDC"), tab: "borrow", address: usdc },
        { ...result("USD Coin", "Deposit asset", `usdc lend ${usdc}`, "USDC"), tab: "lend", address: usdc },
        { ...result("Wrapped Ether", "Deposit asset", "weth lend", "WETH"), tab: "lend" },
      ],
      "0x8568AB70011e5FFeC977259Db83aa249E48412A0".toLowerCase(),
    )
    expect(ranked.map((entry) => `${entry.tab} ${entry.title}`)).toEqual([
      "lend USD Coin",
      "borrow USD Coin",
      "pools USDC / USDT",
    ])
    expect(rankResults(ranked, "0x8568")[0]!.tab).toBe("lend")
  })
})

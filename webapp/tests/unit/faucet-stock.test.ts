import { parseUnits } from "viem"
import { describe, expect, it } from "vitest"
import { GRANT_TOKENS } from "@/app/lib/faucet/grants"
import { LP_USD_EACH as GRANT_LP_USD_EACH } from "@/app/lib/faucet/lp-mint"
import { LP_USD_EACH, stockRow, WALLET_LINES } from "../../scripts/faucet-stock.mjs"

describe("faucet-stock", () => {
  it("keeps the grant's wallet lines and LP size", () => {
    const lines = Object.fromEntries(GRANT_TOKENS.ethereum.map((l) => [l.symbol, "amount" in l ? l.amount : ""]))
    expect(WALLET_LINES).toEqual(lines)
    expect(LP_USD_EACH).toBe(GRANT_LP_USD_EACH)
  })

  it("adds the LP lines' USD at the feed price, and sends only what the stock lacks", () => {
    // USDC at $1 (8-decimal feed): 25,000 for the wallet line plus 4 LP lines of $1,000.
    const row = stockRow({ symbol: "USDC", decimals: 6, price: 100_000_000n, held: parseUnits("100000", 6), grants: 10 })
    expect(row.perGrant).toBe(parseUnits("29000", 6))
    expect(row.target).toBe(parseUnits("290000", 6))
    expect(row.send).toBe(parseUnits("190000", 6))

    // A token with no wallet line is not stocked, even with a feed; a full stock sends nothing.
    expect(stockRow({ symbol: "DAI", decimals: 18, price: 100_000_000n, held: 0n, grants: 10 }).send).toBe(0n)
    expect(stockRow({ symbol: "WETH", decimals: 18, price: undefined, held: parseUnits("100", 18), grants: 10 }).send).toBe(0n)
  })
})

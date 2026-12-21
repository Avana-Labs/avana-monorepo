import { parseUnits } from "viem"
import { describe, expect, it } from "vitest"
import { GRANT_TOKENS } from "@/app/lib/faucet/grants"
import { LP_USD_EACH as GRANT_LP_USD_EACH } from "@/app/lib/faucet/lp-mint"
import { STAKE_AMOUNT } from "@/app/lib/faucet/stake"
import { LP_USD_EACH, lpLinesOf, STAKE, stockRow, WALLET_LINES } from "../../scripts/faucet-stock.mjs"

describe("faucet-stock", () => {
  it("keeps the grant's wallet lines and LP size", () => {
    const lines = Object.fromEntries(GRANT_TOKENS.ethereum.map((l) => [l.symbol, "amount" in l ? { amount: l.amount } : { usd: l.usd }]))
    expect(WALLET_LINES).toEqual(lines)
    expect(LP_USD_EACH).toBe(GRANT_LP_USD_EACH)
    expect(STAKE.amount).toBe(STAKE_AMOUNT)
  })

  // It counted 4 LPs a grant while a grant holds about half of every section, so the stock ran out early (S7-44).
  it("counts the LPs that can hold a token: half of its pairs, each pair once per Spoke whatever its fee tiers", () => {
    const market = (spoke: string, ...tokens: string[]) => ({ spoke, tokens })
    const markets = [market("a", "USDC", "USDT"), market("a", "USDT", "USDC"), market("a", "USDC", "DAI"), market("b", "USDC", "USDT"), market("b", "USDC", "?")]
    expect(lpLinesOf(markets, (token: string) => (token === "?" ? undefined : token))).toEqual({ USDC: 2, USDT: 1, DAI: 1 })
  })

  it("adds the LP lines' USD at the feed price, and sends only what the stock lacks", () => {
    // USDC at $1 (8-decimal feed): 25,000 for the wallet line, 4 LP lines of $1,000 and the 500 staked.
    const row = stockRow({ symbol: "USDC", decimals: 6, price: 100_000_000n, held: parseUnits("100000", 6), grants: 10, lpLines: 4 })
    expect(row.perGrant).toBe(parseUnits("29500", 6))
    expect(row.target).toBe(parseUnits("295000", 6))
    expect(row.send).toBe(parseUnits("195000", 6))

    // A USD line at the feed price: DAI at $1 is 12,500 plus 4,000 for the LP lines.
    expect(stockRow({ symbol: "DAI", decimals: 18, price: 100_000_000n, held: 0n, grants: 1, lpLines: 4 }).perGrant).toBe(parseUnits("16500", 18))
    expect(() => stockRow({ symbol: "DAI", decimals: 18, price: undefined, held: 0n, grants: 1, lpLines: 4 })).toThrow(/no primary USD feed/)

    // A token with no wallet line is not stocked, even with a feed; a full stock sends nothing.
    expect(stockRow({ symbol: "FRAX", decimals: 18, price: 100_000_000n, held: 0n, grants: 10, lpLines: 0 }).send).toBe(0n)
    expect(stockRow({ symbol: "WETH", decimals: 18, price: undefined, held: parseUnits("100", 18), grants: 10, lpLines: 4 }).send).toBe(0n)
  })
})

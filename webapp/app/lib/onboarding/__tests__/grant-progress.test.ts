import { describe, expect, it } from "vitest"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import { gasAndTokensLanded, grantHoldings, holdsWholeGrant } from "../grant-progress"

const WALLET = "0xabc0000000000000000000000000000000000001"

function token(assetId: string, amount: number): UserAssetBalance {
  return { id: `${WALLET}:${assetId}:liquid`, walletId: WALLET, assetId, amount, sourceType: "wallet" }
}

function lp(amount: number, unsupported = false): UserAssetBalance {
  return {
    id: `${WALLET}:usdc-usdt:borrow:poolAvailable`,
    walletId: WALLET,
    assetId: "usdc-usdt",
    amount,
    sourceType: "borrow_collateral_unpledged",
    isLpToken: true,
    ...(unsupported ? { unsupportedLp: { chainId: 11155111, venue: "uniswap-v3" as const, pool: null } } : {}),
  }
}

describe("grant holdings, from the wallet's balance rows", () => {
  it("counts gas ETH, any of the named test tokens, and an LP position a market accepts", () => {
    expect(grantHoldings([token("eth", 0.005)])).toEqual({ gas: true, tokens: false, positions: false })
    expect(grantHoldings([token("gho", 20_000)])).toEqual({ gas: false, tokens: true, positions: false })
    expect(grantHoldings([token("eth", 6), token("usdc", 25_000), lp(1)])).toEqual({
      gas: true,
      tokens: true,
      positions: true,
    })
  })

  it("ignores empty balances, other tokens, and LP NFTs no market accepts", () => {
    expect(grantHoldings([token("eth", 0), token("weth", 5), token("link", 10), lp(0), lp(3, true)])).toEqual({
      gas: false,
      tokens: false,
      positions: false,
    })
  })
})

describe("grant rows after the click", () => {
  it("holds the whole grant only with every row in", () => {
    expect(holdsWholeGrant(undefined)).toBe(false)
    expect(holdsWholeGrant({ gas: true, tokens: true, positions: false })).toBe(false)
    expect(holdsWholeGrant({ gas: true, tokens: true, positions: true })).toBe(true)
  })
})

describe("withGrantLines", () => {
  const at = (line: string, phase: string) => ({ line, phase })

  it("lets the wallet in once gas and tokens are there, whatever the LPs do", () => {
    const gas = at("gas", "confirmed")
    expect(gasAndTokensLanded([])).toBe(false)
    expect(gasAndTokensLanded([gas, at("token USDC", "sent"), at("token GHO", "confirmed")])).toBe(false)
    expect(gasAndTokensLanded([gas, at("token USDC", "failed"), at("token GHO", "confirmed"), at("Loop LP", "failed")])).toBe(true)
    expect(gasAndTokensLanded([at("gas", "sent"), at("token GHO", "confirmed")])).toBe(false)
  })
})

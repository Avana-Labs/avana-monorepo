import { describe, expect, it } from "vitest"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import { gasAndTokensLanded, grantHoldings, grantRows, holdsWholeGrant, rowCount, withGrantLines } from "../grant-progress"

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
  it("is unknown while the read loads, and empty for an empty wallet", () => {
    expect(grantHoldings(undefined)).toBeUndefined()
    expect(grantHoldings([])).toEqual({ gas: false, tokens: false, positions: false })
  })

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
  it("waits on the first row not in yet while the grant is sent, the rest pending", () => {
    expect(grantRows(undefined, true)).toEqual({ gas: "waiting", tokens: "pending", positions: "pending" })
    expect(grantRows({ gas: true, tokens: false, positions: false }, true)).toEqual({
      gas: "done",
      tokens: "waiting",
      positions: "pending",
    })
    // A wallet that already held LP positions: they are checked, and the spinner stays on the tokens.
    expect(grantRows({ gas: true, tokens: false, positions: true }, true)).toEqual({
      gas: "done",
      tokens: "waiting",
      positions: "done",
    })
  })

  it("spins on nothing once the faucet has answered", () => {
    expect(grantRows({ gas: true, tokens: true, positions: false }, false)).toEqual({
      gas: "done",
      tokens: "done",
      positions: "pending",
    })
  })

  it("holds the whole grant only with every row in", () => {
    expect(holdsWholeGrant(undefined)).toBe(false)
    expect(holdsWholeGrant({ gas: true, tokens: true, positions: false })).toBe(false)
    expect(holdsWholeGrant({ gas: true, tokens: true, positions: true })).toBe(true)
  })
})

describe("withGrantLines", () => {
  const rows = { gas: "waiting", tokens: "pending", positions: "pending" } as const
  const at = (line: string, phase: string) => ({ line, phase })

  it("follows the faucet's own lines, ahead of the wallet read", () => {
    const lines = [at("gas", "confirmed"), at("token USDC", "confirmed"), at("USDC / DAI · Uniswap v4 LP", "sending"), at("stake GHO", "queued")]
    expect(withGrantLines(rows, lines)).toEqual({ gas: "done", tokens: "done", positions: "waiting" })
    expect(withGrantLines(rows, lines.slice(0, 2))).toEqual({ gas: "done", tokens: "done", positions: "pending" })
    expect(rowCount(lines, "positions")).toEqual({ done: 0, total: 2 })
    expect(rowCount([], "tokens")).toBeNull()
  })

  // S7-05: "Try again" put every row back to waiting, though only an LP was missing.
  it("keeps received rows received while a retry sends the missing LP", () => {
    const retry = [at("gas", "confirmed"), at("token USDC", "confirmed"), at("Uniswap v2 LP", "queued")]
    expect(withGrantLines(rows, retry)).toEqual({ gas: "done", tokens: "done", positions: "pending" })
    expect(withGrantLines(rows, [...retry.slice(0, 2), at("Uniswap v2 LP", "failed")]).positions).toBe("failed")
  })

  it("lets the wallet in once gas and tokens are there, whatever the LPs do", () => {
    const gas = at("gas", "confirmed")
    expect(gasAndTokensLanded([])).toBe(false)
    expect(gasAndTokensLanded([gas, at("token USDC", "sent"), at("token GHO", "confirmed")])).toBe(false)
    expect(gasAndTokensLanded([gas, at("token USDC", "failed"), at("token GHO", "confirmed"), at("Loop LP", "failed")])).toBe(true)
    expect(gasAndTokensLanded([at("gas", "sent"), at("token GHO", "confirmed")])).toBe(false)
  })
})

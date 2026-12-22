import { describe, expect, it } from "vitest"
import { GRANT_REASONS, grantLineLabel, grantLineRow, isGrantLine, lpLineName, plainGrantReason } from "../grant-lines"

const t = (key: string) => key

/** S7-02: a line reads as a person says it ("USDC / DAI LP", Uniswap v4), never as a pool id. */
describe("grantLineLabel", () => {
  it("names an LP by its pair, with its venue apart, so two LPs of one pair differ", () => {
    expect(grantLineLabel(lpLineName(["USDC", "DAI"], "Uniswap v4", false), t)).toEqual({ name: "USDC / DAI LP", venue: "Uniswap v4", symbols: ["USDC", "DAI"] })
    expect(grantLineLabel(lpLineName(["USDC", "DAI"], "Uniswap v4", true), t)).toMatchObject({ name: "USDC / DAI LP", venue: "Uniswap v4 Loop" })
    expect(grantLineLabel("gas", t).name).toBe("Test ETH")
    expect(grantLineLabel("token USDe", t)).toMatchObject({ name: "USDe", symbols: ["USDe"] })
    expect(grantLineLabel("stake GHO", t)).toMatchObject({ name: "GHO stake", venue: "Umbrella" })
  })

  it("never shows a raw id of a grant made before", () => {
    expect(grantLineLabel("Loop univ4-loop-USDC-DAI LP", t)).toMatchObject({ name: "USDC / DAI LP", venue: "Uniswap v4 Loop" })
    for (const line of ["Loop LP", "Uniswap v3 LP", "Market 3-105 LP", "Loop some-odd-pool-id LP"]) {
      const { name, venue = "" } = grantLineLabel(line, t)
      expect(`${name} ${venue}`).not.toMatch(/\d+-\d+|univ4-|odd/)
    }
  })
})

describe("plainGrantReason", () => {
  it("turns every raw error into a few plain words, and keeps them when read again", () => {
    const cases: [string, string][] = [
      ["execution reverted: UniswapV2: INSUFFICIENT_LIQUIDITY_MINTED URL: https://node.example/key", GRANT_REASONS.refused],
      ["HTTP request failed. Status: 429 URL: https://node.example/key", GRANT_REASONS.busy],
      ["Timed out while waiting for transaction with hash 0xab to be confirmed.", GRANT_REASONS.waiting],
      ["the faucet's USDC stock is 5, 10 is needed", GRANT_REASONS.stock],
      ["something else", GRANT_REASONS.other],
    ]
    for (const [raw, reason] of cases) {
      expect(plainGrantReason(raw)).toBe(reason)
      expect(plainGrantReason(reason)).toBe(reason)
    }
  })
})

describe("grant line rows", () => {
  it("puts each line in its row, and re-runs any line that sends something", () => {
    expect(["gas", "token USDC", "stake GHO", "Loop LP"].map(grantLineRow)).toEqual(["gas", "tokens", "positions", "positions"])
    expect(["gas", "token USDC", "stake GHO", "Loop LP"].every(isGrantLine)).toBe(true)
    expect(isGrantLine("check chain")).toBe(false)
  })
})

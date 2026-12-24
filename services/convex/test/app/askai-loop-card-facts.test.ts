// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { actionCardFacts, actionCardGuidance } from "../../convex/lib/askAI/actionIntent"
import { ungroundedNumbers } from "../../convex/lib/askAI/grounding"
import { owedInToken, shocksFromPrompt, standingContext, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"

const SNAPSHOT: SandboxSnapshot = {
  asOf: 1,
  netValueUsd: 30_000,
  walletUsd: 6_000,
  suppliedUsd: 0,
  borrowedUsd: 5_000,
  availableToBorrowUsd: 0,
  prices: [
    { symbol: "USDT", priceUsd: 0.99872 },
    { symbol: "GHO", priceUsd: 0.9994 },
  ],
  wallet: [{ symbol: "ETH", amount: 2, valueUsd: 6_000 }],
  lend: [],
  borrow: [
    { venue: "Uniswap v3", marketId: "m1", pair: "WETH / USDC", collateralUsd: 1_000, debtUsd: 249.68, availableUsd: 0, healthFactor: 2, debts: [{ symbol: "USDT", usd: 249.68 }] },
  ],
  loops: [{ pair: "Blue-chip Loop · ETH / GHO", marketId: "eth-gho", collateralUsd: 15_000, debtUsd: 5_000, debtSymbol: "GHO", leverage: 1.5, healthFactor: 2.4 }],
  markets: [
    { kind: "loop", name: "ETH / GHO", slug: "eth-gho", maxLeverage: 4, liquidationThresholdPct: 80 },
    { kind: "loop", name: "ETH / USDT", slug: "eth-usdt", maxLeverage: 3, liquidationThresholdPct: 80 },
    { kind: "loop", name: "CRV / crvUSD", slug: "crv-crvusd", maxLeverage: 3, liquidationThresholdPct: 70 },
  ],
}
const loop = (fields: object) => ({ type: "action" as const, product: "loop", kind: "loop", ...fields })

describe("a Loop reply states the card's own fee, debt and health factor", () => {
  it("a new loop pays the fee on the debt it adds, not on the dollars put in", () => {
    const facts = actionCardFacts(loop({ marketId: "eth-usdt", amount: "800", leverage: "3" }), SNAPSHOT)
    // The card's own figures for $800 at 3x: $1,593.62 of debt and a $1.59 fee, never $0.80.
    expect(facts).toMatchObject({ avanaFeeUsd: 1.59, loop: { leverage: 3, debtAddedUsd: 1_593.63, debtAfterUsd: 1_593.63, debtToken: "USDT", healthFactorAfter: 1.2 }, blockers: [] })
  })

  it("adding to a held loop counts its own equity and debt", () => {
    const facts = actionCardFacts(loop({ marketId: "eth-gho", amount: "1000", leverage: "2" }), SNAPSHOT)
    // Equity 10,000 + 1,000 at 2x owes about 11,000: about 6,000 more than now.
    expect(facts).toMatchObject({ avanaFeeUsd: 5.99, loop: { debtAddedUsd: 5_991.01, debtAfterUsd: 10_991.01, healthFactorBefore: 2.4, healthFactorAfter: 1.6 } })
  })

  it("a held loop with no multiple named keeps its own", () => {
    expect(actionCardFacts(loop({ marketId: "eth-gho", amount: "1000" }), SNAPSHOT).loop).toMatchObject({ leverage: 1.5, debtAfterUsd: 5_499.69 })
  })

  it("a new loop with no multiple named states the rate and what it is charged on", () => {
    const facts = actionCardFacts(loop({ marketId: "eth-usdt", amount: "800" }), SNAPSHOT)
    expect(facts.avanaFeeUsd).toBeUndefined()
    expect(actionCardGuidance(facts, true)).toContain("of the debt it adds")
  })

  it("stops at the market's highest multiple and says so", () => {
    const facts = actionCardFacts(loop({ marketId: "eth-usdt", amount: "100", leverage: "10" }), SNAPSHOT)
    expect(facts.loop).toMatchObject({ leverage: 3, cappedAtMax: true })
  })

  it("closing and deleveraging pay on the debt repaid", () => {
    expect(actionCardFacts({ ...loop({ marketId: "eth-gho" }), kind: "close" }, SNAPSHOT)).toMatchObject({ avanaFeeUsd: 5, loop: { debtRepaidUsd: 5_000, debtAfterUsd: 0 } })
    expect(actionCardFacts({ ...loop({ marketId: "eth-gho", leverage: "1.2" }), kind: "deleverage" }, SNAPSHOT)).toMatchObject({ avanaFeeUsd: 3, loop: { debtRepaidUsd: 3_000 } })
  })

  it("blocks when the wallet has too little, or nothing, of the collateral", () => {
    expect(actionCardFacts(loop({ marketId: "eth-usdt", amount: "9000", leverage: "2" }), SNAPSHOT).blockers[0]).toContain("Insufficient ETH")
    expect(actionCardFacts(loop({ marketId: "crv-crvusd", leverage: "2" }), SNAPSHOT).blockers[0]).toContain("Insufficient CRV")
  })
})

describe("a debt is given in its own token beside its dollars", () => {
  it("249.68 dollars of USDT is 250 USDT", () => {
    expect(owedInToken(SNAPSHOT, "USDT", 249.68)).toEqual({ owed: "250 USDT" })
    expect(owedInToken(SNAPSHOT, "BRETT", 10)).toEqual({})
    const standing = standingContext(SNAPSHOT) as { borrow: Array<{ debts: unknown[] }>; loops: unknown[] }
    expect(standing.borrow[0]!.debts[0]).toMatchObject({ owed: "250 USDT", usd: 249.68 })
    expect(standing.loops[0]).toMatchObject({ owed: "5,003 GHO", debtUsd: 5_000 })
  })
})

describe("a stress question moves every token it names", () => {
  it.each([
    ["What if Bitcoin and ether both lose 35%?", [["BTC", -0.35], ["ETH", -0.35]]],
    ["What happens if ETH and BTC both drop 20%?", [["ETH", -0.2], ["BTC", -0.2]]],
    ["If ETH falls 20% and BTC rises 10%, am I safe?", [["ETH", -0.2], ["BTC", 0.1]]],
    ["What would a 25% drop in ETH, WBTC and CRV do to my loops?", [["ETH", -0.25], ["WBTC", -0.25], ["CRV", -0.25]]],
    ["If the price of ethereum crashes by 40%", [["ETH", -0.4]]],
  ] as const)("%s", (prompt, shocks) => {
    expect(shocksFromPrompt(prompt)).toEqual(shocks.map(([symbol, change]) => ({ symbol, change })))
  })

  it("a pronoun is never a token", () => {
    expect(shocksFromPrompt("What if they both fall 30%?")).toEqual([])
    expect(shocksFromPrompt("What if it drops 30%?")).toEqual([])
  })
})

describe("a total of one token's rows is a figure from the data", () => {
  it("three GHO debts among other loops add up to a grounded total", () => {
    const loops = [
      { pair: "DAI / GHO", debtSymbol: "GHO", debtUsd: 17_524.6, owed: "17,524.6 GHO" },
      { pair: "ETH / GHO", debtSymbol: "GHO", debtUsd: 10_025.8, owed: "10,025.8 GHO" },
      { pair: "AAVE / GHO", debtSymbol: "GHO", debtUsd: 8_471.35, owed: "8,471.35 GHO" },
      { pair: "USDC / USDT", debtSymbol: "USDT", debtUsd: 12_836.09, owed: "12,852.54 USDT" },
    ]
    expect(ungroundedNumbers("Your loops owe 36,021.75 GHO in total.", { loops })).toEqual([])
    expect(ungroundedNumbers("Your loops owe 36,921.75 GHO in total.", { loops })).toEqual(["36,921.75"])
  })
})

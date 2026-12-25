// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { actionCardFacts, actionCardGuidance, cardNeedsAmount, withLoopLeverage } from "../../convex/lib/askAI/actionIntent"
import { isLoopRequest } from "../../convex/lib/askAI/domainGate"
import { loopProposal } from "../../convex/lib/askAI/pledge"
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
    { kind: "loop", name: "ETH / USDT", slug: "eth-usdt", maxLeverage: 3, openingLeverage: 2.55, liquidationThresholdPct: 80 },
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
    expect(facts).toMatchObject({ avanaFeeUsd: 5.98, loop: { debtAddedUsd: 5_983.52, debtAfterUsd: 10_983.52, healthFactorBefore: 2.4, healthFactorAfter: 1.6 } })
  })

  it("a loop with no multiple named opens at one, so a yes can run it", () => {
    // The card waits for its slider on a held loop: the multiple is named, a hundredth over its own at most.
    expect(withLoopLeverage(loop({ marketId: "eth-gho", amount: "1000" }), SNAPSHOT)).toMatchObject({ leverage: "1.5" })
    expect(withLoopLeverage(loop({ marketId: "eth-usdt", amount: "250" }), SNAPSHOT)).toMatchObject({ leverage: "2.55" })
    expect(actionCardFacts(withLoopLeverage(loop({ marketId: "eth-usdt", amount: "250" }), SNAPSHOT), SNAPSHOT)).toMatchObject({ avanaFeeUsd: 0.39, loop: { leverage: 2.55 } })
    // Nothing to put in, or a market whose opening multiple is not known: left to the card.
    expect(withLoopLeverage(loop({ marketId: "eth-gho" }), SNAPSHOT)).not.toHaveProperty("leverage")
    expect(withLoopLeverage(loop({ marketId: "crv-crvusd", amount: "5" }), SNAPSHOT)).not.toHaveProperty("leverage")
  })

  it("reads dollars added to a held loop as a Loop request on that loop", () => {
    const held = [{ pair: "ETH / GHO", marketId: "eth-gho", held: true }, { pair: "ETH / USDT", marketId: "eth-usdt" }]
    expect(isLoopRequest("Add $500 to my ETH/GHO loop")).toBe(true)
    expect(isLoopRequest("Add 500 USDC to Earn")).toBe(false)
    expect(loopProposal("Add $500 to my ETH/GHO loop", held)?.proposal).toMatchObject({ marketId: "eth-gho", amount: "500" })
    expect(loopProposal("Add $500 to my ETH loop", held)?.proposal).toMatchObject({ marketId: "eth-gho", amount: "500" })
  })

  it("says nothing of an amount, or of a yes, over a card with none", () => {
    const facts = actionCardFacts({ type: "action", product: "lend", kind: "deposit", assetId: "usdc" }, SNAPSHOT)
    expect(actionCardGuidance(facts, true, { unclear: true })).toMatch(/EMPTY.*two ways.*Never say a yes runs it/)
    expect(actionCardGuidance(facts, true, { unclear: false })).not.toContain("type yes")
  })

  it("asks how much only where the card still waits for it", () => {
    expect(cardNeedsAmount({ ...loop({ marketId: "eth-gho", leverage: "1.2" }), kind: "deleverage" })).toBe(false)
    expect(cardNeedsAmount({ ...loop({ marketId: "eth-gho" }), kind: "close" })).toBe(false)
    expect(cardNeedsAmount({ type: "action", product: "borrow", kind: "repay" })).toBe(true)
  })

  it("states a debt in its own token, as the card does", () => {
    const close = actionCardFacts({ ...loop({ marketId: "eth-gho" }), kind: "close" }, SNAPSHOT)
    expect(close.loop?.debtChange).toBe("5,003 GHO")
    expect(actionCardGuidance(close, true)).toContain("5,003 GHO ($5,000.00)")
  })

  it("a held loop with no multiple at all keeps its own", () => {
    expect(actionCardFacts(loop({ marketId: "eth-gho", amount: "1000" }), SNAPSHOT).loop).toMatchObject({ leverage: 1.5, debtAfterUsd: 5_496.56 })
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

  // The debt token of a loop named in the question took the fall too, so a loop that would be liquidated read as safe.
  it.each([
    ["What happens to my ETH/USDT loop if ETH falls 30%?", [["ETH", -0.3]]],
    ["How would my WBTC/USDT loop do if sol dropped 25%?", [["SOL", -0.25]]],
    ["My GHO debt: what if ETH falls 20%?", [["ETH", -0.2]]],
    ["ETH doesn't fall but BTC falls 10%", [["BTC", -0.1]]],
    ["What would a 30% drop in ETH do to my ETH/USDT loop?", [["ETH", -0.3]]],
    ["If ETH falls 20% and BTC 30%", [["ETH", -0.2], ["BTC", -0.3]]],
    ["What if ETH and BTC drop 20% and 30%", [["ETH", -0.2], ["BTC", -0.3]]],
    ["what if link drops 20%", [["LINK", -0.2]]],
    ["What if op drops 20%", [["OP", -0.2]]],
    ["what if pepe falls 20%", [["PEPE", -0.2]]],
    ["I supplied WBTC, what if it falls 20%", [["WBTC", -0.2]]],
    ["How is my ETH loop if the market falls 20%", []],
    // What already happened is not the question.
    ["ETH is up 5% today. What if it falls 20%?", [["ETH", -0.2]]],
    ["BTC fell 3% today. What if ETH falls 20%?", [["ETH", -0.2]]],
    ["in my ETH/BTC pool what if both fall 20%", [["ETH", -0.2], ["BTC", -0.2]]],
    ["If ETH falls in price by 7%", [["ETH", -0.07]]],
    ["¿Qué pasa con mi loop ETH/USDT si ETH cae un 20%?", [["ETH", -0.2]]],
    ["Was passiert, wenn ETH und BTC um 20% fallen?", [["ETH", -0.2], ["BTC", -0.2]]],
    ["如果ETH下跌20%会怎样？", [["ETH", -0.2]]],
    ["ETHが20%上昇したら？", [["ETH", 0.2]]],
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

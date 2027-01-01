// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { actionAskFromPrompt, actionCardFacts, ETH_SELL_REFUSED, LOOP_WHOLE_LP_NOTE, loopCardOn } from "../../convex/lib/askAI/actionIntent"
import { sellsGasEth } from "../../convex/lib/askAI/cardPolicy"
import { forNetwork, proposeAction, proposeSwap } from "../../convex/lib/askAI/actionTools"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { asksSafestLp } from "../../convex/lib/askAI/moneyWords"
import { loopProposal } from "../../convex/lib/askAI/pledge"
import { pageMarketsAnswer, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"
import { listedMarkets } from "../../convex/askAITools"

type Rows = Parameters<typeof pageMarketsAnswer>[0]
const lp = (collateral: string, spoke: string, maxLtvPct: number, liquidationThresholdPct: number, riskPremiumPct: number, borrowApyPct: number) => ({
  kind: "borrow" as const, name: "GHO", slug: `gho-${spoke}`, spoke, collateral, maxLtvPct, liquidationThresholdPct, riskPremiumPct, borrowApyPct,
})

describe("the lowest-risk LP is the one with the highest Max LTV", () => {
  const rows: Rows = [
    lp("AAVE / WETH", "Uniswap v3 Blue-Chip", 68, 75, 2.5, 3.1),
    lp("USDC / USDT", "Uniswap v4 Stable", 81, 90, 0.56, 5.4),
    lp("GHO / USDC", "Curve Stable", 81, 90, 0.68, 5.4),
  ]

  it.each(["What's the lowest-risk LP to borrow against?", "Which LP is the safest?", "What is the safest LP to pledge?", "lowest risk pool", "¿Cuál es el LP más seguro?", "Quel est le LP le moins risqué ?", "风险最低的LP是哪个"])("%s", (prompt) => {
    expect(asksSafestLp(prompt)).toBe(true)
    expect(routeAskAITurn(prompt)).toMatchObject({ intent: "market", tools: ["search_markets"] })
    const answer = pageMarketsAnswer(rows, prompt)
    expect(answer.markets.map((row) => (row as { collateral?: string }).collateral)).toEqual(["USDC / USDT", "GHO / USDC", "AAVE / WETH"])
    const note = answer.note.join("\n")
    expect(note).toContain("highest Max LTV is 81%: USDC / USDT on Uniswap v4 Stable, GHO / USDC on Curve Stable.")
    expect(note).not.toContain("best first")
  })

  it("leaves the asker's own LPs, Earn and Loop to their own answers", () => {
    for (const prompt of ["What's my safest LP?", "safest pool to deposit in", "What is the safest loop?", "Which LP pays the most?"]) expect(asksSafestLp(prompt)).toBe(false)
  })
})

describe("the borrow risk premium is answered in any language", () => {
  const rows: Rows = [
    { kind: "borrow", name: "GHO", slug: "a", spoke: "Uniswap v4 Stable", borrowApyPct: 5.02, riskPremiumMinPct: 0.56, riskPremiumMaxPct: 0.68 },
    { kind: "borrow", name: "GHO", slug: "b", spoke: "Uniswap v3 Blue-Chip", borrowApyPct: 5.02, riskPremiumMinPct: 1.2, riskPremiumMaxPct: 2.54 },
    { kind: "borrow", name: "USDC", slug: "c", spoke: "Uniswap v4 Stable", borrowApyPct: 4.1, riskPremiumPct: 0.4 },
  ]
  it.each(["¿Cuál es la prima de riesgo para pedir prestado GHO contra LPs estables?", "¿Qué prima de riesgo tiene GHO con LPs estables?", "What is the GHO borrow risk premium against stable LPs?"])("%s", (prompt) => {
    expect(routeAskAITurn(prompt).tools).toEqual(["search_markets"])
    const note = pageMarketsAnswer(rows, prompt).note.join("\n")
    expect(note).toContain("GHO on Uniswap v4 Stable +0.56% to +0.68%")
    expect(note).not.toContain("Blue-Chip +")
  })
})

describe("a card is one its network's form can run", () => {
  it("a Loop on a chain carries the multiple alone", () => {
    const pick = loopProposal("Loop $50 on USDC/USDT at 2x", [{ pair: "USDC / USDT", marketId: "usdc-usdt" }])!
    expect(pick.proposal).toMatchObject({ amount: "50", leverage: "2" })
    expect(loopCardOn(pick.proposal, true)).toBe(pick.proposal)
    expect(loopCardOn(pick.proposal, false)).not.toHaveProperty("amount")
    expect(loopCardOn(pick.proposal, false)).toMatchObject({ leverage: "2", marketId: "usdc-usdt" })
    const proposed = proposeAction({ product: "loop", kind: "loop", marketId: "usdc-usdt", amount: "50" })
    expect(forNetwork(proposed, false)).toMatchObject({ proposed: true, amountNote: LOOP_WHOLE_LP_NOTE })
    expect(forNetwork(proposed, false)).not.toHaveProperty("amount")
    expect(forNetwork(proposed, true)).toBe(proposed)
  })

  it("a Loop on a chain needs a pledged LP, never a token in the wallet", () => {
    const wallet: SandboxSnapshot = {
      asOf: 1, source: "wallet", netValueUsd: 0, walletUsd: 0, suppliedUsd: 0, borrowedUsd: 0, availableToBorrowUsd: 0, wallet: [], lend: [], loops: [], borrow: [],
      markets: [{ kind: "loop", name: "ETH / USDT", slug: "eth-usdt" }],
    }
    const card = { type: "action" as const, product: "loop", kind: "loop", marketId: "eth-usdt", leverage: "2" }
    expect(actionCardFacts(card, wallet).blockers).toEqual(["No ETH / USDT LP is pledged yet: they get or pledge one first"])
    const pledged = { ...wallet, borrow: [{ venue: "Uniswap v4", pair: "WETH / USDT", collateralUsd: 100, debtUsd: 0, availableUsd: 50, debts: [] }] }
    expect(actionCardFacts(card, pledged).blockers).toEqual([])
  })

  it("ETH is never sold on Sepolia, and is in the Sandbox", () => {
    const ask = actionAskFromPrompt("Swap 0.02 ETH to USDC")!
    expect(sellsGasEth(ask, false)).toBe(true)
    expect(sellsGasEth(ask, true)).toBe(false)
    expect(sellsGasEth({ type: "swap", from: "weth" }, false)).toBe(false)
    expect(forNetwork(proposeSwap({ from: "eth", to: "usdc", amount: "0.02" }), false)).toEqual({ proposed: false, message: ETH_SELL_REFUSED })
  })
})

// On Sepolia it could not say whether a market exists: it only had the rows the question matched.
describe("the markets a network lists", () => {
  it("names every market by page, each once", () => {
    const listed = listedMarkets([
      { scope: "lend", name: "USDC", symbol: "USDC" },
      { scope: "lend", name: "USDC", symbol: "USDC" },
      { scope: "pool", name: "WETH/USDC", symbol: "WETH/USDC" },
      { scope: "asset", name: "GHO", symbol: "GHO" },
      { scope: "multiply", name: "USDT / WETH", symbol: "USDT / WETH" },
    ])
    expect(listed).toEqual({ earn: ["USDC"], borrowAgainstLps: ["WETH/USDC"], leverage: ["USDT / WETH"] })
  })
})

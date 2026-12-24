// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { closestToLiquidation, sandboxPositionRisk, sandboxStress, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"

/**
 * "Which position is closest to liquidation?" (23 Dec live check): the answer named the AURA / WETH Borrow account at
 * 40.02 while a CRV / crvUSD Loop sat at 1.79 and the risk card beside it read 1.80. Loops count too.
 */
const snapshot = (over: Partial<SandboxSnapshot> = {}): SandboxSnapshot => ({
  asOf: 1,
  netValueUsd: 1_000_000,
  walletUsd: 0,
  suppliedUsd: 0,
  borrowedUsd: 125_000,
  availableToBorrowUsd: 43_000,
  lowestHealthFactor: 1.79,
  lowestHealthWhere: "CRV / crvUSD",
  wallet: [],
  lend: [],
  borrow: [
    { venue: "Balancer Weighted LPs", pair: "AURA / WETH", collateralUsd: 8_761, debtUsd: 150, availableUsd: 4_975, healthFactor: 40.02, debts: [] },
    { venue: "Curve Correlated LPs", pair: "weETH / WETH", collateralUsd: 10_529, debtUsd: 0, availableUsd: 9_093, debts: [] },
  ],
  loops: [
    { pair: "Loop · CRV / crvUSD", collateralUsd: 60_000, debtUsd: 40_000, debtSymbol: "crvUSD", leverage: 3, healthFactor: 1.79 },
    { pair: "Loop · UNI / USDC", collateralUsd: 50_000, debtUsd: 30_000, debtSymbol: "USDC", leverage: 2.5, healthFactor: 1.93 },
  ],
  ...over,
})

describe("the position closest to liquidation", () => {
  it("counts Loops as well as Borrow accounts", () => {
    expect(closestToLiquidation(snapshot())).toEqual({ product: "loop", pair: "Loop · CRV / crvUSD", healthFactor: 1.79 })
    expect(sandboxPositionRisk(snapshot()).closestToLiquidation).toMatchObject({ healthFactor: 1.79 })
  })

  it("is the Borrow account when it is the lowest", () => {
    expect(closestToLiquidation(snapshot({ loops: [], lowestHealthFactor: 40.02, lowestHealthWhere: "AURA / WETH" }))).toEqual({ product: "borrow", pair: "AURA / WETH", healthFactor: 40.02 })
  })

  it("takes the Portfolio's own lowest when no row is lower", () => {
    expect(closestToLiquidation(snapshot({ loops: [], lowestHealthFactor: 1.5, lowestHealthWhere: "Somewhere" }))).toEqual({
      product: null,
      pair: "Somewhere",
      healthFactor: 1.5,
    })
  })

  it("gives the health factor to two decimals, as the card shows it", () => {
    const loops = [{ pair: "Loop · CRV / crvUSD", collateralUsd: 1, debtUsd: 1, debtSymbol: "crvUSD", leverage: 3, healthFactor: 1.7878012296701364 }]
    expect(closestToLiquidation(snapshot({ loops, lowestHealthFactor: 1.7878012296701364 }))?.healthFactor).toBe(1.79)
  })

  it("is null with no debt anywhere", () => {
    expect(closestToLiquidation(snapshot({ borrow: [], loops: [], lowestHealthFactor: undefined, lowestHealthWhere: undefined }))).toBeNull()
  })
})

describe("the question reaches the risk read", () => {
  it.each(["Which position is closest to liquidation?", "closest to liquidation?", "what's my lowest health factor", "which is my riskiest position"])("%s", async (prompt) => {
    const { routeAskAITurn } = await import("../../convex/lib/askAI/domainGate")
    expect(routeAskAITurn(prompt).intent).toBe("risk")
  })

  it.each(["How does liquidation work on Avana?", "what is a health factor"])("%s stays an explainer", async (prompt) => {
    const { routeAskAITurn } = await import("../../convex/lib/askAI/domainGate")
    expect(routeAskAITurn(prompt).intent).not.toBe("risk")
  })
})

describe("a stress test names the closest position", () => {
  // 24 Dec localhost: "would my closest position get liquidated if ETH drops 40%?" named the loop the move hits
  // hardest while the card's lowest health factor, 1.79, was a CRV loop the move never touches.
  it("is the lowest health factor today, with whether the move touches it", () => {
    const { stress } = sandboxStress(snapshot(), [{ symbol: "ETH", change: -0.4 }])
    expect(stress.closestToLiquidationNow).toMatchObject({ healthFactorBefore: 1.79, healthFactorAfter: 1.79, exposed: false })
    expect(stress.closestToLiquidationNow?.where).toContain("CRV / crvUSD")
    expect(stress.closestToLiquidationAfter?.healthFactorAfter).toBe(stress.lowestHealthFactorAfter)
  })
})

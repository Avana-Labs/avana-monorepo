import { describe, expect, it } from "vitest"
import { applyMultiplyAction, simulateMultiply, simulateReleverage } from "@sandbox/app/lib/multiply-engine"
import { EXAMPLE_ETH_USDT_MARKET, makeExampleMultiplySystemState } from "./fixtures"

const market = EXAMPLE_ETH_USDT_MARKET
const price = market.collateralAsset.priceUsd
const equity = (side: { collateralValueUsd: number; debtValueUsd: number }) => side.collateralValueUsd - side.debtValueUsd

/** A loop opened with $5,000 at `multiplier`, and what its swaps cost. */
function opened(multiplier: number) {
  const simulation = simulateMultiply({ market, collateralAmount: 5_000 / price, selectedMultiplier: multiplier })
  const base = Object.values(makeExampleMultiplySystemState().positions)[0]!
  return {
    costUsd: 5_000 - equity(simulation.after),
    position: { ...base, marketId: market.id, ...simulation.after, multiplier: simulation.after.multiplier },
  }
}

describe("what a change to an open loop costs", () => {
  it("charges the swaps of the newly borrowed amount only when collateral is added", () => {
    const { position, costUsd } = opened(2)
    const topUp = simulateReleverage({ market, position, selectedMultiplier: 2, addCollateralAmount: 1_000 / price })
    const newDebt = topUp.after.debtValueUsd - topUp.before.debtValueUsd
    const cost = equity(topUp.before) + 1_000 - equity(topUp.after)
    expect(topUp.validation.allowed).toBe(true)
    expect(newDebt).toBeGreaterThan(900)
    expect(newDebt).toBeLessThan(1_100)
    expect(cost).toBeCloseTo(newDebt * topUp.economics.priceImpactPct, 6)
    // A fifth of what the $5,000 opening cost, not more than it.
    expect(cost).toBeLessThan(costUsd * 0.25)
    expect(topUp.after.multiplier).toBeCloseTo(2, 2)
  })

  it("charges the swaps of the newly borrowed amount only when the leverage is raised", () => {
    const { position } = opened(1.5)
    const raise = simulateReleverage({ market, position, selectedMultiplier: 2 })
    const newDebt = raise.after.debtValueUsd - raise.before.debtValueUsd
    expect(equity(raise.before) - equity(raise.after)).toBeCloseTo(newDebt * raise.economics.priceImpactPct, 6)
    expect(raise.after.multiplier).toBeCloseTo(2, 2)
  })

  it("costs nothing to add collateral without borrowing more", () => {
    const { position } = opened(2)
    const kept = (position.collateralValueUsd + 1_000) / (equity(position) + 1_000)
    const topUp = simulateReleverage({ market, position, selectedMultiplier: kept, addCollateralAmount: 1_000 / price })
    expect(equity(topUp.after)).toBeCloseTo(equity(position) + 1_000, 1)
    expect(topUp.after.debtValueUsd).toBeCloseTo(position.debtValueUsd, 1)
  })

  it("repays debt with added collateral when the target is under the leverage it leaves", () => {
    const { position } = opened(2)
    const topUp = simulateReleverage({ market, position, selectedMultiplier: 1.68, addCollateralAmount: 1_000 / price })
    const repaid = position.debtValueUsd - topUp.after.debtValueUsd
    expect(repaid).toBeGreaterThan(0)
    expect(topUp.after.multiplier).toBeCloseTo(1.68, 3)
    expect(equity(position) + 1_000 - equity(topUp.after)).toBeLessThan(repaid * 0.01)
  })

  it("leaves the engine's position on the figures the simulation gave", () => {
    const { position } = opened(1.5)
    const state = makeExampleMultiplySystemState()
    state.positions = { [position.id]: position }
    const raise = simulateReleverage({ market: state.markets[market.id]!, position, selectedMultiplier: 2 })
    const next = applyMultiplyAction(state, {
      type: "multiply",
      walletId: position.walletId,
      marketId: market.id,
      collateralAmount: 1,
      selectedMultiplier: 2,
      releverage: true,
    })
    expect(next.positions[position.id]!.debtValueUsd).toBeCloseTo(raise.after.debtValueUsd, 6)
    expect(next.positions[position.id]!.collateralValueUsd).toBeCloseTo(raise.after.collateralValueUsd, 6)
  })
})

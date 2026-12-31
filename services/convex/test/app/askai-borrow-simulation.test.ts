import { describe, expect, it } from "vitest"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { borrowAskOf, sandboxBorrowSimulation, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"

/** A GHO loan at health factor 1.80 and a second account with no debt. */
const snapshot: SandboxSnapshot = {
  asOf: 1_797_500_000_000,
  netValueUsd: 50_000,
  walletUsd: 10_000,
  suppliedUsd: 0,
  borrowedUsd: 10_000,
  availableToBorrowUsd: 8_000,
  lowestHealthFactor: 1.8,
  wallet: [],
  lend: [],
  prices: [{ symbol: "GHO", priceUsd: 1 }],
  borrow: [
    {
      venue: "Uniswap v3",
      marketId: "uni-v3-weth-usdc",
      pair: "WETH / USDC",
      collateralUsd: 22_500,
      debtUsd: 10_000,
      availableUsd: 6_000,
      healthFactor: 1.8,
      borrowApyPct: 5,
      debts: [{ symbol: "GHO", usd: 10_000, borrowApyPct: 5 }],
    },
    { venue: "Curve Stable", marketId: "curve-usdc-usdt", pair: "USDC / USDT", collateralUsd: 5_000, debtUsd: 0, availableUsd: 2_000, debts: [] },
  ],
  loops: [],
}

const question = "What would my health factor be if I borrow $3,000 more GHO? Show the simulation"

describe("Ask AI borrow simulation", () => {
  it("reads the amount, the dollar sign and the token of the question", () => {
    expect(borrowAskOf(question)).toEqual({ amount: 3_000, usd: true, symbol: "gho" })
    expect(borrowAskOf("what if I borrow 2.5k usdc")).toEqual({ amount: 2_500, usd: false, symbol: "usdc" })
    expect(borrowAskOf("what is my health factor")).toBeNull()
  })

  it("routes the question to the simulation, never to an action card", () => {
    expect(routeAskAITurn(question).intent).toBe("borrow_simulation")
  })

  it("borrowing more lowers the health factor, on the account that owes the token", () => {
    const read = sandboxBorrowSimulation(snapshot, { additionalBorrowAmount: 3_000, borrowAsset: "gho", usd: true }, question)
    if (!("simulation" in read)) throw new Error("no simulation")
    expect(read.position.pair).toBe("WETH / USDC")
    // 1.80 × 10,000 / 13,000
    expect(read.simulation.current.healthFactor).toBe(1.8)
    expect(read.simulation.projected.healthFactor).toBe(1.38)
    expect(read.simulation.projected.healthFactor).toBeLessThan(read.simulation.current.healthFactor!)
    expect(read.simulation.projected.ltv).toBeGreaterThan(read.simulation.current.ltv)
    expect(read.simulation.remainingBorrowCapacityUsd).toBe(3_000)
    expect(read.interestProjection).toMatchObject({ days: 365, incrementalInterestUsd: 150, totalProjectedInterestUsd: 650 })
  })

  it("says when the amount is more than the position can still borrow", () => {
    const read = sandboxBorrowSimulation(snapshot, { additionalBorrowAmount: 7_000, borrowAsset: "gho" })
    if (!("simulation" in read)) throw new Error("no simulation")
    expect(read.simulation).toMatchObject({ overAvailable: true, availableUsd: 6_000, remainingBorrowCapacityUsd: 0 })
  })

  it("a first borrow on an account with no debt starts from no health factor", () => {
    const read = sandboxBorrowSimulation(
      { ...snapshot, markets: [{ collateral: "USDC / USDT", liquidationThresholdPct: 90 }] as never },
      { additionalBorrowAmount: 1_000, positionId: "curve-usdc-usdt", usd: true },
    )
    if (!("simulation" in read)) throw new Error("no simulation")
    expect(read.simulation.current.healthFactor).toBeNull()
    expect(read.simulation.projected.healthFactor).toBe(4.5)
  })
})

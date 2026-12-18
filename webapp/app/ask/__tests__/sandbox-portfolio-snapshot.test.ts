import { describe, expect, it } from "vitest"
import { buildSandboxSnapshot, type SandboxSnapshotInput } from "../sandbox-portfolio-snapshot"

const FIGURES: SandboxSnapshotInput["figures"] = {
  netValueUsd: 12_500,
  netApyPct: 4.2,
  suppliedUsd: 7_300,
  suppliedApyPct: 3.9,
  borrowedUsd: 4_000,
  borrowedCaption: "GHO · 6.1% APR",
  lowestHealthFactor: 1.62,
  lowestHealthWhere: "Uniswap v3",
  availableToBorrowUsd: 1_500,
  spokeCount: 1,
}

function input(overrides: Partial<SandboxSnapshotInput> = {}): SandboxSnapshotInput {
  return {
    figures: FIGURES,
    walletUsd: 2_000,
    holdings: [
      { symbol: "USDC", balance: 2_000, valueUsd: 2_000 },
      { symbol: "DUST", balance: 1, valueUsd: 0 },
    ],
    supplies: [
      { symbol: "USDC", balance: 5_000, suppliedUsd: 5_000, apyPct: 5 },
      { symbol: "WETH", balance: 0, suppliedUsd: 0, apyPct: 2 },
    ],
    groups: [
      {
        spokeId: "spoke-1",
        venue: "Uniswap v3",
        hub: "hub",
        lowestHealthFactor: 1.62,
        collateralUsd: 8_000,
        borrowedUsd: 3_000,
        availableUsd: 1_500,
        accounts: [
          {
            accountId: "weth-usdc",
            supply: { pool: { name: "WETH / USDC" } },
            debts: [{ debtAssetSymbol: "GHO", borrowedUsd: 3_000, borrowApr: 6.1, pool: { name: "WETH / USDC" } }],
            healthFactor: 1.62,
            collateralUsd: 8_000,
            borrowedUsd: 3_000,
            availableUsd: 1_500,
          },
        ],
      },
    ] as unknown as SandboxSnapshotInput["groups"],
    loops: [
      {
        position: { collateralValueUsd: 4_000, debtValueUsd: 1_000, leverage: 1.33, healthFactor: null },
        market: { category: "stable", pairLabel: "USDC/USDT", debt: { symbol: "GHO" } },
      },
    ] as unknown as SandboxSnapshotInput["loops"],
    now: 1_765_000_000_000,
    ...overrides,
  }
}

describe("buildSandboxSnapshot", () => {
  it("carries the Portfolio's hero figures and its non-empty rows", () => {
    const snapshot = buildSandboxSnapshot(input())
    expect(snapshot).toMatchObject({
      asOf: 1_765_000_000_000,
      netValueUsd: 12_500,
      walletUsd: 2_000,
      suppliedUsd: 7_300,
      borrowedUsd: 4_000,
      availableToBorrowUsd: 1_500,
      lowestHealthFactor: 1.62,
      lowestHealthWhere: "Uniswap v3",
    })
    expect(snapshot.wallet).toEqual([{ symbol: "USDC", amount: 2_000, valueUsd: 2_000 }])
    expect(snapshot.lend).toEqual([{ symbol: "USDC", amount: 5_000, valueUsd: 5_000, apyPct: 5 }])
    expect(snapshot.borrow).toEqual([
      {
        venue: "Uniswap v3",
        marketId: "weth-usdc",
        pair: "WETH / USDC",
        collateralUsd: 8_000,
        debtUsd: 3_000,
        availableUsd: 1_500,
        healthFactor: 1.62,
        debts: [{ symbol: "GHO", usd: 3_000, aprPct: 6.1 }],
      },
    ])
    expect(snapshot.loops).toHaveLength(1)
    expect(snapshot.loops[0]).toMatchObject({ pair: "Stable Loop · USDC/USDT", collateralUsd: 4_000, debtUsd: 1_000, debtSymbol: "GHO", leverage: 1.33 })
    // No debt, no health factor: left out, never sent as null or Infinity.
    expect(snapshot.loops[0]?.healthFactor).toBeUndefined()
  })

  it("sends no Activity field without rows, so an older backend still takes the question", () => {
    expect("activity" in buildSandboxSnapshot({ ...input(), activity: [] })).toBe(false)
  })

  it("stays inside the server's bounds", () => {
    const many = Array.from({ length: 60 }, (_, index) => ({ symbol: `T${index}`, balance: 1, valueUsd: 1 }))
    const snapshot = buildSandboxSnapshot(
      input({
        holdings: many,
        figures: { ...FIGURES, lowestHealthFactor: Number.POSITIVE_INFINITY, lowestHealthWhere: "x".repeat(200) },
      }),
    )
    expect(snapshot.wallet).toHaveLength(40)
    expect(snapshot.lowestHealthFactor).toBeUndefined()
    expect(snapshot.lowestHealthWhere).toHaveLength(80)
  })
})

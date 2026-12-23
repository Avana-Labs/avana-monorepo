import { describe, expect, it } from "vitest"
import { buildSandboxSnapshot, snapshotBeforeMarkets, snapshotForOlderBackend, snapshotWhenRead, walletLpRows, type SandboxSnapshotInput } from "../sandbox-portfolio-snapshot"

const FIGURES: SandboxSnapshotInput["figures"] = {
  netValueUsd: 12_500,
  netApyPct: 4.2,
  suppliedUsd: 7_300,
  suppliedApyPct: 3.9,
  borrowedUsd: 4_000,
  borrowedCaption: "GHO · 6.1% APY",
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

describe("the wallet's unpledged LPs", () => {
  const state = {
    accounts: { "0xabc": { walletLpBalancesUsd6: { "sepolia-market-3-1": 1_979_715_000n, "sepolia-market-3-7": 2_500_000_000n, dust: 10n, gone: 5_000_000n } } },
    markets: {
      "sepolia-market-3-1": { display: { name: "USDC / USDT", venue: "Uniswap v4" }, spokeName: "Uniswap v4 Stable", riskConfig: { collateralFactorWad: 900_000_000_000_000_000n } },
      "sepolia-market-3-7": { display: { name: "USDC / WETH", venue: "Uniswap v4" }, riskConfig: { collateralFactorWad: 800_000_000_000_000_000n } },
      dust: { display: { name: "Dust", venue: "x" }, riskConfig: { collateralFactorWad: 0n } },
    },
  } as unknown as Parameters<typeof walletLpRows>[0]

  it("reads them from the Borrow session with what each could borrow at a health factor of 1.10", () => {
    const rows = walletLpRows(state, "0xabc")
    expect(rows.map((row) => [row.pair, row.venue, row.valueUsd])).toEqual([
      ["USDC / WETH", "Uniswap v4", 2_500],
      ["USDC / USDT", "Uniswap v4 Stable", 1_979.715],
    ])
    expect(rows[1]!.canBorrowUsd).toBeCloseTo((1_979.715 * 0.9) / 1.1, 6)
    expect(walletLpRows(state, null)).toEqual([])
  })

  it("sends an empty list for none, nothing while they load, and drops the field for an older backend", () => {
    expect(buildSandboxSnapshot(input({ walletLps: [] })).walletLps).toEqual([])
    const loading = buildSandboxSnapshot(input({ notReadYet: ["wallet LPs"] }))
    expect("walletLps" in loading).toBe(false)
    expect(loading.notReadYet).toEqual(["wallet LPs"])
    const older = snapshotForOlderBackend(buildSandboxSnapshot(input({ walletLps: walletLpRows(state, "0xabc") })))
    expect("walletLps" in older).toBe(false)
    expect("marketId" in older.loops[0]!).toBe(false)
  })

  it("counts every LP past the rows it sends, and leaves the totals and markets out for an older backend", () => {
    const many = Array.from({ length: 43 }, (_, i) => ({ pair: "USDC / USDT", venue: "Uniswap v4", marketId: `m-${i}`, valueUsd: 100, canBorrowUsd: 50 }))
    const snapshot = buildSandboxSnapshot(input({ walletLps: many }))
    expect(snapshot.walletLps).toHaveLength(40)
    expect(snapshot.walletLpTotals).toEqual({ count: 43, valueUsd: 4_300, canBorrowUsd: 2_150 })
    const withMarkets = {
      ...snapshot,
      markets: [
        { kind: "borrow" as const, name: "WBTC", slug: "uni-v2:wbtc", borrowAprPct: 3.1 },
        { kind: "loop" as const, name: "ETH / USDT", slug: "eth-usdt--usdt", netApyPct: 83.1, targetLeverage: 2.55, borrowApyPct: 3.77 },
      ],
    }
    // A backend from before the Loop figures keeps every market row, in the shape its validator takes.
    const before = snapshotBeforeMarkets(withMarkets)
    expect(before.markets).toEqual([
      { kind: "borrow", name: "WBTC", slug: "uni-v2:wbtc", borrowAprPct: 3.1 },
      { kind: "loop", name: "ETH / USDT", slug: "eth-usdt--usdt", borrowAprPct: 3.77 },
    ])
    expect(before.walletLpTotals).toEqual(snapshot.walletLpTotals)
    const older = snapshotForOlderBackend(withMarkets)
    expect("markets" in older || "walletLpTotals" in older || "walletLps" in older).toBe(false)
  })
})

describe("a question sent before the positions have loaded", () => {
  const snapshot = buildSandboxSnapshot(input())
  it("waits for them when it is about the asker's money, and sends any other question at once", async () => {
    let ready: typeof snapshot | null = null
    setTimeout(() => (ready = snapshot), 40)
    expect(await snapshotWhenRead(() => ready, "Do I have a loop open?", { expected: true, waitMs: 1_000, everyMs: 5 })).toBe(snapshot)
    ready = null
    expect(await snapshotWhenRead(() => ready, "price of ETH", { expected: true, waitMs: 1_000, everyMs: 5 })).toBeNull()
    expect(await snapshotWhenRead(() => ready, "my loops", { expected: false, waitMs: 1_000, everyMs: 5 })).toBeNull()
  })
  it("sends what there is once the wait is over", async () => {
    const partial = { ...snapshot, notReadYet: ["loops"] }
    expect(await snapshotWhenRead(() => partial, "my loops", { expected: true, waitMs: 20, everyMs: 5 })).toBe(partial)
  })
})

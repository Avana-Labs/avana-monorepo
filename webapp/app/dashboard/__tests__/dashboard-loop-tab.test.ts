import { describe, expect, it } from "vitest"
import { buildDashboardLoopRows, loopBalanceRow } from "@/app/dashboard/dashboard-loop-tab"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"

function market(id: string, debtSymbol: string, reserveId: string): LoopMarket {
  return {
    id,
    poolSlug: "usdc-usdt",
    marketId: "1",
    pairLabel: "USDC / USDT",
    token0: { symbol: "USDC" },
    token1: { symbol: "USDT" },
    debt: { symbol: debtSymbol, reserveId, borrowApy: 0.05 },
    swapFeeApr: 0.1,
    bands: [{ marketId: "1", swapFeeApr: 0.2 }],
  } as unknown as LoopMarket
}

function position(partial: Partial<LoopPosition>): LoopPosition {
  return {
    id: "loop:1:1:a",
    marketSlug: "usdc-usdt",
    chainId: 1,
    marketId: "1",
    collateralValueUsd: 3000,
    debtValueUsd: 2000,
    healthFactor: 1.4,
    leverage: 3,
    debtReserveIds: [],
    sharesAccount: false,
    ...partial,
  } as LoopPosition
}

describe("Dashboard Loop tab rows", () => {
  const markets = [market("usdc-usdt-usdc", "USDC", "r-usdc"), market("usdc-usdt-gho", "GHO", "r-gho")]

  it("shows a loop in the market of the debt it owes, at its band's fees and its own leverage", () => {
    const [row] = buildDashboardLoopRows([position({ debtReserveIds: ["r-usdc"] })], markets)
    expect(row.market.id).toBe("usdc-usdt-usdc")
    // 20% × 3 − 5% × 2
    expect(row.netApyPct).toBeCloseTo(50)
  })

  it("falls back to the GHO market and leaves out NFTs without debt or outside a Loop pool", () => {
    const rows = buildDashboardLoopRows(
      [
        position({}),
        position({ id: "b", debtValueUsd: 0, leverage: 1 }),
        position({ id: "c", marketSlug: "eth-usdc" }),
      ],
      markets,
    )
    expect(rows.map((row) => row.market.id)).toEqual(["usdc-usdt-gho"])
  })

  it("groups NFTs of a shared account and carries the Sandbox opening time into the balance row", () => {
    const [shared] = buildDashboardLoopRows([position({ sharesAccount: true })], markets)
    expect(loopBalanceRow(shared).accountKey).toBe("1:1")
    const [sandbox] = buildDashboardLoopRows([position({ openedAtMs: 1_000 })], markets)
    expect(loopBalanceRow(sandbox)).toMatchObject({ accountKey: "loop:1:1:a", openedAtMs: 1_000 })
    expect(loopBalanceRow(shared)).not.toHaveProperty("openedAtMs")
  })
})

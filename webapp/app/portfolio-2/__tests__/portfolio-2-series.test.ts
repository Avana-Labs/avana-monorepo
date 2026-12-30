import { describe, expect, it } from "vitest"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { accountScopeKey, sumAccountSeries } from "../chart/use-borrow-history"
import { groupLoopsBySpoke, loopKindLabel, loopsNetApyPct } from "../loop-groups"

describe("sumAccountSeries", () => {
  it("sums accounts per day and carries a balance forward over days it has no point", () => {
    const series = sumAccountSeries(
      [
        { points: [{ t: 1, v: "100000000" }, { t: 3, v: "300000000" }] },
        { points: [{ t: 2, v: "50000000" }] },
        null,
        undefined,
      ],
      (time) => `d${time}`,
    )
    expect(series).toEqual([
      { time: 1, value: 1, label: "d1" },
      { time: 2, value: 1.5, label: "d2" },
      { time: 3, value: 3.5, label: "d3" },
    ])
  })

  it("keys an account by chain, Spoke and proxy", () => {
    expect(accountScopeKey({ chainId: 1, spoke: "0xAB", proxy: "0xCD" })).toBe("1:0xab:0xcd")
  })
})

function loop(id: string, poolSlug: string, hf: number | null, collateral: number, debt: number, netApyPct: number) {
  return {
    position: { id, healthFactor: hf, collateralValueUsd: collateral, debtValueUsd: debt },
    market: { id: `m-${id}`, poolSlug, category: "stable", hubLabel: "Ethereum Hub", chainId: 1 },
    netApyPct,
  } as unknown as DashboardLoopRow
}

describe("groupLoopsBySpoke", () => {
  it("groups loops by their pool's Spoke, riskiest first", () => {
    const groups = groupLoopsBySpoke(
      [loop("a", "p1", 2, 10_000, 5_000, 10), loop("b", "p1", 1.25, 15_200, 11_580, 12.4), loop("c", "p2", 3, 5_000, 1_000, 8)],
      (slug) => ({ spokeId: slug === "p1" ? "s1" : "s2", venue: "Uniswap v4", hub: "Ethereum Hub" }),
    )
    expect(groups.map((group) => group.spokeId)).toEqual(["s1", "s2"])
    expect(groups[0].loops.map((row) => row.position.id)).toEqual(["b", "a"])
    expect(groups[0].lowestHealthFactor).toBe(1.25)
    expect(groups[0].equityUsd).toBe(8_620)
  })

  it("weights net APY by equity and names the loop kind", () => {
    expect(loopsNetApyPct([loop("a", "p", 2, 200, 100, 10), loop("b", "p", 2, 400, 100, 20)])).toBeCloseTo(17.5)
    expect(loopsNetApyPct([])).toBeNull()
    expect(loopKindLabel({ category: "stable" })).toBe("Stable Leverage")
    expect(loopKindLabel({ category: null })).toBe("Leverage")
  })
})

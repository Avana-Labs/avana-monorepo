import { describe, expect, it } from "vitest"
import { loopKindGroups } from "../tabs/loop-tab"

const row = (id: string, category: string | undefined, collateral: number, debt: number) =>
  ({
    position: { id, collateralValueUsd: collateral, debtValueUsd: debt, healthFactor: 2 },
    market: { id: `m-${id}`, category, pairLabel: id },
  }) as never

describe("Portfolio's My loops by kind (Josue, 22 Dec)", () => {
  it("draws one table per kind, in the Loop page's order, with each kind's loops and equity", () => {
    const groups = loopKindGroups([
      row("crv", "blue-chip", 100, 40),
      row("eth-wsteth", "smart", 50, 10),
      row("dai-gho", "stable", 30, 10),
      row("aave", "blue-chip", 20, 5),
    ])
    expect(groups.map((group) => group.title)).toEqual(["Stable Loops", "Blue-chip Loops", "Smart Loops"])
    expect(groups[1]!.rows.map((r: { position: { id: string } }) => r.position.id)).toEqual(["crv", "aave"])
    expect(groups.every((group) => group.equityUsd > 0)).toBe(true)
  })

  it("leaves out a kind the wallet holds none of, and keeps a loop of no known kind", () => {
    const groups = loopKindGroups([row("x", undefined, 10, 1), row("dai-gho", "stable", 30, 10)])
    expect(groups.map((group) => group.title)).toEqual(["Stable Loops", "My loops"])
  })
})

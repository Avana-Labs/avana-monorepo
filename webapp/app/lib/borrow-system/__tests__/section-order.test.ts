import { describe, expect, it } from "vitest"
import { compareBorrowSections } from "../section-order"
import { groupByDex, type BorrowPoolRow } from "@/app/lib/borrow-market-rows"

const sorted = (labels: string[]) => [...labels].sort(compareBorrowSections)

describe("Borrow section order", () => {
  it("lists each DEX's newest protocol first, Stable before Volatile, Uniswap then Aerodrome then the rest", () => {
    const expected = [
      "Uniswap v4 Stable LPs",
      "Uniswap v4 Volatile LPs",
      "Uniswap v3 Stable LPs",
      "Uniswap v3 Blue-Chip LPs",
      "Uniswap v3 Governance & DAO LPs",
      "Uniswap v2 Stable LPs",
      "Uniswap v2 Volatile LPs",
      "Aerodrome Slipstream Stable LPs",
      "Aerodrome Slipstream Blue-Chip LPs",
      "Aerodrome Concentrated 10",
      "Aerodrome Basic Stable LPs",
      "Aerodrome Basic Volatile LPs",
      "Balancer v3 Stable LPs",
      "Balancer v2 Stable LPs",
      "Curve v2 Volatile LPs",
    ]
    expect(sorted([...expected].reverse())).toEqual(expected)
  })

  it("orders the Borrow page's DEX groups and their Spoke sections by the ranking", () => {
    const row = (spoke: string, spokeLabel: string, dexId: string) =>
      ({ id: spoke, spoke, spokeLabel, dexId, dexLabel: dexId, ltv: 0 }) as BorrowPoolRow
    const groups = groupByDex([
      row("a", "Aerodrome Basic Volatile LPs", "aerodrome"),
      row("b", "Uniswap v3 Stable LPs", "uniswap"),
      row("c", "Aerodrome Slipstream Stable LPs", "aerodrome"),
      row("d", "Uniswap v4 Volatile LPs", "uniswap"),
      row("e", "Uniswap v4 Stable LPs", "uniswap"),
    ])
    expect(groups.map((group) => group.spokes.map((entry) => entry.spoke.label))).toEqual([
      ["Uniswap v4 Stable LPs", "Uniswap v4 Volatile LPs", "Uniswap v3 Stable LPs"],
      ["Aerodrome Slipstream Stable LPs", "Aerodrome Basic Volatile LPs"],
    ])
  })
})

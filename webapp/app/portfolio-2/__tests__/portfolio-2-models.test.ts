import { describe, expect, it } from "vitest"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import { groupBorrowAccountsBySpoke, weakestAccount, type MarketPlacement } from "../borrow-groups"
import {
  valueOnLine,
} from "../chart/combo-chart-model"
import { yearlyEarningsUsd } from "../tabs/earn-tab"

function pool(id: string, collateralUsd: number) {
  return {
    id,
    name: id.toUpperCase(),
    venue: "Uniswap v3",
    category: "lp",
    collateralUsd,
    maxLtv: 70,
    borrowPowerUsd: collateralUsd * 0.7,
    liquidationUsd: collateralUsd * 0.8,
    pairApr: 10,
    visuals: [
      { symbol: "WETH", shortLabel: "WE", bgClassName: "", textClassName: "" },
      { symbol: "USDC", shortLabel: "US", bgClassName: "", textClassName: "" },
    ],
  } as unknown as SupplyRowContext["pool"]
}

function supply(id: string, collateralUsd: number, healthFactor: number | null, borrowedUsd = 0): SupplyRowContext {
  return {
    pool: pool(id, collateralUsd),
    borrowedUsd,
    remainingBorrowPowerUsd: collateralUsd * 0.7 - borrowedUsd,
    liquidationThresholdUsd: collateralUsd * 0.8,
    healthFactor,
    pairApr: 10,
    feesUsd: 0,
    feesLabel: "",
  }
}

function debt(id: string, collateralUsd: number, borrowedUsd: number, healthFactor: number | null): DebtRowContext {
  return {
    id: `${id}:debt`,
    pool: pool(id, collateralUsd),
    debtAssetSymbol: "GHO",
    borrowedUsd,
    liquidationThresholdUsd: collateralUsd * 0.8,
    healthFactor,
    borrowApr: 5,
    accruedInterestUsd: 1,
    dailyInterestUsd: 0.1,
  }
}

const placements: Record<string, MarketPlacement> = {
  a: { spokeId: "s1", venue: "Uniswap v3", hub: "Ethereum Hub" },
  b: { spokeId: "s1", venue: "Uniswap v3", hub: "Ethereum Hub" },
  c: { spokeId: "s2", venue: "Aerodrome Slipstream", hub: "Base Hub" },
}

describe("groupBorrowAccountsBySpoke", () => {
  it("groups accounts by Spoke, one block per account, riskiest Spoke first", () => {
    const groups = groupBorrowAccountsBySpoke(
      [supply("a", 20_000, 3.1, 4_000), supply("b", 10_000, 2.11, 3_000), supply("c", 18_240, 1.74, 8_900)],
      [debt("a", 20_000, 4_000, 3.1), debt("b", 10_000, 3_000, 2.11), debt("c", 18_240, 8_900, 1.74)],
      (id) => placements[id],
    )
    expect(groups.map((group) => group.spokeId)).toEqual(["s2", "s1"])
    const uniswap = groups[1]
    expect(uniswap.accounts.map((block) => block.accountId)).toEqual(["a", "b"])
    expect(uniswap.lowestHealthFactor).toBe(2.11)
    expect(uniswap.borrowedUsd).toBe(7_000)
    expect(uniswap.collateralUsd).toBe(30_000)
  })

  it("keeps a debt whose account has no collateral row", () => {
    const groups = groupBorrowAccountsBySpoke([], [debt("c", 5_000, 1_000, 4)], (id) => placements[id])
    expect(groups).toHaveLength(1)
    expect(groups[0].accounts[0].supply).toBeNull()
    expect(groups[0].accounts[0].healthFactor).toBe(4)
  })

  it("ignores zero debts and finds the weakest owing account", () => {
    const groups = groupBorrowAccountsBySpoke(
      [supply("a", 20_000, 1.5, 0), supply("c", 18_240, 1.74, 8_900)],
      [debt("a", 20_000, 0, 1.5), debt("c", 18_240, 8_900, 1.74)],
      (id) => placements[id],
    )
    expect(groups.find((group) => group.spokeId === "s1")?.lowestHealthFactor).toBeNull()
    expect(weakestAccount(groups)?.block.accountId).toBe("c")
  })
})

describe("yearly earnings", () => {
  it("computes yearly earnings", () => {
    expect(yearlyEarningsUsd(12_000, 5.22)).toBeCloseTo(626.4)
    expect(yearlyEarningsUsd(-1, 5)).toBe(0)
  })
})

describe("crosshair on a straight line", () => {
  it("reads the value on the drawn line between points, not the previous point's", () => {
    const line = [
      { time: 0, value: 100, label: "" },
      { time: 10, value: 200, label: "" },
    ]
    expect(valueOnLine(line, 5)).toBe(150)
    expect(valueOnLine(line, -1)).toBe(100)
    expect(valueOnLine(line, 99)).toBe(200)
    expect(valueOnLine([], 5)).toBeNull()
  })
})

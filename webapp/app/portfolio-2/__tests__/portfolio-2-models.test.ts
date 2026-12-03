import { describe, expect, it } from "vitest"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import { groupBorrowAccountsBySpoke, weakestAccount, type MarketPlacement } from "../borrow-groups"
import {
  healthFactorDomain,
  pointsInRange,
  sharedUsdDomain,
  stepPath,
  valueAt,
} from "../chart/combo-chart-model"
import {
  orderForYouCards,
  repayToReachHealthFactor,
  roundUpSignificant,
  yearlyEarningsUsd,
  type ForYouCard,
} from "../for-you-model"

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

describe("repay nudge", () => {
  it("names the repayment that lifts health to the target", () => {
    // HF 1.74 on $8,900 debt → liquidation value $15,486; 2.25 needs debt ≤ $6,882.67.
    const plan = repayToReachHealthFactor(15_486, 8_900, 2.25)
    expect(plan?.repayUsd).toBe(2_100)
    expect(plan?.healthFactorAfter).toBeGreaterThanOrEqual(2.25)
  })

  it("asks for nothing when the account is already above the target", () => {
    expect(repayToReachHealthFactor(30_000, 8_900, 2.25)).toBeNull()
    expect(repayToReachHealthFactor(0, 8_900)).toBeNull()
  })

  it("rounds up to two significant figures", () => {
    expect(roundUpSignificant(2017.7, 2)).toBe(2_100)
    expect(roundUpSignificant(0.0123, 2)).toBeCloseTo(0.013)
  })

  it("computes yearly earnings", () => {
    expect(yearlyEarningsUsd(12_000, 5.22)).toBeCloseTo(626.4)
    expect(yearlyEarningsUsd(-1, 5)).toBe(0)
  })
})

describe("orderForYouCards", () => {
  const card = (id: string, kind: ForYouCard["kind"]): ForYouCard => ({
    id,
    kind,
    title: id,
    reason: "",
    figure: "",
    caption: "",
    href: "/",
  })
  it("puts health first, drops dismissed and duplicate cards", () => {
    const ordered = orderForYouCards(
      [card("q", "quest"), card("s", "suggestion"), card("h", "health"), card("s", "suggestion"), card("r", "rewards")],
      new Set(["r"]),
    )
    expect(ordered.map((entry) => entry.id)).toEqual(["h", "s", "q"])
  })
})

describe("combo chart model", () => {
  const day = 86_400_000
  const now = 100 * day
  const points = [10, 40, 80, 95, 99].map((d, index) => ({ time: d * day, value: index + 1, label: "" }))

  it("keeps the range plus the point before it", () => {
    expect(pointsInRange(points, "1M", now).map((point) => point.value)).toEqual([2, 3, 4, 5])
    expect(pointsInRange(points, "1W", now).map((point) => point.value)).toEqual([3, 4, 5])
    expect(pointsInRange(points, "All", now)).toHaveLength(5)
  })

  it("reads a step value at a time", () => {
    expect(valueAt(points, 50 * day)).toBe(2)
    expect(valueAt(points, 5 * day)).toBe(1)
  })

  it("draws a step path to the box edge", () => {
    const box = { left: 0, top: 0, width: 100, height: 10 }
    const path = stepPath(points.slice(0, 2), { min: 10 * day, max: 40 * day }, { min: 0, max: 2 }, box)
    expect(path.startsWith("M 0 5")).toBe(true)
    expect(path.endsWith("H 100 V 0")).toBe(true)
  })

  it("shares one $ scale from zero and keeps the health domain above 1", () => {
    expect(sharedUsdDomain([{ time: 0, value: 50, label: "" }], [{ time: 0, value: 100, label: "" }])).toEqual({
      min: 0,
      max: 108,
    })
    const hf = healthFactorDomain([{ time: 0, value: Number.POSITIVE_INFINITY, label: "" }])
    expect(hf.min).toBe(1)
    expect(Number.isFinite(hf.max)).toBe(true)
  })
})

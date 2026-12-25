import { describe, expect, it } from "vitest"
import { borrowOnlyTotals } from "../borrow-only-totals"

const metrics = {
  totalTvlUsd: 1_000,
  totalCollateralUsd: 1_000,
  availableCreditUsd: 700,
  outstandingLoansUsd: 400,
  totalTvlChangePct: 0,
}

describe("borrowOnlyTotals", () => {
  it("leaves a Loop pool's collateral and its Spoke's loans out together", () => {
    const pools = [
      { spoke: "0xAA", tvlUsd: 700 },
      { spoke: "0xBB", tvlUsd: 300, loopPool: true },
    ]
    const assets = [
      { spokeId: "0xaa", totalBorrowedUsd: 250 },
      { spokeId: "0xbb", totalBorrowedUsd: 150 },
    ]
    expect(borrowOnlyTotals(metrics, pools, assets)).toEqual({
      ...metrics,
      totalTvlUsd: 700,
      totalCollateralUsd: 700,
      outstandingLoansUsd: 250,
    })
  })

  it("changes nothing where no pool is a Loop pool", () => {
    expect(borrowOnlyTotals(metrics, [{ spoke: "0xAA", tvlUsd: 700 }], [])).toBe(metrics)
  })
})

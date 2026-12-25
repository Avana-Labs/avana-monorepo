import { describe, expect, it } from "vitest"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import {
  borrowAprAtUtilization,
  borrowApyAtUtilization,
  borrowApyModel,
  borrowDeltaUsdToUtilization,
  buildBorrowApyCurve,
  buildBorrowInterestRateCurve,
  probeInterestRateModel,
  resolveMarketLiquidityUsd,
} from "@/app/lib/borrow-detail/interest-rate-curve"

describe("interest-rate-curve", () => {
  it("kinked curve reaches slope-above-optimal at 100% util", () => {
    const curve = buildBorrowInterestRateCurve(70, 4, {
      optimalUtilizationPct: 80,
      slopeBelowOptimalPct: 4,
      slopeAboveOptimalPct: 60,
      baseBorrowRatePct: 0.5,
    })
    const atOptimal = curve.points.find((point) => point.utilization === 80)!
    const atFull = curve.points.find((point) => point.utilization === 100)!
    expect(atOptimal.apr).toBeCloseTo(4.5, 5)
    expect(atFull.apr).toBeCloseTo(64.5, 5)
    expect(curve.maxApr).toBeGreaterThanOrEqual(64.5)
    expect(curve.yTicks.at(-1)).toBe(curve.maxApr)
  })

  // The chart, the hover and the card's four figures in one unit, APY, and the figures add up.
  it("borrowApyModel quotes base and slopes in APY that add up to the current Borrow APY", () => {
    const irm90 = { optimalUtilizationPct: 90, slopeBelowOptimalPct: 4, slopeAboveOptimalPct: 60, baseBorrowRatePct: 0 }
    // The reviewed GHO card: Hub at 35.24%, paying 6.787% APR = 7.02% APY.
    const currentApr = Math.log(1.0536) * 100 + 4 * (35.24 / 90)
    const anchor = { utilization: 35.24, apr: currentApr }
    const model = borrowApyModel(irm90, anchor)
    const currentApy = Math.round(aprToApyPct(currentApr) * 100) / 100
    expect(currentApy).toBeCloseTo(7.02, 2)
    expect(model.baseApyPct + model.slopeBelowOptimalApyPct * (35.24 / 90)).toBeCloseTo(currentApy, 9)
    // The slopes are APY, not the 4% / 60% APR.
    expect(model.slopeBelowOptimalApyPct).toBeGreaterThan(4)
    expect(model.slopeAboveOptimalApyPct).toBeGreaterThan(60)
    const curve = buildBorrowApyCurve(35.24, model)
    expect(curve.baseApr).toBeCloseTo(model.baseApyPct, 9)
    expect(curve.points.find((p) => p.utilization === 90)!.apr).toBeCloseTo(model.baseApyPct + model.slopeBelowOptimalApyPct, 9)
    expect(curve.points.find((p) => p.utilization === 100)!.apr).toBeCloseTo(
      model.baseApyPct + model.slopeBelowOptimalApyPct + model.slopeAboveOptimalApyPct,
      9,
    )
    expect(borrowApyAtUtilization(35.24, model)).toBeCloseTo(currentApy, 9)
    expect(curve.yTicks.at(-1)).toBe(curve.maxApr)
  })

  // The curve must be anchored to the rate actually paid — the curve value AT the
  // current utilization has to equal the displayed/paid APR, regardless of the (slug-hashed)
  // base-rate param. Otherwise the "Current" marker points at a curve value that is NOT the
  // headline APR (the marker-vs-headline mismatch this test guards against).
  const irm = {
    optimalUtilizationPct: 80,
    slopeBelowOptimalPct: 4,
    slopeAboveOptimalPct: 60,
    baseBorrowRatePct: 0.5,
  }

  it("anchors the curve so curve(currentUtilization) === paid APY even when base param disagrees", () => {
    // Unanchored, apr(50) would be 0.5 + 4·(50/80) = 3.0 — but the engine charges 8.0.
    const paidApr = 8
    const curve = buildBorrowInterestRateCurve(50, paidApr, irm)
    const atCurrent = curve.points.find((point) => point.utilization === 50)!
    expect(atCurrent.apr).toBeCloseTo(paidApr, 6)
    expect(borrowAprAtUtilization(50, irm, { utilization: 50, apr: paidApr })).toBeCloseTo(paidApr, 6)
    // The kinked shape is preserved (slopes intact) around the anchor.
    expect(curve.points.find((p) => p.utilization === 100)!.apr).toBeGreaterThan(paidApr)
  })

  it("holds the anchor for a flat, utilization-independent paid APY at any utilization", () => {
    for (const [util, paidApr] of [
      [20, 6.2],
      [64, 8],
      [95, 12.5],
    ] as const) {
      const curve = buildBorrowInterestRateCurve(util, paidApr, irm)
      expect(curve.points.find((p) => p.utilization === util)!.apr).toBeCloseTo(paidApr, 6)
    }
  })

  it("matches Aave two-slope APY at a known point when base is not re-anchored", () => {
    // Base 0.25, U*=80, S1=4, S2=60 → at 45.5%: 0.25 + 4*(45.5/80) = 2.525
    expect(
      borrowAprAtUtilization(45.5, {
        optimalUtilizationPct: 80,
        slopeBelowOptimalPct: 4,
        slopeAboveOptimalPct: 60,
        baseBorrowRatePct: 0.25,
      }),
    ).toBeCloseTo(2.525, 5)
  })

  it("borrowDeltaUsdToUtilization is zero at current util and scales with target", () => {
    const suppliedUsd = 10_000_000
    const borrowedUsd = 6_293_000 // 62.93%
    expect(borrowDeltaUsdToUtilization(62.93, borrowedUsd, suppliedUsd)).toBeCloseTo(0, 4)
    expect(borrowDeltaUsdToUtilization(82, borrowedUsd, suppliedUsd)).toBeCloseTo(1_907_000, 0)
    expect(borrowDeltaUsdToUtilization(50, borrowedUsd, suppliedUsd)).toBeLessThan(0)
  })

  it("probeInterestRateModel returns anchored APY and matching borrow delta", () => {
    const anchor = { utilization: 50, apr: 8 }
    const { borrowedUsd, suppliedUsd } = resolveMarketLiquidityUsd({
      utilizationPct: 50,
      borrowedUsd: 5_000_000,
    })
    const probe = probeInterestRateModel({
      utilizationPct: 50,
      irm,
      anchor,
      borrowedUsd,
      suppliedUsd,
    })
    expect(probe.borrowAprPct).toBeCloseTo(8, 6)
    expect(probe.borrowApyPct).toBeCloseTo(Math.round(aprToApyPct(8) * 100) / 100, 9)
    expect(probe.borrowDeltaUsd).toBeCloseTo(0, 4)
  })
})

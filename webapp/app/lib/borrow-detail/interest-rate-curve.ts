import type { InterestRateModelParams } from "@/app/lib/borrow-detail/protocol-parameters"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"

export type InterestRateCurvePoint = { utilization: number; apr: number }

export type InterestRateCurve = {
  points: InterestRateCurvePoint[]
  currentUtilization: number
  optimalUtilization: number
  maxApr: number
  /** Anchored borrow APR at 0% utilization (the curve's y-intercept, clamped ≥ 0). */
  baseApr: number
  yTicks: number[]
}

/** A round axis step (1, 2, 2.5 or 5 × 10^n) at least `value`. */
function niceStep(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1
  const magnitude = 10 ** Math.floor(Math.log10(value))
  const normalized = value / magnitude
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10
  return nice * magnitude
}

/**
 * Y ticks from 0 in round steps, the last one just covering `maxApr`: 307% reads 0 / 100 / 200 / 300 / 400%, never
 * 166.67% or 333.33%, and the curve fills most of the plot instead of its lower half.
 */
export function buildPercentAxisTicks(maxApr: number, divisions = 4): number[] {
  const step = niceStep(Math.max(maxApr, 1e-9) / Math.max(1, divisions))
  const count = Math.max(1, Math.ceil(maxApr / step - 1e-9))
  return Array.from({ length: count + 1 }, (_, index) => Math.round(step * index * 1e6) / 1e6)
}

const clampUtil = (utilization: number) => Math.min(100, Math.max(0, utilization))

/**
 * Kinked borrow APR *shape* at a utilization, expressed RELATIVE to the base rate:
 * 0 at 0% util, rising to `slopeBelowOptimal` at the optimal kink, then steepening by
 * `slopeAboveOptimal` up to 100%. The absolute APR is `base + shape`.
 */
function shapeAprAboveBase(utilization: number, irm: InterestRateModelParams): number {
  const optimal = clampUtil(irm.optimalUtilizationPct)
  if (optimal <= 0) {
    return irm.slopeBelowOptimalPct + irm.slopeAboveOptimalPct * (utilization / 100)
  }
  if (utilization <= optimal) {
    return irm.slopeBelowOptimalPct * (utilization / optimal)
  }
  const span = 100 - optimal
  if (span <= 0) return irm.slopeBelowOptimalPct
  return irm.slopeBelowOptimalPct + irm.slopeAboveOptimalPct * ((utilization - optimal) / span)
}

/**
 * Borrow APR the kinked IRM charges at `utilization`.
 *
 * When an `anchor` (the current utilization + the rate actually paid) is supplied, the
 * curve's base rate is solved so the curve passes EXACTLY through that point —
 * `borrowAprAtUtilization(anchor.utilization, irm, anchor) === anchor.apr`. The kink
 * shape (optimal + both slopes) is preserved; only the vertical position is anchored to
 * the real rate, so the "Current" marker always lands on the displayed/paid APR rather
 * than on a value reconstructed from the (slug-hashed, rate-independent) base param.
 */
export function borrowAprAtUtilization(
  utilization: number,
  irm: InterestRateModelParams,
  anchor?: { utilization: number; apr: number },
): number {
  const rel = shapeAprAboveBase(clampUtil(utilization), irm)
  const base = anchor ? anchor.apr - shapeAprAboveBase(clampUtil(anchor.utilization), irm) : irm.baseBorrowRatePct
  return Math.max(0, base + rel)
}

/** Kinked borrow APR curve anchored to the real rate paid at the current utilization. */
export function buildBorrowInterestRateCurve(
  currentUtilization: number,
  currentBorrowApr: number,
  irm: InterestRateModelParams,
): InterestRateCurve {
  const clampedCurrent = clampUtil(currentUtilization)
  const anchor = { utilization: clampedCurrent, apr: Math.max(0, currentBorrowApr) }
  const optimalUtilization = clampUtil(irm.optimalUtilizationPct)

  const points: InterestRateCurvePoint[] = []
  for (let util = 0; util <= 100; util += 1) {
    points.push({ utilization: util, apr: borrowAprAtUtilization(util, irm, anchor) })
  }

  const baseApr = borrowAprAtUtilization(0, irm, anchor)
  const rawMax = Math.max(...points.map((point) => point.apr), anchor.apr + 2, 1)
  const yTicks = buildPercentAxisTicks(rawMax)

  return {
    points,
    currentUtilization: clampedCurrent,
    optimalUtilization,
    maxApr: yTicks.at(-1)!,
    baseApr,
    yTicks,
  }
}

/**
 * The rate model as the card quotes it, every figure an APY (B7: a 5.36% APY base beside 4.00% / 60.00% APR slopes did
 * not add up to the 7.02% current rate). The slopes are the APY each segment of the on-chain APR curve adds, compounded
 * with `aprToApyPct`; the base is then solved so the current point is the APY the page quotes. The line is straight
 * between the kinks, so base + slope below × U / optimal reads the current Borrow APY to the cent.
 */
export type BorrowApyModel = {
  optimalUtilizationPct: number
  baseApyPct: number
  slopeBelowOptimalApyPct: number
  slopeAboveOptimalApyPct: number
}

function apyShapeAboveBase(utilization: number, model: BorrowApyModel): number {
  return shapeAprAboveBase(utilization, {
    optimalUtilizationPct: model.optimalUtilizationPct,
    slopeBelowOptimalPct: model.slopeBelowOptimalApyPct,
    slopeAboveOptimalPct: model.slopeAboveOptimalApyPct,
    baseBorrowRatePct: model.baseApyPct,
  })
}

export function borrowApyModel(irm: InterestRateModelParams, anchor: { utilization: number; apr: number }): BorrowApyModel {
  const optimal = clampUtil(irm.optimalUtilizationPct)
  const baseApy = aprToApyPct(borrowAprAtUtilization(0, irm, anchor))
  const optimalApy = aprToApyPct(borrowAprAtUtilization(optimal, irm, anchor))
  const maxApy = aprToApyPct(borrowAprAtUtilization(100, irm, anchor))
  // To the cent the card prints, so its figures add up as printed.
  const cents = (value: number) => Math.round(value * 100) / 100
  const shape = {
    optimalUtilizationPct: optimal,
    baseApyPct: 0,
    slopeBelowOptimalApyPct: cents(optimalApy - baseApy),
    slopeAboveOptimalApyPct: cents(maxApy - optimalApy),
  }
  const currentApy = cents(aprToApyPct(Math.max(0, anchor.apr)))
  return { ...shape, baseApyPct: currentApy - apyShapeAboveBase(clampUtil(anchor.utilization), shape) }
}

/** Borrow APY on the card's line at `utilization`. */
export function borrowApyAtUtilization(utilization: number, model: BorrowApyModel): number {
  return Math.max(0, model.baseApyPct + apyShapeAboveBase(clampUtil(utilization), model))
}

/** The card's curve in APY (the fields keep their `apr` names; their values are APYs). */
export function buildBorrowApyCurve(currentUtilization: number, model: BorrowApyModel): InterestRateCurve {
  const points: InterestRateCurvePoint[] = []
  for (let util = 0; util <= 100; util += 1) points.push({ utilization: util, apr: borrowApyAtUtilization(util, model) })
  const yTicks = buildPercentAxisTicks(Math.max(...points.map((point) => point.apr), 1))
  return {
    points,
    currentUtilization: clampUtil(currentUtilization),
    optimalUtilization: model.optimalUtilizationPct,
    maxApr: yTicks.at(-1)!,
    baseApr: borrowApyAtUtilization(0, model),
    yTicks,
  }
}

/**
 * Extra borrow (positive) or repay (negative) USD needed so utilization equals
 * `targetUtilizationPct`, holding total supplied liquidity fixed:
 *   ΔB = S · (U_target / 100) − B
 */
export function borrowDeltaUsdToUtilization(
  targetUtilizationPct: number,
  borrowedUsd: number,
  suppliedUsd: number,
): number {
  if (!Number.isFinite(suppliedUsd) || suppliedUsd <= 0) return 0
  const borrowed = Number.isFinite(borrowedUsd) ? Math.max(0, borrowedUsd) : 0
  const targetBorrowed = suppliedUsd * (clampUtil(targetUtilizationPct) / 100)
  return targetBorrowed - borrowed
}

export type InterestRateModelProbe = {
  utilizationPct: number
  borrowAprPct: number
  /** The Borrow APY the card's line reads at this utilization. */
  borrowApyPct: number
  borrowDeltaUsd: number
}

/**
 * Single-source probe for the IRM chart tooltip: APR on the anchored curve plus
 * the borrow delta to reach that utilization at fixed supply.
 */
export function probeInterestRateModel(args: {
  utilizationPct: number
  irm: InterestRateModelParams
  anchor: { utilization: number; apr: number }
  borrowedUsd: number
  suppliedUsd: number
}): InterestRateModelProbe {
  const utilizationPct = clampUtil(args.utilizationPct)
  return {
    utilizationPct,
    borrowAprPct: borrowAprAtUtilization(utilizationPct, args.irm, args.anchor),
    borrowApyPct: borrowApyAtUtilization(utilizationPct, borrowApyModel(args.irm, args.anchor)),
    borrowDeltaUsd: borrowDeltaUsdToUtilization(utilizationPct, args.borrowedUsd, args.suppliedUsd),
  }
}

/**
 * Normalize liquidity so current utilization is internally consistent:
 * when only one of borrowed/supplied is known, derive the other from util.
 */
export function resolveMarketLiquidityUsd(args: {
  utilizationPct: number
  borrowedUsd?: number
  suppliedUsd?: number
}): { borrowedUsd: number; suppliedUsd: number } {
  const util = clampUtil(args.utilizationPct) / 100
  let borrowedUsd = Number.isFinite(args.borrowedUsd) ? Math.max(0, args.borrowedUsd!) : 0
  let suppliedUsd = Number.isFinite(args.suppliedUsd) ? Math.max(0, args.suppliedUsd!) : 0

  if (suppliedUsd <= 0 && borrowedUsd > 0 && util > 0) {
    suppliedUsd = borrowedUsd / util
  } else if (borrowedUsd <= 0 && suppliedUsd > 0) {
    borrowedUsd = suppliedUsd * util
  } else if (suppliedUsd <= 0) {
    suppliedUsd = 100_000_000
    borrowedUsd = suppliedUsd * util
  }

  return { borrowedUsd, suppliedUsd }
}

import { RISKY_HEALTH_FACTOR } from "@/app/lib/health/health-factor-bands"
import { maxBorrowLtv } from "@/app/lib/borrow-system/borrow-limits"

export const LOOP_MARKET_LEVERAGE_SCALE = 1

export const LOOP_ACTION_MIN_LEVERAGE = 1
/** Validation hard ceiling. */
export const LOOP_ACTION_MAX_LEVERAGE = 10
/** Slider right end: the ceiling itself, so the last tick reads the same 10x the market's max leverage shows. */
export const LOOP_ACTION_SLIDER_MAX = LOOP_ACTION_MAX_LEVERAGE
export const LOOP_ACTION_SLIDER_STEP = 0.01
export const LOOP_DEFAULT_LEVERAGE = 1.1

/** Per-market public cap clamped to the global action ceiling, for defaults and display. */
export function resolveLoopMarketMaxLeverage(publicMaxMultiplier: number | undefined) {
  if (!Number.isFinite(publicMaxMultiplier) || publicMaxMultiplier == null || publicMaxMultiplier < 1) {
    return LOOP_ACTION_MAX_LEVERAGE
  }

  const actionCap = publicMaxMultiplier / LOOP_MARKET_LEVERAGE_SCALE
  return Math.min(LOOP_ACTION_MAX_LEVERAGE, actionCap)
}

/** Single source of the per-market "max leverage" figure across the Loop pages: the advertised public cap, not the action-slider clamp. */
export function resolveLoopMarketDisplayMaxLeverage(publicMaxMultiplier: number | undefined) {
  if (!Number.isFinite(publicMaxMultiplier) || publicMaxMultiplier == null || publicMaxMultiplier < 1) {
    return 1
  }
  return publicMaxMultiplier
}

/** The leverage a Loop market is quoted at on every list: the Loop table's Leverage column, the detail page's Leverage figure and search (search read the public cap, "Max 10.00×", beside the list's 5.50×). */
export function loopQuotedLeverage(market: { targetLeverage?: number | null; maxLeverage: number }) {
  return market.targetLeverage ?? resolveLoopMarketDisplayMaxLeverage(market.maxLeverage)
}

export function resolveDefaultLoopLeverage(
  publicMaxMultiplier: number | undefined,
  recommendedMaxMultiplier?: number,
  currentLeverage = LOOP_ACTION_MIN_LEVERAGE,
) {
  const publicMax = resolveLoopMarketMaxLeverage(publicMaxMultiplier)
  const recommendedMax = Number.isFinite(recommendedMaxMultiplier)
    ? Math.max(LOOP_ACTION_MIN_LEVERAGE, recommendedMaxMultiplier!)
    : publicMax
  const floor = Number.isFinite(currentLeverage) ? Math.max(LOOP_ACTION_MIN_LEVERAGE, currentLeverage) : 1
  const target = Math.max(LOOP_DEFAULT_LEVERAGE, floor + (LOOP_DEFAULT_LEVERAGE - LOOP_ACTION_MIN_LEVERAGE))
  return Math.min(publicMax, recommendedMax, target)
}

function stepDecimals(step: number) {
  const fraction = String(step).split(".")[1]
  return fraction?.length ?? 0
}

/** Snap a leverage value to the slider's step grid using the SAME rounding rule as the ruler thumb (`round((v - min) / step)`), then clamp. */
export function snapLeverageToStep(value: number, min: number, max: number, step = 0.01): number {
  if (!Number.isFinite(value)) return min
  const safeStep = Number.isFinite(step) && step > 0 ? step : 0.1
  const steps = Math.round((value - min) / safeStep)
  const snapped = min + steps * safeStep
  const clamped = Math.min(max, Math.max(min, snapped))
  return Number(clamped.toFixed(stepDecimals(safeStep)))
}

/** The slider's lower end when growing a loop: the position's current leverage, rounded up to the step grid. */
export function getLoopLeverageMin(currentLeverage: number, step = LOOP_ACTION_SLIDER_STEP) {
  if (!Number.isFinite(currentLeverage) || currentLeverage <= LOOP_ACTION_MIN_LEVERAGE) return LOOP_ACTION_MIN_LEVERAGE
  const decimals = stepDecimals(step)
  return Math.min(LOOP_ACTION_SLIDER_MAX, Number((Math.ceil(currentLeverage / step) * step).toFixed(decimals)))
}

export function getDefaultDeleverageLeverage(currentLeverage: number) {
  if (!Number.isFinite(currentLeverage)) return String(LOOP_ACTION_MIN_LEVERAGE)
  const lowered = Math.max(LOOP_ACTION_MIN_LEVERAGE, currentLeverage - 0.5)
  return String(Number(lowered.toFixed(2)))
}

export function getDeleverageLeverageMax(currentLeverage: number, step = 0.1) {
  if (!Number.isFinite(currentLeverage)) return LOOP_ACTION_MIN_LEVERAGE
  const upperBound = Math.max(LOOP_ACTION_MIN_LEVERAGE, currentLeverage - step)
  return Number(upperBound.toFixed(2))
}

/** True when deleverage has no room below current leverage: Close is the only exit. */
export function isDeleverageCloseOnly(currentLeverage: number, step = 0.1) {
  return getDeleverageLeverageMax(currentLeverage, step) <= LOOP_ACTION_MIN_LEVERAGE + 1e-9
}

export function loopLeverage(collateralValueUsd: number, debtValueUsd: number) {
  if (!Number.isFinite(collateralValueUsd) || collateralValueUsd <= 0) return LOOP_ACTION_MIN_LEVERAGE
  const debt = Number.isFinite(debtValueUsd) && debtValueUsd > 0 ? debtValueUsd : 0
  const equity = collateralValueUsd - debt
  return equity <= 0 ? Number.POSITIVE_INFINITY : collateralValueUsd / equity
}

/** Maximum leverage a collateral factor allows at a minimum health factor: 1 / (1 − CF / HF). */
export function maxLeverageAtHealthFactor(collateralFactor: number, minHealthFactor: number) {
  if (!(collateralFactor > 0) || !(minHealthFactor > 0)) return LOOP_ACTION_MIN_LEVERAGE
  const ratio = collateralFactor / minHealthFactor
  return ratio >= 1 ? LOOP_ACTION_MAX_LEVERAGE : Math.min(LOOP_ACTION_MAX_LEVERAGE, 1 / (1 - ratio))
}

/** The leverage of the borrow limit, Max LTV as every table shows it (`maxBorrowLtv`, rounded down to a whole percent as `shownMaxLtvPct`, where Borrow's Max also stops): 1 / (1 − Max LTV), floored to the ruler's step, within the action ceiling. 4.34× at an 85% collateral factor (Max LTV 77%). */
export function loopMaxLeverage(collateralFactor: number, liquidationThreshold?: number) {
  const ltv = Math.floor(maxBorrowLtv(collateralFactor, liquidationThreshold) * 100 + 1e-9) / 100
  if (!(ltv > 0)) return LOOP_ACTION_MIN_LEVERAGE
  if (ltv >= 1) return LOOP_ACTION_MAX_LEVERAGE
  const exact = Math.min(LOOP_ACTION_MAX_LEVERAGE, 1 / (1 - ltv))
  return Number((Math.floor(exact / LOOP_ACTION_SLIDER_STEP + 1e-6) * LOOP_ACTION_SLIDER_STEP).toFixed(2))
}

/** The highest leverage a loop on a market can reach, which the Loop ruler and its quote stop at: the market's public maximum, the leverage of its Max LTV (the borrow limit, never past it toward a health factor of 1.00), and the leverage that keeps the health factor at the market's minimum (health valued with the liquidation threshold where the market states one). */
export function loopLeverageCap(market: {
  maxLeverage: number
  collateralFactor: number
  liquidationThreshold?: number
  minHealthFactor: number
}) {
  const derived: number[] = []
  if (market.minHealthFactor > 0) {
    derived.push(
      maxLeverageAtHealthFactor(market.liquidationThreshold ?? market.collateralFactor, market.minHealthFactor),
    )
  }
  const caps = [LOOP_ACTION_MAX_LEVERAGE]
  if (Number.isFinite(market.maxLeverage) && market.maxLeverage >= LOOP_ACTION_MIN_LEVERAGE)
    caps.push(market.maxLeverage)
  const publicMax = Math.min(...caps)
  // Already on the step grid, and its edge (a health factor of 1.10) is no quote's limit.
  if (market.collateralFactor > 0) caps.push(loopMaxLeverage(market.collateralFactor, market.liquidationThreshold))
  for (const cap of derived) {
    // A limit the risk rules derive below the public maximum sits a step inside its exact edge, where the quote would reject it; one at or above the public maximum leaves that maximum as stated.
    if (!Number.isFinite(cap) || cap <= 0 || cap >= publicMax - 1e-9) continue
    caps.push(Math.floor((cap - 1e-6) / LOOP_ACTION_SLIDER_STEP) * LOOP_ACTION_SLIDER_STEP)
  }
  return Number(Math.max(LOOP_ACTION_MIN_LEVERAGE, Math.min(...caps)).toFixed(2))
}

/** The health factor under which a loop reads "Risky" (the action's amber button, `riskOf` in loop-preview-mapper.ts), as every action: 1.50, or the market's own minimum where that is higher. */
const LOOP_RISKY_HEALTH_FACTOR = RISKY_HEALTH_FACTOR
/** Room over that line for the swaps' price impact and the fee, which leave the health factor a little under the formula's. */
const LOOP_SAFE_HEALTH_MARGIN = 1.05

/** The highest leverage a new loop on a market opens at without reading "Risky" (the Loop page opened on a leverage the button marked Risky): the leverage that keeps the health factor over the Risky line, valued with the liquidation threshold where the market states one, floored to the ruler's step. */
export function loopSafeOpeningLeverage(market: {
  collateralFactor: number
  liquidationThreshold?: number
  minHealthFactor: number
}) {
  const healthFloor = Math.max(LOOP_RISKY_HEALTH_FACTOR, market.minHealthFactor || 0) * LOOP_SAFE_HEALTH_MARGIN
  const safe = maxLeverageAtHealthFactor(market.liquidationThreshold ?? market.collateralFactor, healthFloor)
  const floored = Math.floor(safe / LOOP_ACTION_SLIDER_STEP + 1e-9) * LOOP_ACTION_SLIDER_STEP
  return Number(Math.max(LOOP_ACTION_MIN_LEVERAGE, floored).toFixed(2))
}

export function loopOpeningLeverage(
  market: Parameters<typeof loopLeverageCap>[0] & { targetLeverage?: number | null },
) {
  const target = market.targetLeverage ?? resolveDefaultLoopLeverage(market.maxLeverage, undefined, 1)
  const opening = Math.min(target, loopSafeOpeningLeverage(market), loopRulerMax(market))
  return Number(Math.max(LOOP_ACTION_MIN_LEVERAGE, opening).toFixed(2))
}

export function loopRulerMax(market: Parameters<typeof loopLeverageCap>[0]) {
  return Math.max(LOOP_ACTION_MIN_LEVERAGE + LOOP_ACTION_SLIDER_STEP, Math.min(LOOP_ACTION_SLIDER_MAX, loopLeverageCap(market)))
}

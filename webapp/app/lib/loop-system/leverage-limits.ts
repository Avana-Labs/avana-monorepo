/** Market leverage caps are shown as-is; named so the division below stays explicit. */
export const LOOP_MARKET_LEVERAGE_SCALE = 1

/** Loop action slider range (independent of per-market public caps). */
export const LOOP_ACTION_MIN_LEVERAGE = 1
/** Validation hard ceiling. */
export const LOOP_ACTION_MAX_LEVERAGE = 10
/** Slider right end: just under the ceiling so ticks land evenly at step 0.01. */
export const LOOP_ACTION_SLIDER_MAX = 9.99
export const LOOP_ACTION_SLIDER_STEP = 0.01
const LOOP_DEFAULT_LEVERAGE = 1.1

/**
 * Per-market public cap clamped to the global action ceiling, for defaults and display. The slider itself always
 * spans the full range; the market cap is enforced by the quote, not a thumb clamp.
 */
export function resolveLoopMarketMaxLeverage(publicMaxMultiplier: number | undefined) {
  if (!Number.isFinite(publicMaxMultiplier) || publicMaxMultiplier == null || publicMaxMultiplier < 1) {
    return LOOP_ACTION_MAX_LEVERAGE
  }

  const actionCap = publicMaxMultiplier / LOOP_MARKET_LEVERAGE_SCALE
  return Math.min(LOOP_ACTION_MAX_LEVERAGE, actionCap)
}

/**
 * Single source of the per-market "max leverage" figure across the Loop pages: the advertised public cap, not the
 * action-slider clamp.
 */
export function resolveLoopMarketDisplayMaxLeverage(publicMaxMultiplier: number | undefined) {
  if (!Number.isFinite(publicMaxMultiplier) || publicMaxMultiplier == null || publicMaxMultiplier < 1) {
    return 1
  }
  return publicMaxMultiplier
}

/**
 * Default target for growing a loop: a conservative step above the position's current leverage, within the
 * market's caps.
 */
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

/**
 * Snap a leverage value to the slider's step grid using the SAME rounding rule as the ruler thumb
 * (`round((v - min) / step)`), then clamp. Keeps the pill and the projection summary on one value.
 */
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

/** Leverage of a position: value / equity. 1 without debt; Infinity when the debt reaches the value. */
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

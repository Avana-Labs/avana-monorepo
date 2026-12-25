/** Catalog leverage labels are shown as-is; named so the division below stays explicit. */
export const MULTIPLY_CATALOG_LEVERAGE_SCALE = 1

/** Engine / validation hard ceiling. */
export const MULTIPLY_ACTION_MAX_LEVERAGE = 10

/**
 * Per-market public cap clamped to the global action ceiling, for defaults and display. The
 * slider itself always spans the full range; publicMax is enforced as engine validation, not
 * a thumb clamp.
 */
export function resolveMultiplyMarketMaxLeverage(publicMaxMultiplier: number | undefined) {
  if (!Number.isFinite(publicMaxMultiplier) || publicMaxMultiplier == null || publicMaxMultiplier < 1) {
    return MULTIPLY_ACTION_MAX_LEVERAGE
  }

  const actionCap = publicMaxMultiplier / MULTIPLY_CATALOG_LEVERAGE_SCALE
  return Math.min(MULTIPLY_ACTION_MAX_LEVERAGE, actionCap)
}

/**
 * Single source of the per-market "max leverage" figure across the Multiply page. This is the
 * advertised public cap — NOT the recommended/safe cap and NOT the action-slider clamp.
 */
export function resolveMultiplyMarketDisplayMaxLeverage(publicMaxMultiplier: number | undefined) {
  if (!Number.isFinite(publicMaxMultiplier) || publicMaxMultiplier == null || publicMaxMultiplier < 1) {
    return 1
  }
  return publicMaxMultiplier
}


// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

/** The health factor a borrow stops at: the Max and "Borrowing power" of every form (webapp borrow-limits.ts). */
export const MAX_BORROW_HEALTH_FACTOR = 1.1

/**
 * Max LTV (%) as the app shows it (webapp borrow-market-rows.ts maxLtvPctFromCollateralFactor): the lesser of the
 * collateral factor and the liquidation threshold over 1.10, rounded down. The liquidation threshold is "Liquidation at".
 * The same figure given again with its threshold comes back unchanged.
 */
export function shownMaxLtvPct(collateralFactorPct: number | undefined, liquidationThresholdPct?: number): number | undefined {
  if (collateralFactorPct === undefined || !(Number.isFinite(collateralFactorPct) && collateralFactorPct > 0)) return undefined
  const threshold = liquidationThresholdPct !== undefined && Number.isFinite(liquidationThresholdPct) && liquidationThresholdPct > 0 ? liquidationThresholdPct : collateralFactorPct
  return Math.floor(Math.min(collateralFactorPct, threshold / MAX_BORROW_HEALTH_FACTOR) + 1e-9)
}

/**
 * A row's Max LTV as the app shows it, for a row that names its liquidation threshold ("Liquidation at"): a figure
 * already shown that way comes back unchanged. A row with no threshold is left as it is.
 */
export function withShownMaxLtv<T extends { maxLtvPct?: unknown; liquidationThresholdPct?: unknown }>(row: T): T {
  if (typeof row.maxLtvPct !== "number" || typeof row.liquidationThresholdPct !== "number") return row
  const maxLtvPct = shownMaxLtvPct(row.maxLtvPct, row.liquidationThresholdPct)
  return maxLtvPct === undefined ? row : { ...row, maxLtvPct }
}

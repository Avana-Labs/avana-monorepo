/**
 * Pure helpers for folding market liquidation daily rows into UI stats with
 * day-over-day deltas. Shared by Convex product queries and unit tests.
 */

export type LiquidationRiskStat = {
  id: string
  label: string
  value: string
  /** Absolute day-over-day change (latest − previous). Sign drives ▲/▼. */
  deltaValue: number
  /** Pre-formatted absolute delta label without sign (UI adds ▲/▼). */
  deltaLabel: string
  /** For risk metrics, down is good. */
  goodDirection: "up" | "down"
  format: "usd" | "number"
}


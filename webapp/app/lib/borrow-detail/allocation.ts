/**
 * Shared helpers used by both detail pages:
 * - risk premium bucketing (keeps the pools-table column consistent with the
 *   detail page risk card)
 * - the venue label of an allocation row
 * - compact formatters
 */

import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import type { RiskLevel } from "./types"
import { formatPercent, fixedDigits } from "@/app/lib/format"

/**
 * The one risk band of a collateral risk premium (bps), on Aave's 10–50% scale (1,000–5,000 bps of the drawn rate):
 * under 20% Low, under 30% Moderate, under 40% Elevated, else High. Both networks and every page read it (the Risk
 * Module's header, gauge and premium row, the asset pages): a 25% premium read "Low 20/100" on one page and
 * "High 68/100" on another (22 Dec QA). Inclusive on the lower bound.
 */
export function riskLevelFromBps(bps: number): RiskLevel {
  return riskLevelFromScore(riskScoreFromBps(bps))
}

/** The band of a 0–100 score on the same scale: 40, 60 and 80 are 20%, 30% and 40% premiums. */
export function riskLevelFromScore(score: number): RiskLevel {
  if (score < 40) return "low"
  if (score < 60) return "moderate"
  if (score < 80) return "elevated"
  return "high"
}

/** The premium a Risk Module scores: its single figure, or the middle of its range ("+10%–+30%" on an asset page). */
export function riskPremiumBpsOf(risk: { premiumBps: number; premiumMaxBps?: number | null }): number {
  return risk.premiumMaxBps != null ? (risk.premiumBps + risk.premiumMaxBps) / 2 : risk.premiumBps
}

/** Human label for the risk bucket. */
export function riskLevelLabel(level: RiskLevel): string {
  switch (level) {
    case "low":
      return "Low"
    case "moderate":
      return "Moderate"
    case "elevated":
      return "Elevated"
    case "high":
      return "High"
  }
}

/**
 * Gauge score (0..100): the premium's share of the scale's 50% top, so 10% → 20, 25% → 50, 50% → 100. Clamped so
 * visual designers can trust the bounds.
 */
export function riskScoreFromBps(bps: number): number {
  if (!Number.isFinite(bps)) return 0
  return Math.round(Math.max(0, Math.min(100, bps / 50)))
}

/** Venue label for an allocation pool (dex label, falling back to the venue string). */
export function allocationVenueLabel(pool: Pick<BorrowPoolRow, "dexLabel" | "venue">): string {
  return pool.dexLabel || pool.venue
}

// -------------------------------------------------------------------------
// Compact formatters
// -------------------------------------------------------------------------

/** Compact percentage label with fixed digits (e.g. "68.4%"). */
export function formatPct(value: number, digits = 1): string {
  return formatPercent(value, { dp: digits })
}

/** Compact bps label (e.g. "+0.80%"). */
export function formatBpsAsPct(bps: number): string {
  if (!Number.isFinite(bps)) return "—"
  return `${bps >= 0 ? "+" : ""}${fixedDigits((bps / 100), 2)}%`
}

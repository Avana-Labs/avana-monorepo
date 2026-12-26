import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import type { RiskLevel } from "./types"
import { formatPercent, fixedDigits } from "@/app/lib/format"
import { bidiFigure } from "@/app/lib/currency/locale-digits"

/** The one risk band of a collateral risk premium (bps), on Aave's 10–50% scale (1,000–5,000 bps of the drawn rate): under 20% Low, under 30% Moderate, under 40% Elevated, else High. */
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

export function riskPremiumBpsOf(risk: { premiumBps: number; premiumMaxBps?: number | null }): number {
  return risk.premiumMaxBps != null ? (risk.premiumBps + risk.premiumMaxBps) / 2 : risk.premiumBps
}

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

/** Gauge score (0..100): the premium's share of the scale's 50% top, so 10% → 20, 25% → 50, 50% → 100. */
export function riskScoreFromBps(bps: number): number {
  if (!Number.isFinite(bps)) return 0
  return Math.round(Math.max(0, Math.min(100, bps / 50)))
}

export function allocationVenueLabel(pool: Pick<BorrowPoolRow, "dexLabel" | "venue">): string {
  return pool.dexLabel || pool.venue
}

/** Compact percentage label with fixed digits (e.g. "68.4%"). */
export function formatPct(value: number, digits = 1): string {
  return formatPercent(value, { dp: digits })
}

/** Compact bps label (e.g. "+0.80%"). */
export function formatBpsAsPct(bps: number): string {
  if (!Number.isFinite(bps)) return "—"
  return bidiFigure(`${bps >= 0 ? "+" : ""}${fixedDigits((bps / 100), 2)}%`)
}

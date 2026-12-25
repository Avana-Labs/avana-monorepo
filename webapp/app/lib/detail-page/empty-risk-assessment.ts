import type { RiskAssessment } from "@/app/lib/borrow-detail"

/** Renders as a 0-score / 0-bps card with no breakdown or metrics: an honest "no assessment on file" state, never a mock fixture. */
export const EMPTY_RISK_ASSESSMENT: RiskAssessment = {
  premiumBps: 0,
  level: "low",
  score: 0,
  headline: "",
  summary: "",
  breakdown: [],
  metrics: [],
}

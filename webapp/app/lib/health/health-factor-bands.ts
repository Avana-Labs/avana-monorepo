import type { ActionMetricTone } from "@/app/lib/action-system/contracts"
import { parseLocaleNumber } from "@/app/lib/currency/locale-digits"

/** Single source of truth for health-factor band, label, tone and colour. EVERY surface must derive HF presentation from here, so one number never reads "Safe/green" on one screen and "Watch/orange" on another. */

type HealthBandId = "safe" | "moderate" | "watch" | "danger" | "unknown"

/** Under this an action reads "Risky" (the amber button) on every page: the "Watch" band's top. */
export const RISKY_HEALTH_FACTOR = 1.5
/** Under this a position is close to liquidation: the "At risk" band. */
export const AT_RISK_HEALTH_FACTOR = 1.2

type HealthBand = {
  id: HealthBandId
  min: number
  max: number
  label: string
  tone: ActionMetricTone
  textClass: string
  status: { dotClass: string; textClass: string; barClass: string }
  bar: { text: string; fill: string; border: string }
  segmentColor: string
  widthPct: number
}

// Ordered safest → riskiest so the labelled zone strip reads left (safe) to right (liquidation).
export const HEALTH_BANDS: readonly HealthBand[] = [
  {
    id: "safe",
    min: 2.5,
    max: Number.POSITIVE_INFINITY,
    label: "Safe",
    tone: "positive",
    textClass: "text-success",
    status: { dotClass: "bg-emerald-500", textClass: "text-success", barClass: "bg-emerald-500" },
    bar: { text: "text-success", fill: "bg-success", border: "border-success" },
    segmentColor: "bg-emerald-500",
    widthPct: 40,
  },
  {
    id: "moderate",
    min: RISKY_HEALTH_FACTOR,
    max: 2.5,
    label: "Moderate",
    tone: "warning",
    textClass: "text-amber-700 dark:text-amber-300",
    status: { dotClass: "bg-amber-400", textClass: "text-amber-600", barClass: "bg-amber-400" },
    bar: { text: "text-amber-600", fill: "bg-amber-400", border: "border-amber-400" },
    segmentColor: "bg-amber-400",
    widthPct: 22,
  },
  {
    id: "watch",
    min: AT_RISK_HEALTH_FACTOR,
    max: RISKY_HEALTH_FACTOR,
    label: "Watch",
    tone: "warning",
    textClass: "text-orange-700 dark:text-orange-300",
    status: { dotClass: "bg-orange-500", textClass: "text-orange-600", barClass: "bg-orange-500" },
    bar: { text: "text-orange-600", fill: "bg-orange-500", border: "border-orange-500" },
    segmentColor: "bg-orange-500",
    widthPct: 20,
  },
  {
    id: "danger",
    min: 0,
    max: AT_RISK_HEALTH_FACTOR,
    label: "At risk",
    tone: "danger",
    textClass: "text-rose-700 dark:text-rose-300",
    status: { dotClass: "bg-rose-500", textClass: "text-rose-600", barClass: "bg-rose-500" },
    bar: { text: "text-danger", fill: "bg-danger", border: "border-danger" },
    segmentColor: "bg-rose-500",
    widthPct: 18,
  },
] as const

const UNKNOWN_HEALTH_BAND: HealthBand = {
  id: "unknown",
  min: Number.NaN,
  max: Number.NaN,
  label: "Unknown",
  tone: "default",
  textClass: "text-muted-foreground",
  status: { dotClass: "bg-muted-foreground", textClass: "text-muted-foreground", barClass: "bg-muted" },
  bar: { text: "text-muted-foreground", fill: "bg-muted", border: "border-border" },
  segmentColor: "bg-muted-foreground/50",
  widthPct: 0,
}

/** Resolve a health factor to its band. `null`/`NaN` → unknown; `Infinity` → safe. */
export function healthFactorBand(hf: number | null | undefined): HealthBand {
  if (hf == null || Number.isNaN(hf)) return UNKNOWN_HEALTH_BAND
  if (!Number.isFinite(hf)) return HEALTH_BANDS[0]
  return HEALTH_BANDS.find((band) => hf >= band.min && hf < band.max) ?? HEALTH_BANDS[HEALTH_BANDS.length - 1]
}

/** The risk an action that lowers the health factor to `hf` carries: "danger" under 1.20, "warning" (Risky) under 1.50, none from 1.50 up. */
export function healthFactorRisk(hf: number | null | undefined): "danger" | "warning" | null {
  if (hf == null || Number.isNaN(hf) || !Number.isFinite(hf)) return null
  if (hf < AT_RISK_HEALTH_FACTOR) return "danger"
  return hf < RISKY_HEALTH_FACTOR ? "warning" : null
}

/** Canonical label for a health factor ("Safe" / "Moderate" / "Watch" / "At risk"). */
export function healthFactorLabel(hf: number | null | undefined): string {
  return healthFactorBand(hf).label
}

/** A reader that has the number (ActionMetricRow.rawAfter) uses healthFactorOfRow and never comes here: stripping everything but digits and "." read the German "3,15" as 315 and banded every position "Safe". */
export function parseHealthFactorValue(value: string | undefined | null, locale?: string): number | null {
  if (!value || value === "—") return null
  if (value.includes("∞")) return Number.POSITIVE_INFINITY
  const parsed = parseLocaleNumber(value, locale)
  if (!Number.isFinite(parsed)) return null
  const suffix = /([KMB])\s*$/i.exec(value.trim())?.[1]?.toUpperCase()
  const scale = suffix === "K" ? 1e3 : suffix === "M" ? 1e6 : suffix === "B" ? 1e9 : 1
  return parsed * scale
}

/** The health factor a metric row stands for: the number the row carries (`rawAfter`), else its label read in the viewer's digits. */
export function healthFactorOfRow(
  row: { value: string; after?: string; rawAfter?: number | null } | null | undefined,
): number | null {
  if (!row) return null
  if (typeof row.rawAfter === "number" && !Number.isNaN(row.rawAfter)) return row.rawAfter
  return parseHealthFactorValue(row.after ?? row.value)
}

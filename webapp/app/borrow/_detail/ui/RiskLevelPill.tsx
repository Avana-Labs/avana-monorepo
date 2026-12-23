"use client"

import { cn } from "@/lib/utils"
import type { RiskLevel } from "@/app/lib/borrow-detail"
import { riskLevelLabel } from "@/app/lib/borrow-detail"
import { useTranslation } from "@/app/lib/i18n/use-translation"

type RiskLevelPillProps = {
  level: RiskLevel
  className?: string
  /** Text prefix (e.g. "Risk:"). */
  prefix?: string
  /** Render with a small dot. Defaults to true. */
  withDot?: boolean
  size?: "sm" | "md"
}

const TONE: Record<RiskLevel, { bg: string; text: string; dot: string }> = {
  low: { bg: "bg-success/10", text: "text-success", dot: "bg-success" },
  moderate: { bg: "bg-warning/10", text: "text-warning", dot: "bg-warning" },
  elevated: { bg: "bg-warning/10", text: "text-warning", dot: "bg-warning" },
  high: { bg: "bg-danger/10", text: "text-danger", dot: "bg-danger" },
}

/** A risk level's text color, as its pill shows it: green, amber or red. */
export function riskLevelTextClass(level: RiskLevel): string {
  return TONE[level].text
}

export function RiskLevelPill({ level, className, prefix, withDot = true, size = "sm" }: RiskLevelPillProps) {
  const { t } = useTranslation()
  const tone = TONE[level]
  // "Low", "Moderate" in the viewer's language (23 Dec review: they stayed English).
  const label = t(riskLevelLabel(level))
  const sizeCls = size === "md" ? "h-6 text-[12px] px-2" : "h-5 text-[11px] px-1.5"
  return (
    <span
      className={cn("inline-flex items-center gap-1 rounded-xs font-medium", sizeCls, tone.bg, tone.text, className)}
      aria-label={`${t("Risk level")} ${label}`}
      data-risk-level={level}
    >
      {withDot ? <span className={cn("size-1.5 rounded-full", tone.dot)} aria-hidden /> : null}
      {prefix ? <span className="font-medium opacity-80">{prefix}</span> : null}
      <span>{label}</span>
    </span>
  )
}

"use client"

import * as React from "react"
import type { RiskAssessment, RiskModuleFactor } from "@/app/lib/borrow-detail"
import { formatBpsAsPct, riskLevelLabel } from "@/app/lib/borrow-detail"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import {
  RiskGauge,
  RiskLevelPill,
  riskLevelTextClass,
  SectionCard,
  SectionCardCopy,
  SectionCardPrimaryMetric,
  SectionCardSupportingLabel,
} from "../ui"
import { DeltaPill } from "@/app/components/ui/live/delta-pill"
import { cn } from "@/lib/utils"

type Props = { detail: { risk: RiskAssessment } }

/** Breakdown rows the Risk Module rows replace: the premium itself is the `collateralRiskPremium` row. */
const PREMIUM_ROW_IDS = new Set(["collateralRisk"])

/**
 * The few market checks the Risk Module lists, in order, each as its own row: how much of the debt reserve is lent
 * out, how full the market's cap is, and any reported deficit. The other checks (oracle, band, depth, keepers) stay
 * off the page; a check without a reading is left out.
 */
export const KEY_RISK_CHECK_IDS = ["debtLiquidity", "capacityUsed", "reportedDeficit"] as const

/**
 * One Risk Module row: name, level pill and value; pressing it opens the row's explanation. The market
 * checks and the premium components share it, since any row's level can change as the asset matures.
 */
function RiskRow({
  id,
  label,
  description,
  pill,
  badge,
  value,
  open,
  onToggle,
  details,
}: {
  id: string
  label: string
  description: string
  /** Extra content shown under the explanation when the row is open (the premium's components, the checks). */
  details?: React.ReactNode
  pill: React.ReactNode
  badge?: React.ReactNode
  value: React.ReactNode
  open: boolean
  onToggle: () => void
}) {
  return (
    <li
      data-risk-row={id}
      className="rounded-radius-md border border-border/70 bg-background/45 transition-colors hover:border-border hover:bg-hover/40"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left"
      >
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              className={cn(
                "min-w-0 text-[15px] font-normal tracking-[-0.02em] transition-colors",
                open ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {label}
            </span>
            {pill}
            {badge}
          </div>
          {open && description ? (
            <SectionCardCopy className="mt-2 max-w-[560px] text-[13px] leading-5">{description}</SectionCardCopy>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {value}
          <svg
            width="12"
            height="12"
            viewBox="0 0 14 14"
            aria-hidden
            className={cn("text-muted-foreground transition-transform", open && "rotate-180")}
          >
            <path d="M3 5 L7 9 L11 5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      </button>
      {open && details ? <div className="px-4 pb-3">{details}</div> : null}
    </li>
  )
}

const LEVEL_RANK: Record<string, number> = { low: 0, moderate: 1, elevated: 2, high: 3 }

/** The highest level among rows (unmeasured rows ignored); null when none is measured. */
function worstLevel<T extends { level: RiskModuleFactor["level"] }>(rows: readonly T[]) {
  let worst: NonNullable<RiskModuleFactor["level"]> | null = null
  for (const row of rows) {
    if (row.level && (worst == null || (LEVEL_RANK[row.level] ?? 0) > (LEVEL_RANK[worst] ?? 0))) worst = row.level
  }
  return worst
}

const PREMIUM_HELP =
  "The extra borrow rate this collateral adds. 100 bps (basis points) = 1%. The components below add up to it."
const MARKET_SCORE_HELP =
  "0 is the lowest risk and 100 the highest. It adds up the pair, the liquidation buffer, the pool depth, the range, the price age, the premium and any trouble in the market."
/** Score inputs the hourly job stores on a collateral market (`score:<id>` metrics with their points). */
const SCORE_METRIC = "score:"
const SCORE_HELP =
  "A 0–100 score for the collateral risk premium: 0 is the lowest risk. Market checks are rated on their own and do not change the borrow rate."

/**
 * The premium's components restated to add up to the headline premium: rounding the components one by one can
 * leave them a few bps off (+0.50% listed under a +0.52% headline). The difference goes to the largest component.
 * Unchanged without a total, or when the gap is larger than rounding could explain.
 */
export function reconcileBreakdown<T extends { bps: number }>(items: readonly T[], totalBps: number | null): T[] {
  if (totalBps == null || items.length === 0 || !Number.isFinite(totalBps)) return [...items]
  const sum = items.reduce((acc, item) => acc + item.bps, 0)
  const gap = Math.round((totalBps - sum) * 100) / 100
  if (gap === 0 || Math.abs(gap) > items.length) return [...items]
  let largest = 0
  items.forEach((item, index) => {
    if (Math.abs(item.bps) > Math.abs(items[largest]!.bps)) largest = index
  })
  return items.map((item, index) => (index === largest ? { ...item, bps: item.bps + gap } : item))
}

/** A compact sub-row inside an open Risk Module row: name, level and value on one line. */
function RiskSubRow({ label, level, value }: { label: string; level: React.ReactNode; value: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 border-t border-border/60 py-2 first:border-t-0">
      <span className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
        <span className="min-w-0">{label}</span>
        {level}
      </span>
      <span className="shrink-0 font-data text-[13px] tabular-nums text-foreground">{value}</span>
    </li>
  )
}

export function RiskSection({ detail }: Props) {
  const { risk } = detail
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set())
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const metricByLabel = React.useMemo(() => {
    const map: Record<string, string> = {}
    for (const m of risk.metrics) map[m.label.toLowerCase()] = m.value
    return map
  }, [risk.metrics])

  const scoreInputs = risk.metrics.filter((m) => m.id.startsWith(SCORE_METRIC) && m.points != null)
  // The debt reserve's utilization is the Hub's, shared by every Spoke: it says so, so a Spoke page never reads it as
  // its own (Josue, 22 Dec).
  const factors = (risk.factors ?? []).map((factor) =>
    factor.id === "debtLiquidity" && factor.label === "Debt reserve utilization" ? { ...factor, label: "Hub utilization" } : factor,
  )
  const hasFactors = factors.length > 0
  const premiumFactor = factors.find((factor) => factor.ratesBorrow) ?? null
  const checks = KEY_RISK_CHECK_IDS.map((id) => factors.find((factor) => factor.id === id && !factor.ratesBorrow)).filter(
    (factor): factor is RiskModuleFactor => factor != null && (factor.level != null || factor.value != null),
  )
  const checksLevel = worstLevel(checks)
  const factorValue = (factor: RiskModuleFactor) =>
    factor.value == null ? "—" : factor.translateValue ? t(factor.value) : factor.value
  // Listed risk text stays as accordion rows; the premium row is replaced by the Risk Module's premium row. Without
  // factors the rows are the premium's components, restated so they add up to the headline premium.
  const breakdown = hasFactors
    ? risk.breakdown.filter((item) => !PREMIUM_ROW_IDS.has(item.id))
    : reconcileBreakdown(risk.breakdown, risk.premiumMaxBps == null ? risk.premiumBps : null)
  // A card made only to carry the Risk Module rows has no headline and no premium to show.
  const showPremium = !hasFactors || risk.headline !== ""
  // The headline level is the worst of the premium's and the market checks', so a "Low" premium never sits next to a
  // "High" check unexplained. On a collateral market the gauge is the market's score and a row lists its points; on an
  // asset page it scores the premium alone and says so.
  const headlineLevel =
    checksLevel && (LEVEL_RANK[checksLevel] ?? 0) > (LEVEL_RANK[risk.level] ?? 0) ? checksLevel : risk.level

  // Nothing is added to the rate: a plain zero, not a gain or a warning.
  const noPremium = risk.premiumBps === 0 && !risk.premiumMaxBps

  return (
    <SectionCard
      title={t("Risk Module")}
      rightSlot={showPremium ? <RiskLevelPill level={headlineLevel} size="md" /> : null}
      chrome="plain"
      bodyClassName="p-0"
    >
      <div className="space-y-6">
        {showPremium ? (
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                {/* C37 (Josue, 7 Dec 2026): the premium in the card's level color, the pill's green, amber or red. */}
                <SectionCardPrimaryMetric
                  className={noPremium ? undefined : riskLevelTextClass(headlineLevel)}
                  data-risk-level={headlineLevel}
                  data-testid="risk-premium-figure"
                >
                  {risk.premiumMaxBps != null
                    ? `${formatBpsAsPct(risk.premiumBps)}–${formatBpsAsPct(risk.premiumMaxBps)}`
                    : noPremium
                      ? "0.00%"
                      : formatBpsAsPct(risk.premiumBps)}
                </SectionCardPrimaryMetric>
                <SectionCardSupportingLabel>
                  ({risk.premiumMaxBps != null ? `${risk.premiumBps}–${risk.premiumMaxBps}` : risk.premiumBps} bps
                  {risk.premiumBasis === "baseRate" ? ` ${t("of the base rate")}` : ""})
                </SectionCardSupportingLabel>
                <ActionMetricHelp text={PREMIUM_HELP} topic="Collateral risk premium" />
              </div>
              {/* The premium row below already carries the name; the headline only names it when there is no row. */}
              {risk.premiumBasis === "baseRate" && !premiumFactor ? (
                <SectionCardSupportingLabel className="mt-1 block text-[12px]">
                  {t("Collateral risk premium")}
                </SectionCardSupportingLabel>
              ) : null}
            </div>
            <div className="flex flex-col items-center">
              <div className="flex items-start gap-1">
                <RiskGauge
                  score={risk.score}
                  level={risk.level}
                  label={t("{level} risk").replace("{level}", t(riskLevelLabel(risk.level)))}
                  size={140}
                />
                <ActionMetricHelp text={scoreInputs.length > 0 ? MARKET_SCORE_HELP : SCORE_HELP} topic="Risk score" />
              </div>
              {risk.lastReviewed ? (
                <SectionCardSupportingLabel className="mt-1 text-[11px]">
                  {t("Last reviewed {date}").replace("{date}", risk.lastReviewed)}
                </SectionCardSupportingLabel>
              ) : null}
            </div>
          </div>
        ) : null}


        {hasFactors ? (
          // A few rows, each opening to its explanation: the premium (what sets the borrow rate, with its
          // components), then the key market checks.
          <ul className="space-y-2" aria-label={t("Risk Module checks")}>
            {scoreInputs.length > 0 ? (
              <RiskRow
                id="riskScore"
                label={t("Risk score")}
                description={t(MARKET_SCORE_HELP)}
                pill={<RiskLevelPill level={risk.level} size="sm" />}
                value={<span className="font-data text-[13px] tabular-nums text-foreground">{risk.score}/100</span>}
                open={expanded.has("riskScore")}
                onToggle={() => toggle("riskScore")}
                details={
                  <ul aria-label={t("Risk score")}>
                    {scoreInputs.map((m) => (
                      <RiskSubRow
                        key={m.id}
                        label={t(m.label)}
                        level={<span className="shrink-0 font-data tabular-nums text-foreground">{t(m.value)}</span>}
                        value={`+${m.points}`}
                      />
                    ))}
                  </ul>
                }
              />
            ) : null}
            {premiumFactor ? (
              <RiskRow
                id={premiumFactor.id}
                label={t(premiumFactor.label)}
                description={t(premiumFactor.description)}
                pill={premiumFactor.level ? <RiskLevelPill level={premiumFactor.level} size="sm" /> : null}
                value={
                  <span className="font-data text-[13px] tabular-nums text-foreground">
                    {factorValue(premiumFactor)}
                  </span>
                }
                open={expanded.has(premiumFactor.id)}
                onToggle={() => toggle(premiumFactor.id)}
                details={
                  breakdown.length > 0 ? (
                    <ul aria-label={t("Premium components")}>
                      {breakdown.map((item) => (
                        <RiskSubRow
                          key={item.id}
                          label={t(item.label)}
                          level={<RiskLevelPill level={item.level} size="sm" />}
                          value={<DeltaPill value={item.bps / 100} format="percent" digits={2} hideZero={false} />}
                        />
                      ))}
                    </ul>
                  ) : null
                }
              />
            ) : null}
            {checks.map((factor) => (
              <RiskRow
                key={factor.id}
                id={factor.id}
                label={t(factor.label)}
                description={t(factor.description)}
                pill={factor.level ? <RiskLevelPill level={factor.level} size="sm" /> : null}
                value={<span className="font-data text-[13px] tabular-nums text-foreground">{factorValue(factor)}</span>}
                open={expanded.has(factor.id)}
                onToggle={() => toggle(factor.id)}
              />
            ))}
          </ul>
        ) : breakdown.length > 0 ? (
          <ul className="space-y-2">
            {breakdown.map((item) => {
              const relatedMetric = metricByLabel[item.label.toLowerCase()]
              return (
                <RiskRow
                  key={item.id}
                  id={item.id}
                  label={t(item.label)}
                  description={t(item.description)}
                  pill={<RiskLevelPill level={item.level} size="sm" />}
                  value={
                    <>
                      {relatedMetric ? (
                        <span className="hidden font-data text-[12px] tabular-nums text-muted-foreground sm:inline">
                          {relatedMetric}
                        </span>
                      ) : null}
                      <DeltaPill value={item.bps / 100} format="percent" digits={2} hideZero={false} />
                    </>
                  }
                  open={expanded.has(item.id)}
                  onToggle={() => toggle(item.id)}
                />
              )
            })}
          </ul>
        ) : null}
      </div>
    </SectionCard>
  )
}

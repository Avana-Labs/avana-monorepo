"use client"

import * as React from "react"
import type { RiskAssessment, RiskModuleFactor } from "@/app/lib/borrow-detail"
import { formatBpsAsPct, riskLevelLabel } from "@/app/lib/borrow-detail"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import {
  RiskGauge,
  RiskLevelPill,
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

function FactorRow({ factor }: { factor: RiskModuleFactor }) {
  const { t } = useTranslation()
  const value = factor.value == null ? "—" : factor.translateValue ? t(factor.value) : factor.value
  return (
    <li
      data-factor={factor.id}
      className="flex items-center justify-between gap-4 rounded-radius-md border border-border/70 bg-background/45 px-4 py-3"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="inline-flex min-w-0 items-center gap-1 text-[15px] font-normal tracking-[-0.02em] text-muted-foreground">
          <span className="truncate">{t(factor.label)}</span>
          <ActionMetricHelp text={factor.description} topic={factor.label} />
        </span>
        {factor.level ? (
          <RiskLevelPill level={factor.level} size="sm" />
        ) : (
          <span className="inline-flex h-5 items-center rounded-xs bg-muted px-1.5 text-[11px] font-medium text-muted-foreground">
            {t("Not measured")}
          </span>
        )}
        {factor.ratesBorrow ? (
          <span className="inline-flex h-5 items-center rounded-xs border border-border px-1.5 text-[11px] text-muted-foreground">
            {t("Sets borrow rate")}
          </span>
        ) : null}
      </div>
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

  const factors = risk.factors ?? []
  const hasFactors = factors.length > 0
  // Listed risk text stays as accordion rows; the premium row is replaced by the Risk Module's premium row.
  const breakdown = hasFactors ? risk.breakdown.filter((item) => !PREMIUM_ROW_IDS.has(item.id)) : risk.breakdown
  // A card made only to carry the Risk Module rows has no headline and no premium to show.
  const showPremium = !hasFactors || risk.headline !== ""

  return (
    <SectionCard
      title={t("Risk Module")}
      rightSlot={showPremium ? <RiskLevelPill level={risk.level} size="md" /> : null}
      chrome="plain"
      bodyClassName="p-0"
    >
      <div className="space-y-6">
        {showPremium ? (
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <SectionCardPrimaryMetric>
                  {risk.premiumMaxBps != null
                    ? `${formatBpsAsPct(risk.premiumBps)}–${formatBpsAsPct(risk.premiumMaxBps)}`
                    : formatBpsAsPct(risk.premiumBps)}
                </SectionCardPrimaryMetric>
                <SectionCardSupportingLabel>
                  ({risk.premiumMaxBps != null ? `${risk.premiumBps}–${risk.premiumMaxBps}` : risk.premiumBps} bps
                  {risk.premiumBasis === "baseRate" ? ` ${t("of the base rate")}` : ""})
                </SectionCardSupportingLabel>
              </div>
              {risk.premiumBasis === "baseRate" ? (
                <SectionCardSupportingLabel className="mt-1 block text-[12px]">
                  {t("Collateral risk premium")}
                </SectionCardSupportingLabel>
              ) : null}
            </div>
            <div className="flex flex-col items-center">
              <RiskGauge
                score={risk.score}
                level={risk.level}
                label={t("{level} risk").replace("{level}", t(riskLevelLabel(risk.level)))}
                size={140}
              />
              {risk.lastReviewed ? (
                <SectionCardSupportingLabel className="mt-1 text-[11px]">
                  {t("Last reviewed {date}").replace("{date}", risk.lastReviewed)}
                </SectionCardSupportingLabel>
              ) : null}
            </div>
          </div>
        ) : null}

        {risk.metrics.length > 0 ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {risk.metrics.map((metric) => (
              <div key={metric.id} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{t(metric.label)}</dt>
                <dd className="mt-0.5 text-sm tabular-nums">{metric.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        {hasFactors ? (
          <div className="space-y-2">
            <ul className="space-y-2" aria-label={t("Risk Module checks")}>
              {factors.map((factor) => (
                <FactorRow key={factor.id} factor={factor} />
              ))}
            </ul>
            <SectionCardCopy className="text-[12px] leading-5">
              {t("Only the collateral risk premium changes the borrow rate. The other rows are checks on the market.")}
            </SectionCardCopy>
          </div>
        ) : null}

        {breakdown.length > 0 ? (
          <div>
            <ul className="space-y-2">
              {breakdown.map((item) => {
                const open = expanded.has(item.id)
                const relatedMetric = metricByLabel[item.label.toLowerCase()]
                return (
                  <li
                    key={item.id}
                    className="rounded-radius-md border border-border/70 bg-background/45 transition-colors hover:border-border hover:bg-hover/40"
                  >
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => toggle(item.id)}
                      className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left"
                    >
                      <div className="min-w-0">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              "truncate text-[15px] font-normal tracking-[-0.02em] transition-colors",
                              open ? "text-foreground" : "text-muted-foreground",
                            )}
                          >
                            {t(item.label)}
                          </span>
                          <RiskLevelPill level={item.level} size="sm" />
                        </div>
                        {open ? (
                          <SectionCardCopy className="mt-2 max-w-[560px] text-[13px] leading-5">
                            {t(item.description)}
                          </SectionCardCopy>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {relatedMetric ? (
                          <span className="hidden font-data text-[12px] tabular-nums text-muted-foreground sm:inline">
                            {relatedMetric}
                          </span>
                        ) : null}
                        <DeltaPill value={item.bps / 100} format="percent" digits={2} hideZero={false} />
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 14 14"
                          aria-hidden
                          className={
                            open
                              ? "rotate-180 text-muted-foreground transition-transform"
                              : "text-muted-foreground transition-transform"
                          }
                        >
                          <path
                            d="M3 5 L7 9 L11 5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={1.5}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </SectionCard>
  )
}

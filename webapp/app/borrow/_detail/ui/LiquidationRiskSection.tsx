"use client"

import { FitFigure } from "@/app/lib/ui/fit-figure"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import type { LiquidationRiskStat } from "@/app/lib/detail-page/liquidation-risk"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { localizeFigureLabel, serverCompactUsd } from "@/app/lib/currency/format"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { cn } from "@/lib/utils"
import { SECTION_TITLE_CLASS, STAT_LABEL_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"

type Props = {
  stats: LiquidationRiskStat[]
  className?: string
}

function DeltaArrow({
  deltaValue,
  deltaLabel,
  goodDirection,
}: {
  deltaValue: number
  deltaLabel: string
  goodDirection: "up" | "down"
}) {
  if (!Number.isFinite(deltaValue) || deltaValue === 0) return null
  const direction = deltaValue > 0 ? "up" : "down"
  const isGood = direction === goodDirection
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 font-data text-[12px] font-normal tabular-nums",
        isGood ? "text-success" : "text-rose-500",
      )}
    >
      <span className="text-[10px] leading-none">{direction === "up" ? "▲" : "▼"}</span>
      {deltaLabel}
    </span>
  )
}

export function LiquidationRiskSection({ stats, className }: Props) {
  const { t } = useTranslation()
  const { ctx } = useCurrency()
  const money = (stat: LiquidationRiskStat, label: string) =>
    stat.format === "usd" ? serverCompactUsd(label, ctx) : localizeFigureLabel(label)
  if (stats.length === 0) return null

  return (
    <section aria-label={t("Risk monitor")} className={cn("min-w-0", className)}>
      <div className="mb-6 flex items-center gap-1.5 pb-2">
        <h2 className={cn(SECTION_TITLE_CLASS, "mb-0")}>
          {t("Risk monitor")}
        </h2>
        <ActionMetricHelp
          text={t("Market-wide liquidation activity and near-liquidation exposure over the last 24 hours.")}
          topic="Risk monitor"
        />
      </div>

      <div className="grid w-full grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-3 md:gap-x-10">
        {stats.map((stat) => (
          <article key={stat.id} className="min-w-0">
            <div className="flex items-center gap-1">
              <span className={cn("leading-snug", STAT_LABEL_CLASS)}>{t(stat.label)}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              {/* The shared stat figure, 20px on one line: compact where too long, never smaller. */}
              <span className={cn("min-w-0 max-w-full text-[20px] text-foreground", STAT_VALUE_CLASS)}>
                <FitFigure value={money(stat, stat.value)} />
              </span>
              <DeltaArrow
                deltaValue={stat.deltaValue}
                deltaLabel={money(stat, stat.deltaLabel)}
                goodDirection={stat.goodDirection}
              />
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

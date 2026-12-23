"use client"

import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import type { LiquidationRiskStat } from "@/app/lib/detail-page/liquidation-risk"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { localizeFigureLabel, serverCompactUsd } from "@/app/lib/currency/format"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { cn } from "@/lib/utils"
import { SECTION_TITLE_CLASS, STAT_LABEL_CLASS, STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/type-scale"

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

/**
 * Market Risk Monitor — Key-Statistics-style grid with small daily ▲/▼ deltas.
 * Borrow pool detail only.
 */
export function LiquidationRiskSection({ stats, className }: Props) {
  const { t } = useTranslation()
  const { ctx } = useCurrency()
  // USD stats arrive as compact USD strings (services/convex `compactUsd`).
  const money = (stat: LiquidationRiskStat, label: string) =>
    stat.format === "usd" ? serverCompactUsd(label, ctx) : localizeFigureLabel(label)
  if (stats.length === 0) return null

  return (
    <section aria-label={t("Risk monitor")} className={cn("min-w-0", className)}>
      <div className="mb-6 flex items-center gap-1.5">
        <h2 className={SECTION_TITLE_CLASS}>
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
              {/* D7: the shared stat figure (20px), on one line. */}
              <span className={cn("whitespace-nowrap text-foreground", STAT_VALUE_CLASS, statValueSizeClass(money(stat, stat.value)))}>
                {money(stat, stat.value)}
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

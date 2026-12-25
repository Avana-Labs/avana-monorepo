"use client"

import { fixedDigits, formatMultiple } from "@/app/lib/format"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { PhoneHeroStats } from "@/app/components/phone-hero-stats"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { LoopHeroMetrics } from "@/app/lib/loop-system/types"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { STAT_LABEL_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { shownBelow, shownFrom, useWindowTier } from "@/app/lib/ui/use-window-tier"

const HIDDEN = "••••••"

export function LoopHero({ metrics }: { metrics: LoopHeroMetrics }) {
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const fc = useCurrency()
  const { t } = useTranslation()
  // Only the layout this window shows is drawn (both in the server's HTML, where CSS picks).
  const tier = useWindowTier()

  // Simple means over every market in the table below (all of it, not only the rows revealed so far): the Net APY
  // column and the Leverage column.
  const stats = [
    {
      label: t("Avg Net APY"),
      value: `${fixedDigits((metrics.averageMaxApy * 100), 2)}%`,
      sensitive: false,
    },
    { label: t("Avg Leverage"), value: formatMultiple(metrics.averageMaxLeverage), sensitive: false },
  ]

  const deposits = <FitFigure roll value={showDollarAmounts ? fc.compact(metrics.totalLiquidityUsd) : HIDDEN} />

  return (
    <section className="mb-4">
      {/* From md: Total Deposits on the left, the two averages on the right. No network tag: the header's strip names
          the network. */}
      {shownFrom(tier, "md") ? (
      <div className="hidden w-full items-start justify-between gap-4 pb-4 md:flex">
        <div className="min-w-0 space-y-1.5">
          <p className={STAT_LABEL_CLASS}>{t("Total Deposits")}</p>
          <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>{deposits}</p>
        </div>

        <div className="ml-auto flex gap-8 text-right">
          {stats.map((metric) => (
            <div key={metric.label} className="min-w-0 space-y-1.5">
              <p className={cn("flex items-center justify-end gap-1.5", STAT_LABEL_CLASS)}>
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
                {metric.label}
              </p>
              <p className={cn("whitespace-nowrap text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
                {metric.sensitive && !showDollarAmounts ? HIDDEN : metric.value}
              </p>
            </div>
          ))}
        </div>

      </div>
      ) : null}

      {/* Phones: the three figures on one line, each under a one-word label. */}
      {shownBelow(tier, "md") ? (
        <div className="pb-4 md:hidden">
          <PhoneHeroStats
            testId="loop-hero-phone-stats"
            stats={[
              { label: t("Deposits"), value: deposits },
              { label: t("Net APY"), value: stats[0]!.value },
              { label: t("Leverage"), value: stats[1]!.value },
            ]}
          />
        </div>
      ) : null}
    </section>
  )
}

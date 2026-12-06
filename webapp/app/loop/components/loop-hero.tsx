"use client"

import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { NetworkBadge } from "@/app/components/network-badge"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { LoopHeroMetrics } from "@/app/lib/loop-system/types"
import { STAT_LABEL_CLASS, STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

const HIDDEN = "••••••"

export function LoopHero({ metrics }: { metrics: LoopHeroMetrics }) {
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const fc = useCurrency()
  const { t } = useTranslation()

  // Simple means over every market in the table below (all of it, not only the rows revealed so far): the Net APY
  // column and the Leverage column.
  const stats = [
    {
      label: t("Avg Net APY"),
      value: `${(metrics.averageMaxApy * 100).toFixed(2)}%`,
      sensitive: false,
      // Preview (M34): some market's figure in the average is its preview (lib/preview-series).
      preview: metrics.preview === true,
    },
    { label: t("Avg Leverage"), value: `${metrics.averageMaxLeverage.toFixed(2)}x`, sensitive: false, preview: false },
  ]

  return (
    <section className="mb-4">
      <div className="flex w-full items-start justify-between gap-4 pb-4">
        <div className="min-w-0 space-y-1.5">
          <p className={STAT_LABEL_CLASS}>{t("Total Deposits")}</p>
          <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-foreground", STAT_VALUE_CLASS, statValueSizeClass(""))}>
            {showDollarAmounts ? fc.compact(metrics.totalLiquidityUsd) : HIDDEN}
            <NetworkBadge />
          </p>
        </div>

        <div className="hidden md:ml-auto md:flex md:gap-8 md:text-right">
          {stats.map((metric) => (
            <div key={metric.label} className="min-w-0 space-y-1.5">
              <p className={cn("flex items-center justify-end gap-1.5", STAT_LABEL_CLASS)}>
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
                {metric.label}
              </p>
              <p className={cn("whitespace-nowrap text-foreground", STAT_VALUE_CLASS, statValueSizeClass(""))}>
                {metric.preview ? (
                  <span className={cn(STAT_LABEL_CLASS, "mr-1.5 font-sans font-normal")} data-preview-label="">
                    {t("Preview")}
                  </span>
                ) : null}
                {metric.sensitive && !showDollarAmounts ? HIDDEN : metric.value}
              </p>
            </div>
          ))}
        </div>

      </div>

      {/* Phones: the two figures beside Total Deposits from md sit in a compact row under it, as Borrow's hero does
          (MB5), so a phone keeps every number the desktop shows. */}
      <div className="-mt-1 grid grid-cols-2 gap-4 pb-4 md:hidden" data-testid="loop-hero-phone-stats">
        {stats.map((metric) => (
          <div key={metric.label} className="min-w-0 space-y-1">
            <p className={cn("flex items-center gap-1.5", STAT_LABEL_CLASS)}>
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
              {metric.label}
            </p>
            <p className={cn("whitespace-nowrap text-foreground", STAT_VALUE_CLASS, statValueSizeClass(""))}>
              {metric.preview ? (
                <span className={cn(STAT_LABEL_CLASS, "mr-1.5 font-sans font-normal")} data-preview-label="">
                  {t("Preview")}
                </span>
              ) : null}
              {metric.sensitive && !showDollarAmounts ? HIDDEN : metric.value}
            </p>
          </div>
        ))}
      </div>
    </section>
  )
}

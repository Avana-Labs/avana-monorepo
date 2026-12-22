"use client"

import { fixedDigits } from "@/app/lib/format"
import { useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { NetworkBadge } from "@/app/components/network-badge"
import { useCurrency } from "@/app/lib/currency/use-currency"
import type { LendPageData } from "@/app/lib/data/providers/lend"
import { aggregateLendHeroFromMarkets } from "@/app/lib/lend-system/lend-hero-aggregates"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { RollingNumber } from "@/app/components/motion/rolling-number"
import { STAT_LABEL_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

// Every figure is over the rows of the table below (all its sections); the averages weigh each market by its
// Total Deposits.
const LEND_METRICS = [
  { key: "averageApy", label: "Avg APY" },
  { key: "avgUtilization", label: "Avg Utilization" },
] as const

export function LendHero({ markets }: { markets: ReadonlyArray<LendPageData["markets"][number]> }) {
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const fc = useCurrency()
  const { t } = useTranslation()

  const metrics = useMemo(() => aggregateLendHeroFromMarkets(markets), [markets])

  return (
    <section className="mb-4">
      <div className="flex w-full items-start justify-between gap-4 pb-4">
        <div className="min-w-0 space-y-1.5">
          {/* What the Hubs hold: Earn's markets are Hub assets (Josue, 22 Dec 2026). */}
          <p className={STAT_LABEL_CLASS}>{t("Hub deposits")}</p>
          <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
            <FitFigure roll value={showDollarAmounts ? fc.compact(metrics.totalTvl) : "••••••••"} />
            <NetworkBadge />
          </p>
        </div>

        <div className="hidden md:ml-auto md:flex md:gap-8 md:text-right">
          {LEND_METRICS.map((metric) => (
            <div key={metric.key} className="min-w-0 space-y-1.5">
              <p className={cn("flex items-center justify-end gap-1.5", STAT_LABEL_CLASS)}>
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
                {t(metric.label)}
              </p>
              <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
                {showDollarAmounts ? (
                  <RollingNumber
                    value={
                      metric.key === "averageApy"
                        ? `${fixedDigits(metrics.weightedApy, 2)}%`
                        : `${fixedDigits(metrics.weightedUtilization, 2)}%`
                    }
                  />
                ) : (
                  "••••••••"
                )}
              </p>
            </div>
          ))}
        </div>

      </div>
    </section>
  )
}

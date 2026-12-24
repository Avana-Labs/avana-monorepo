"use client"

import { fixedDigits } from "@/app/lib/format"
import { useMemo } from "react"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { PhoneHeroStats } from "@/app/components/phone-hero-stats"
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
  // Rates are the markets', not the visitor's money: Hide balances leaves them showing, as the Loop and Borrow heroes do.
  const figure = (key: (typeof LEND_METRICS)[number]["key"]) => (
    <RollingNumber
      value={key === "averageApy" ? `${fixedDigits(metrics.weightedApy, 2)}%` : `${fixedDigits(metrics.weightedUtilization, 2)}%`}
    />
  )

  const deposits = <FitFigure roll value={showDollarAmounts ? fc.compact(metrics.totalTvl) : "••••••••"} />

  return (
    <section className="mb-4">
      {/* From md: Hub deposits on the left, the two averages on the right. No network tag: the header's strip names
          the network (Josue, 23 Dec 2026). */}
      <div className="hidden w-full items-start justify-between gap-4 pb-4 md:flex">
        <div className="min-w-0 space-y-1.5">
          {/* What the Hubs hold: Earn's markets are Hub assets (Josue, 22 Dec 2026). */}
          <p className={STAT_LABEL_CLASS}>{t("Hub deposits")}</p>
          <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>{deposits}</p>
        </div>

        <div className="hidden md:ml-auto md:flex md:gap-8 md:text-right">
          {LEND_METRICS.map((metric) => (
            <div key={metric.key} className="min-w-0 space-y-1.5">
              <p className={cn("flex items-center justify-end gap-1.5", STAT_LABEL_CLASS)}>
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
                {t(metric.label)}
              </p>
              <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>{figure(metric.key)}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Phones: the three figures on one line, each under a one-word label (Josue, 23 Dec 2026). How it works sits
          in the filter row beside the search there, as on Borrow and Loop. */}
      <div className="pb-4 md:hidden">
        <PhoneHeroStats
          testId="lend-hero-phone-stats"
          stats={[
            { label: t("Deposits"), value: deposits },
            { label: t("Avg APY"), value: figure("averageApy") },
            { label: t("Utilization"), value: figure("avgUtilization") },
          ]}
        />
      </div>
    </section>
  )
}

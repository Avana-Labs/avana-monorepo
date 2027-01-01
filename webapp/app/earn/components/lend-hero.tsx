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
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"

const LEND_METRICS = [
  { key: "averageApy", label: "Avg APY" },
  { key: "avgUtilization", label: "Avg Utilization" },
] as const

export function LendHero({ markets }: { markets: ReadonlyArray<LendPageData["markets"][number]> }) {
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const fc = useCurrency()
  const { t } = useTranslation()

  // At the price each row shows, so the header is the sum of the groups below it.
  const priceFor = useCanonicalPriceFor()
  const shown = useMemo(() => markets.map((market) => ({ ...market, tvlUsd: shownTvlUsd(market, priceFor(market.symbol)) })), [markets, priceFor])
  const metrics = useMemo(() => aggregateLendHeroFromMarkets(shown), [shown])
  const figure = (key: (typeof LEND_METRICS)[number]["key"]) => (
    <RollingNumber
      value={key === "averageApy" ? `${fixedDigits(metrics.weightedApy, 2)}%` : `${fixedDigits(metrics.weightedUtilization, 2)}%`}
    />
  )

  const deposits = <FitFigure roll value={showDollarAmounts ? fc.compact(metrics.totalTvl) : "••••••••"} />

  return (
    <section className="mb-4">
      {/* From md: Hub deposits on the left, the two averages on the right. No network tag: the header's strip names
          the network. */}
      <div className="hidden w-full items-start justify-between gap-4 pb-4 md:flex">
        <div className="min-w-0 space-y-1.5">
          {/* What the Hubs hold: Earn's markets are Hub assets. */}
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

      {/* Phones: the three figures on one line, each under a one-word label. How it works sits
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

/** A market's deposits at the price its row shows: its tokens × that price, as the row reprices them (lend-asset-spokes rowTokenAmounts). */
export function shownTvlUsd(
  market: Pick<LendPageData["markets"][number], "tvlUsd" | "suppliedTokens" | "unitPriceUsd" | "usdTotals">,
  shownPriceUsd: number | undefined,
): number | undefined {
  const { tvlUsd, suppliedTokens, unitPriceUsd, usdTotals } = market
  const repriced =
    !usdTotals &&
    shownPriceUsd !== undefined &&
    Number.isFinite(shownPriceUsd) &&
    shownPriceUsd > 0 &&
    unitPriceUsd !== undefined &&
    shownPriceUsd !== unitPriceUsd &&
    suppliedTokens !== undefined &&
    Number.isFinite(suppliedTokens)
  return repriced ? suppliedTokens * shownPriceUsd : tvlUsd
}

"use client"

import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { STAT_LABEL_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { PhoneHeroStats } from "@/app/components/phone-hero-stats"
import { shownBelow, shownFrom, useWindowTier } from "@/app/lib/ui/use-window-tier"

type BorrowHeroMetrics = {
  totalTvlUsd: number
  totalCollateralUsd: number
  availableCreditUsd: number
  outstandingLoansUsd: number
  totalTvlChangePct: number
}

function MetricsView({ metrics }: { metrics: BorrowHeroMetrics }) {
  const fc = useCurrency()
  const { t } = useTranslation()
  // Pledged and loans leave Loop's pools out (`borrowOnlyTotals`): Loop's own page counts those. Credit is the Hub's.
  const pledged = fc.compact(metrics.totalTvlUsd)
  const available = fc.compact(metrics.availableCreditUsd)
  const loans = fc.compact(metrics.outstandingLoansUsd)
  // Only the layout this window shows is drawn (both in the server's HTML, where CSS picks).
  const tier = useWindowTier()
  return (
    <div className="pb-4">
      {/* From md: Collaterals Pledged on the left, the two other figures on the right. No network tag: the header's
          strip names the network. */}
      {shownFrom(tier, "md") ? (
      <div className="hidden w-full items-start justify-between gap-4 md:flex">
        <div className="min-w-0 space-y-1.5">
          <p className={STAT_LABEL_CLASS}>{t("Collaterals Pledged")}</p>
          <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
            <FitFigure roll value={pledged} />
          </p>
        </div>

        <div className="ml-auto flex gap-8 text-right">
          <div className="min-w-0 space-y-1.5">
            <p className={cn("flex items-center justify-end gap-1.5", STAT_LABEL_CLASS)}>
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
              {t("Available to borrow")}
            </p>
            <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
              <FitFigure roll value={available} />
            </p>
          </div>

          <div className="min-w-0 space-y-1.5">
            <p className={cn("flex items-center justify-end gap-1.5", STAT_LABEL_CLASS)}>
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
              {t("Outstanding Loans")}
            </p>
            <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
              <FitFigure roll value={loans} />
            </p>
          </div>
        </div>
      </div>
      ) : null}

      {/* Phones: the three figures on one line, each under a one-word label. */}
      {shownBelow(tier, "md") ? (
        <PhoneHeroStats
          testId="borrow-hero-phone-stats"
          stats={[
            { label: t("Pledged"), value: <FitFigure roll value={pledged} /> },
            { label: t("Available"), value: <FitFigure roll value={available} /> },
            { label: t("Borrowed"), value: <FitFigure roll value={loans} /> },
          ]}
        />
      ) : null}
    </div>
  )
}

/**
 * Borrow hero headline metrics. The caller owns which page-data snapshot is
 * current (server fallback vs session-backed client refresh), so this stays a
 * pure view over one consistent metrics object.
 */
export function BorrowHeroLiveMetrics({ metrics }: { metrics: BorrowHeroMetrics }) {
  return <MetricsView metrics={metrics} />
}

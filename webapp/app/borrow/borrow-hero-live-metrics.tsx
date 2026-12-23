"use client"

import Link from "next/link"
import { NetworkBadge } from "@/app/components/network-badge"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { STAT_LABEL_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

type BorrowHeroMetrics = {
  totalTvlUsd: number
  totalCollateralUsd: number
  availableCreditUsd: number
  outstandingLoansUsd: number
  totalTvlChangePct: number
  loopPledgedUsd?: number
}

function MetricsView({ metrics }: { metrics: BorrowHeroMetrics }) {
  const fc = useCurrency()
  const { t } = useTranslation()
  return (
    <div className="pb-4">
      <div className="flex w-full items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          {/* Σ of the markets' pledged collateral, less what sits in Loop pools: that is Loop's Total Deposits, so the
              two pages never count one pledge twice. Credit and loans are the Hub's, Loop's draws included. */}
          <p className={STAT_LABEL_CLASS}>{t("Collaterals Pledged")}</p>
          <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
            <FitFigure roll value={fc.compact(metrics.totalTvlUsd)} />
            <NetworkBadge />
          </p>
          {metrics.loopPledgedUsd && metrics.loopPledgedUsd > 0 ? (
            <p className="mb-0 text-[12px] text-muted-foreground">
              <Link href="/loop" className="hover:text-foreground">
                {t("+{amount} pledged through Loop").replace("{amount}", fc.compact(metrics.loopPledgedUsd))}
              </Link>
            </p>
          ) : null}
        </div>

        <div className="hidden md:ml-auto md:flex md:gap-8 md:text-right">
          <div className="min-w-0 space-y-1.5">
            <p className={cn("flex items-center justify-end gap-1.5", STAT_LABEL_CLASS)}>
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
              {t("Available to borrow")}
            </p>
            <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
              <FitFigure roll value={fc.compact(metrics.availableCreditUsd)} />
            </p>
          </div>

          <div className="min-w-0 space-y-1.5">
            <p className={cn("flex items-center justify-end gap-1.5", STAT_LABEL_CLASS)}>
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
              {t("Outstanding Loans")}
            </p>
            <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
              <FitFigure roll value={fc.compact(metrics.outstandingLoansUsd)} />
            </p>
          </div>
        </div>

      </div>

      {/* Mobile only: the two figures shown inline on desktop are hidden below md, so surface a
      condensed row that keeps all three numbers present at phone width. */}
      <div className="mt-3 grid grid-cols-2 gap-4 md:hidden">
        <div className="min-w-0 space-y-1">
          <p className={cn("flex items-center gap-1.5", STAT_LABEL_CLASS)}>
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
            {t("Available to borrow")}
          </p>
          <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
            <FitFigure roll value={fc.compact(metrics.availableCreditUsd)} />
          </p>
        </div>
        <div className="min-w-0 space-y-1">
          <p className={cn("flex items-center gap-1.5", STAT_LABEL_CLASS)}>
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
            {t("Outstanding Loans")}
          </p>
          <p className={cn("text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
            <FitFigure roll value={fc.compact(metrics.outstandingLoansUsd)} />
          </p>
        </div>
      </div>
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

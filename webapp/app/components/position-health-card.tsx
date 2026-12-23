"use client"

import { HealthFactorPositionBar } from "@/app/components/action-page/action-health-factor-bar"
import { PANEL_SURFACE_CLASS } from "@/app/components/card-surface-tokens"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { formatChartValue } from "@/app/components/charts/format"
import { healthFactorBarTone } from "@/app/lib/action-system/health-factor-ui"
import { fixedDigits } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { DUST_USD, usePositionSummary } from "@/app/portfolio-2/use-position-summary"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

const MASK = "••••"
const hfText = (hf: number | null) => (hf != null && Number.isFinite(hf) ? fixedDigits(hf, 2) : "∞")

/**
 * The wallet's health at a glance: the lowest health factor large over its bar (only with debt), then Net value,
 * Deposited and Borrowed. It sat at the top of Ask AI's right panel and moved to Notifications, under Needs you
 * (Josue, 23 Dec). Settings → Hide balances turns the amounts to dots; the health factor stays.
 */
export function PositionHealthCard({ className }: { className?: string }) {
  const { t } = useTranslation()
  const { walletId, figures, pending } = usePositionSummary()
  const hidden = useOptionalDisplayPreferences()?.showDollarAmounts === false
  const amount = (value: number) => (hidden ? MASK : formatChartValue("usd", value))
  if (!walletId) return null
  const hf = figures.lowestHealthFactor
  const hasDebt = !pending && figures.borrowedUsd >= DUST_USD
  const tone = healthFactorBarTone(hasDebt ? hf : null)
  return (
    <section data-testid="position-health-card" className={cn(PANEL_SURFACE_CLASS, className)}>
      {hasDebt ? (
        <div className="pb-3">
          <span className="text-[13px] leading-5 text-muted-foreground">{t("Health factor")}</span>
          <div
            className={cn("mt-0.5 text-[30px] font-medium leading-9 tracking-[-0.02em] tabular-nums", tone.text)}
            data-testid="position-health-card-hf"
          >
            {hfText(hf)}
          </div>
          <HealthFactorPositionBar value={hf} className="mt-2.5" heightClassName="h-1" />
        </div>
      ) : null}
      <dl className={cn("mb-0 flex justify-between gap-3", hasDebt && "border-t border-border/50 pt-3")}>
        {[
          [t("Net value"), figures.netValueUsd],
          [t("Deposited"), figures.suppliedUsd],
          [t("Borrowed"), figures.borrowedUsd],
        ].map(([label, value]) => (
          <div key={label as string} className="min-w-0">
            <dt className="text-[12px] leading-4 text-muted-foreground">{label}</dt>
            <dd className="mb-0 mt-1 text-[15px] font-medium leading-5 tabular-nums text-foreground">
              {pending ? <Skeleton className="h-4 w-14" /> : <FitFigure value={amount(value as number)} />}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

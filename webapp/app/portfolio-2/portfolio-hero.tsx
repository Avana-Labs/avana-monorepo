"use client"

import { useMemo, useState, type ReactNode } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import type { ChartValueFormat } from "@/app/components/charts/types"
import { HealthFactorPositionBar } from "@/app/components/action-page/action-health-factor-bar"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { formatApy } from "@/app/lib/format"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import { api } from "@/convex/_generated/api"
import { cn } from "@/lib/utils"
import type { ComboLineId, ComboSeries } from "./chart/combo-chart-model"
import { heroGreeting } from "./chart/hero-greeting"
import { portfolioChartFeed } from "./chart/portfolio-feed"

const MASK = "••••"

/** Live figures for the headline and readout; the chart's history comes in `history`. */
export type PortfolioFigures = {
  netValueUsd: number
  netApyPct: number | null
  suppliedUsd: number
  suppliedApyPct: number | null
  borrowedUsd: number
  /** "GHO · 5.31% APR". */
  borrowedCaption: string | null
  lowestHealthFactor: number | null
  /** Where the lowest health factor is ("Aerodrome Slipstream", "Stable Loop · USDC/USDT"). */
  lowestHealthWhere: string | null
  availableToBorrowUsd: number
  spokeCount: number
}

function useDisplayName(): string | null {
  if (!hasConvexClient) return null
  return useDisplayNameWithConvex()
}

function useDisplayNameWithConvex(): string | null {
  const { isAuthenticated } = useConvexAuth()
  const { walletId } = useAvanaIdentity()
  const profile = useQuery(api.wallet.profiles.getMine, isAuthenticated && walletId ? {} : "skip") as
    | { preferences?: { name?: string } }
    | null
    | undefined
  return profile?.preferences?.name ?? null
}

/** A readout figure in the old Portfolio's stat-card number style, stepping down as the text grows. */
function statValueClass(value: string, className?: string) {
  return cn("mt-1 truncate text-foreground", STAT_VALUE_CLASS, statValueSizeClass(value), className)
}

const METRICS: readonly ComboLineId[] = ["netValue", "supplied", "borrowed", "healthFactor"]

export function PortfolioHero({
  figures,
  history,
  historyPending = false,
}: {
  figures: PortfolioFigures
  history: ComboSeries
  /** The history is still loading; the chart draws today's figures meanwhile and fills in once it arrives. */
  historyPending?: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { exact } = useCurrency()
  const guest = useTransactAccess() === "guest"
  const displayName = useDisplayName()
  const [greetingNow] = useState(() => new Date())
  // A guest has no wallet, so the greeting never carries a name.
  const greeting = useMemo(() => heroGreeting(guest ? null : displayName, greetingNow, t), [displayName, greetingNow, guest, t])
  const [metric, setMetric] = useState<ComboLineId>("netValue")
  const [nowMs] = useState(() => Date.now())

  const labels: Record<ComboLineId, string> = {
    netValue: t("Net value"),
    supplied: t("Supplied"),
    borrowed: t("Borrowed"),
    healthFactor: t("Health factor"),
  }
  // The health factor has a line only while something is owed (or was, in its history).
  const metrics = METRICS.filter(
    (id) => id !== "healthFactor" || figures.lowestHealthFactor != null || history.healthFactor.length > 0,
  )
  const shown = metrics.includes(metric) ? metric : "netValue"

  // The detail pages' hero chart, one line at a time (its metric tabs): every range ends on today's figure, and a line
  // with nothing recorded yet runs flat at it, so the chart always draws.
  const feed = useMemo(() => {
    const today: Record<ComboLineId, number | null> = {
      netValue: figures.netValueUsd,
      supplied: figures.suppliedUsd,
      borrowed: figures.borrowedUsd,
      healthFactor: figures.lowestHealthFactor,
    }
    const valueFormat: ChartValueFormat = shown === "healthFactor" ? "ratio" : "usd"
    const meta =
      shown === "netValue" && figures.netApyPct != null ? `${t("Net APY")} ${formatApy(figures.netApyPct)}` : undefined
    return portfolioChartFeed({ history: history[shown], today: today[shown], valueFormat, nowMs, meta })
  }, [figures, history, nowMs, shown, t])

  const m = (value: string) => (showDollarAmounts ? value : MASK)
  const hfValue = figures.lowestHealthFactor
  const hfBand = healthFactorBand(hfValue)
  const supplied = m(exact(figures.suppliedUsd))
  const borrowed = m(exact(figures.borrowedUsd))
  const healthFactor = formatHealthFactor(hfValue)
  const available = m(exact(figures.availableToBorrowUsd))

  return (
    <section>
      {/* P25: a small muted label over the balance, so the balance is the one large figure. */}
      <h1 className="truncate text-[14px] font-normal leading-5 text-muted-foreground">{greeting}</h1>

      <div className="mt-1.5" aria-busy={historyPending || undefined} data-testid="portfolio2-hero-chart">
        <MarketHeroChart
          feed={feed}
          defaultRange="1D"
          showEmptyRanges
          // The health factor is not an amount: it stays visible when amounts are hidden.
          hideValue={!showDollarAmounts && shown !== "healthFactor"}
          gradientId="portfolio2HeroFill"
          balanceVariant="hero"
          height={240}
          // P24: no value axis, no dates and no value pill on this chart; the ranges, tabs and hover readout stay.
          showAxes={false}
          metricTabs={metrics.map((id) => labels[id])}
          activeMetricTab={labels[shown]}
          onMetricTabChange={(label) => setMetric(metrics.find((id) => labels[id] === label) ?? "netValue")}
        />
      </div>

      <div className="mt-[18px] grid grid-cols-2 border-y border-border md:grid-cols-4">
        <ReadoutFigure
          label={t("Supplied")}
          value={supplied}
          caption={figures.suppliedApyPct != null ? `${formatApy(figures.suppliedApyPct)} APY` : null}
        />
        <ReadoutFigure label={t("Borrowed")} value={borrowed} caption={figures.borrowedCaption} />
        <ReadoutFigure
          label={t("Lowest health factor")}
          value={healthFactor}
          valueClassName={hfValue != null ? hfBand.textClass : undefined}
          caption={
            hfValue != null ? (
              <>
                <HealthFactorPositionBar value={hfValue} heightClassName="h-1" className="my-2" />
                {figures.lowestHealthWhere}
              </>
            ) : (
              t("No debt")
            )
          }
        />
        <ReadoutFigure
          label={t("Available to borrow")}
          value={available}
          caption={
            figures.spokeCount === 1
              ? t("Across 1 Spoke")
              : t("Across {count} Spokes").replace("{count}", String(figures.spokeCount))
          }
        />
      </div>
    </section>
  )
}

/** One readout figure: its label, its value in the stat-card style, and one line under it. */
function ReadoutFigure({
  label,
  value,
  valueClassName,
  caption,
}: {
  label: string
  value: string
  valueClassName?: string
  caption: ReactNode
}) {
  return (
    <div className="border-border py-4 pl-[18px] pr-0 first:pl-0 md:border-l md:first:border-l-0">
      <div className="text-[13px] text-muted-foreground">{label}</div>
      <div className={statValueClass(value, valueClassName)}>{value}</div>
      {caption ? <div className="mt-1 text-[13px] text-muted-foreground">{caption}</div> : null}
    </div>
  )
}

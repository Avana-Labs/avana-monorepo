"use client"

import { useMemo, useState } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import type { ChartValueFormat } from "@/app/components/charts/types"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { formatApy } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { HERO_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { api } from "@/convex/_generated/api"
import type { ComboLineId, ComboSeries } from "./chart/combo-chart-model"
import { heroGreeting } from "./chart/hero-greeting"
import { portfolioChartFeed } from "./chart/portfolio-feed"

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

const METRICS: readonly ComboLineId[] = ["netValue", "supplied", "borrowed", "healthFactor"]

/** Every detail hero's chart height (PoolHero, AssetHero, LendHero and Loop's MarketHero: `height={310}`). */
export const DETAIL_HERO_CHART_HEIGHT = 310

/**
 * The Portfolio chart's height: shorter than the detail heroes' 310px. It has no value axis or dates, so at their height
 * its line and fill took the whole box under the balance and read far larger than theirs. It keeps the same 58px under
 * its top edge for the balance (HeroAreaChart), so the line stays clear of it.
 */
export const PORTFOLIO_HERO_CHART_HEIGHT = 160

/**
 * V33: the chart is smaller as a whole, not only shorter. It was 200px tall across the main column (about 732px at
 * 1440); cutting the height alone left it squashed and long. It is 80% of that box both ways, 160px by at most 586px,
 * the old proportions, with its ranges and line tabs under it at the same width. Narrower columns (phones) keep their
 * full width.
 */
export const PORTFOLIO_HERO_CHART_WIDTH_CLASS = "w-full max-w-[586px]"

/** Where every detail hero draws its figure: over the chart's top-left corner, 2px up (PoolHero's balanceClassName). */
export const DETAIL_HERO_BALANCE_CLASS = "absolute left-0 top-0 z-10 -translate-y-0.5"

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

  return (
    <section>
      {/* P25: a small muted label over the balance, so the balance is the one large figure. */}
      <h1 className={`truncate ${HERO_LABEL_CLASS}`}>{greeting}</h1>

      {/* 8px less the figure's 2px lift (DETAIL_HERO_BALANCE_CLASS): the label stays 6px over the balance. */}
      <div
        className={`mt-2 ${PORTFOLIO_HERO_CHART_WIDTH_CLASS}`}
        aria-busy={historyPending || undefined}
        data-testid="portfolio2-hero-chart"
      >
        <MarketHeroChart
          feed={feed}
          defaultRange="1D"
          showEmptyRanges
          // The health factor is not an amount: it stays visible when amounts are hidden.
          hideValue={!showDollarAmounts && shown !== "healthFactor"}
          gradientId="portfolio2HeroFill"
          balanceVariant="hero"
          // The detail heroes' chart, shorter (PORTFOLIO_HERO_CHART_HEIGHT): the balance over its top-left corner, in
          // the space the plot leaves above its line, and the ranges and line tabs under it.
          height={PORTFOLIO_HERO_CHART_HEIGHT}
          balanceClassName={DETAIL_HERO_BALANCE_CLASS}
          // P24: no value axis, no dates and no value pill on this chart; the ranges, tabs and hover readout stay.
          showAxes={false}
          metricTabs={metrics.map((id) => labels[id])}
          activeMetricTab={labels[shown]}
          onMetricTabChange={(label) => setMetric(metrics.find((id) => labels[id] === label) ?? "netValue")}
        />
      </div>

    </section>
  )
}


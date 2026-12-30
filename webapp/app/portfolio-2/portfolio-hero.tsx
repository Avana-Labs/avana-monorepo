"use client"

import { useEffect, useMemo, useState } from "react"
import { safeReadParsed, safeSetItem } from "@/app/lib/safe-local-storage"
import { useConvexAuth } from "convex/react"
import { formatChartValue } from "@/app/components/charts/format"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import type { ChartValueFormat } from "@/app/components/charts/types"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatHealthFactor } from "@/app/lib/home-view-model"
import { useTransactAccess } from "@/app/lib/transact-access"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { FitText } from "@/app/lib/ui/fit-text"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { cn } from "@/lib/utils"
import { Skeleton, SkeletonText } from "@/components/ui/skeleton"
import { formatChartPointLabel } from "@/app/components/charts/format"
import type { ChartRangeOption } from "@/app/components/charts/types"
import { chartStart, fundedPoints, rangeLine, valueAt, type ComboLineId } from "./chart/combo-chart-model"
import { COMBO_LINE_COLORS, PortfolioComboChart } from "./chart/portfolio-combo-chart"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { heroGreeting, shortGreeting } from "./chart/hero-greeting"
import { portfolioChartFeed } from "./chart/portfolio-feed"
import type { PortfolioSeries } from "./chart/portfolio-history"

export type PortfolioFigures = {
  netValueUsd: number
  netApyPct: number | null
  suppliedUsd: number
  suppliedApyPct: number | null
  borrowedUsd: number
  borrowedCaption: string | null
  lowestHealthFactor: number | null
  /** Where the lowest health factor is ("Aerodrome Slipstream", "Stable Loop · USDC/USDT"). */
  lowestHealthWhere: string | null
  availableToBorrowUsd: number
  spokeCount: number
  pledgedUsd?: number
  stakedUsd?: number
  lpBorrowUsd?: number
  walletUsd?: number
  loopUsd?: number
}

/** The wallet's chosen name, and whether it is still being read (the greeting waits for it, never adds it later). */
type DisplayName = { name: string | null; loading: boolean }
const NO_NAME: DisplayName = { name: null, loading: false }

function useDisplayName(): DisplayName {
  if (!hasConvexClient) return NO_NAME
  return useDisplayNameWithConvex()
}

const nameKey = (wallet: string) => `avana:profile-name:v1:${wallet.toLowerCase()}`

function useDisplayNameWithConvex(): DisplayName {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const { walletId } = useAvanaIdentity()
  const asked = isAuthenticated && Boolean(walletId)
  const profile = useTabRead(api.wallet.profiles.getMine, asked ? {} : "skip") as
    | { preferences?: { name?: string } }
    | null
    | undefined
  const loaded = asked && profile !== undefined
  const name = profile?.preferences?.name ?? null
  // The name this device last read paints at once after a refresh; the live read then replaces it.
  const hydrated = useHydrated()
  const kept = useMemo(
    () =>
      hydrated && walletId
        ? safeReadParsed<{ name: string | null } | null>(
            nameKey(walletId),
            (raw) => {
              const value: unknown = JSON.parse(raw)
              return { name: typeof value === "string" && value ? value : null }
            },
            () => null,
          )
        : null,
    [hydrated, walletId],
  )
  useEffect(() => {
    if (loaded && walletId) safeSetItem(nameKey(walletId), JSON.stringify(name))
  }, [loaded, name, walletId])
  if (loaded) return { name, loading: false }
  if (kept) return { name: kept.name, loading: false }
  return { name: null, loading: isLoading || asked }
}

/** The combined chart's lines; the health factor draws only where there is one (with debt). */
const ALL_LINES: readonly ComboLineId[] = ["netValue", "healthFactor", "supplied", "borrowed"]

/** Every detail hero's chart height (PoolHero, AssetHero, LendHero and Loop's MarketHero: `height={310}`). */
export const DETAIL_HERO_CHART_HEIGHT = 310

/** The Portfolio chart's height. */
export const PORTFOLIO_HERO_CHART_HEIGHT = 152

export const DETAIL_HERO_BALANCE_CLASS = "absolute left-0 top-0 z-10 -translate-y-0.5"

export function PortfolioGreeting({ pending = false, className }: { pending?: boolean; className?: string }) {
  const { t } = useTranslation()
  const guest = useTransactAccess() === "guest"
  const displayName = useDisplayName()
  const [greetingNow] = useState(() => new Date())
  // A guest has no wallet, so the greeting never carries a name.
  const hydrated = useHydrated()
  const greeting = useMemo(
    () => (hydrated ? heroGreeting(guest ? null : displayName.name, greetingNow, t) : "\u00a0"),
    [displayName.name, greetingNow, guest, hydrated, t],
  )
  const waiting = pending || (!guest && displayName.loading)
  return (
    <h1
      className={cn("text-[20px] font-normal leading-7 text-foreground md:text-[22px]", className)}
      data-testid="portfolio2-greeting"
    >
      {/* The server does not know the visitor's clock, so until hydration the bar holds no words at all (never "Good afternoon" in the page then "Good morning"); after it, the visitor's own greeting sizes it. */}
      {waiting || !hydrated ? (
        hydrated ? (
          <SkeletonText>{greeting}</SkeletonText>
        ) : (
          <Skeleton className="inline-block h-[0.9em] w-[8em] rounded-xs align-[-0.1em]" />
        )
      ) : (
        <FitText text={greeting} short={(guest ? null : shortGreeting(displayName.name, t)) ?? greeting} />
      )}
    </h1>
  )
}

export function PortfolioHero({
  figures,
  history,
  historyPending = false,
  figuresPending = false,
}: {
  figures: PortfolioFigures
  history: PortfolioSeries
  /** Some part of the figures is still being read and this device has no copy: gray pills, never a partial sum. */
  figuresPending?: boolean
  historyPending?: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const pending = figuresPending || historyPending
  const [nowMs] = useState(() => Date.now())
  const [hoverSummary, setHoverSummary] = useState<SummaryFigures | null>(null)

  const today = useMemo<Record<ComboLineId, number | null>>(
    () => ({
      netValue: figures.netValueUsd,
      supplied: figures.suppliedUsd,
      borrowed: figures.borrowedUsd,
      healthFactor: figures.lowestHealthFactor,
    }),
    [figures],
  )
  const feed = useMemo(() => {
    const valueFormat: ChartValueFormat = "usd"
    return portfolioChartFeed({ history: history.netValue, today: today.netValue, valueFormat, nowMs })
  }, [history, nowMs, today])
  const seriesFor = (range: ChartRangeOption): { series: PortfolioSeries; domain: { min: number; max: number } } => {
    const net = fundedPoints(history.netValue, today.netValue)
    const start = chartStart(range, nowMs, net, [history.supplied, history.borrowed, history.healthFactor])
    const label = (time: number) => formatChartPointLabel(new Date(time).toISOString(), range)
    const series = {} as PortfolioSeries
    for (const id of ALL_LINES) {
      series[id] = rangeLine(id === "netValue" ? net : history[id], today[id], start, nowMs, label)
    }
    series.staked = rangeLine(history.staked ?? [], figures.stakedUsd ?? null, start, nowMs, label)
    return { series, domain: { min: start, max: nowMs } }
  }

  return (
    <section>
      <div
        aria-busy={pending || undefined}
        data-testid="portfolio2-hero-chart"
      >
        <MarketHeroChart
          feed={feed}
          defaultRange="1D"
          showEmptyRanges
          // A loading frame until the history is in, never a flat line at today's figure; calm skeleton bars, not the detail pages' wave.
          loading={pending}
          loadingLook="skeleton"
          valuePending={figuresPending}
          hideValue={!showDollarAmounts}
          gradientId="portfolio2HeroFill"
          balanceVariant="stat"
          height={PORTFOLIO_HERO_CHART_HEIGHT}
          aside={<PortfolioHeroSummary figures={figures} hovered={hoverSummary} hidden={!showDollarAmounts} pending={figuresPending} />}
          asideLabel={t("Net value")}
          showAxes={false}
          renderPlot={({ range, height, onScrub }) => {
            const { series, domain } = seriesFor(range)
            return (
              <PortfolioComboChart
                series={series}
                shown={ALL_LINES}
                domain={domain}
                hidden={!showDollarAmounts}
                formatUsd={(value) => formatChartValue("usd", value)}
                onHover={onScrub}
                onHoverTime={(time) => setHoverSummary(time == null ? null : summaryAtTime(series, time, figures))}
                height={height}
              />
            )
          }}
        />
      </div>

    </section>
  )
}

type SummaryFigures = Pick<PortfolioFigures, "suppliedUsd" | "stakedUsd" | "borrowedUsd"> & { healthFactor: number | null }

const todaySummary = (live: PortfolioFigures): SummaryFigures => ({
  suppliedUsd: live.suppliedUsd,
  stakedUsd: live.stakedUsd,
  borrowedUsd: live.borrowedUsd,
  healthFactor: live.lowestHealthFactor,
})

export function summaryAtTime(series: PortfolioSeries, time: number | null, live: PortfolioFigures): SummaryFigures {
  const today = todaySummary(live)
  if (time == null) return today
  return {
    suppliedUsd: valueAt(series.supplied, time) ?? today.suppliedUsd,
    stakedUsd: valueAt(series.staked ?? [], time) ?? today.stakedUsd,
    borrowedUsd: valueAt(series.borrowed, time) ?? today.borrowedUsd,
    healthFactor: valueAt(series.healthFactor, time) ?? today.healthFactor,
  }
}

type SummaryRowId = keyof SummaryFigures

type SummaryRowItem = { id: SummaryRowId; label: string; value: number | null }

/** The summary's rows. Net value is the balance above them; Deposited, Borrowed and Health always show, so the frame never grows as the figures load. Staked (Umbrella) is part of the net value, so it has its row whenever something is staked. */
const SUMMARY_ROWS: readonly { id: SummaryRowId; label: string }[] = [
  { id: "suppliedUsd", label: "Deposited" },
  { id: "stakedUsd", label: "Staked" },
  { id: "borrowedUsd", label: "Borrowed" },
  { id: "healthFactor", label: "Health" },
]

/** The chart line each row's dot stands for; the stake has no line, so its dot is gray. */
const SUMMARY_LINES: Readonly<Record<SummaryRowId, ComboLineId | null>> = {
  suppliedUsd: "supplied",
  stakedUsd: null,
  borrowedUsd: "borrowed",
  healthFactor: "healthFactor",
}

export function summaryRows(figures: PortfolioFigures): SummaryRowItem[] {
  const today = todaySummary(figures)
  return SUMMARY_ROWS.filter((row) => row.id !== "stakedUsd" || (figures.stakedUsd ?? 0) > 0).map((row) => ({
    ...row,
    value: today[row.id] ?? null,
  }))
}

function SummaryRow({ line, label, value, pending = false }: { line: ComboLineId | null; label: string; value: string; pending?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 text-[13px] leading-5">
      {/* The label is never cut: a long amount shrinks beside it. */}
      <dt className="flex shrink-0 items-center gap-2 whitespace-nowrap text-muted-foreground">
        <span
          aria-hidden
          data-line-mark={line ?? undefined}
          className={cn("size-1.5 shrink-0 rounded-full", !line && "bg-muted-foreground/50")}
          style={line ? { background: COMBO_LINE_COLORS[line] } : undefined}
        />
        {label}
      </dt>
      <dd className="mb-0 min-w-0 text-right text-foreground">
        {/* These follow the chart's pointer, so they swap at once as the detail page's hero figure does; rolling digits
            scrambled mid-hover. */}
        {pending ? <Skeleton data-testid="portfolio2-summary-pending" className="h-3.5 w-16" /> : <FitFigure value={value} />}
      </dd>
    </div>
  )
}

/** The position under the balance, after Aave Pro's home: the chart's lines at today's figure, or at the hovered time. Amounts mask with the page's hidden amounts; the health factor is not an amount. */
function PortfolioHeroSummary({
  figures,
  hovered,
  hidden,
  pending = false,
}: {
  figures: PortfolioFigures
  hovered: SummaryFigures | null
  hidden: boolean
  pending?: boolean
}) {
  const { t } = useTranslation()
  const usd = (value: number) => (hidden ? "••••" : formatChartValue("usd", value))
  const rows = summaryRows(figures)
  return (
    <dl className="mb-0" data-testid="portfolio2-hero-summary">
      <div className="space-y-2 border-t border-border pt-4 md:mt-4">
        {rows.map((row) => {
          const value = hovered ? (hovered[row.id] ?? null) : row.value
          return (
            <SummaryRow
              key={row.id}
              line={SUMMARY_LINES[row.id]}
              label={t(row.label)}
              value={row.id === "healthFactor" ? formatHealthFactor(value) : usd(value ?? 0)}
              pending={pending}
            />
          )
        })}
      </div>
    </dl>
  )
}

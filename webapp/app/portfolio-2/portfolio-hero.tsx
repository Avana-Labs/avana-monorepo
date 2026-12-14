"use client"

import { useMemo, useState, type ReactNode } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { formatChartValue } from "@/app/components/charts/format"
import { ChartRangeSelector } from "@/app/components/charts/chart-range-selector"
import { formatChartPointLabel } from "@/app/components/charts/format"
import type { ChartRangeOption } from "@/app/components/charts/types"
import { cn } from "@/lib/utils"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { api } from "@/convex/_generated/api"
import { rangeLine, rangeStart, type ComboLineId, type ComboSeries } from "./chart/combo-chart-model"
import { COMBO_LINE_COLORS, PortfolioComboChart, type ComboHover } from "./chart/portfolio-combo-chart"
import { heroGreeting } from "./chart/hero-greeting"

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

/** Every detail hero's chart height (PoolHero, AssetHero, LendHero and Loop's MarketHero: `height={310}`). */
export const DETAIL_HERO_CHART_HEIGHT = 310

/** Where every detail hero draws its figure: over the chart's top-left corner, 2px up (PoolHero's balanceClassName). */
export const DETAIL_HERO_BALANCE_CLASS = "absolute left-0 top-0 z-10 -translate-y-0.5"

const ALL_LINES: readonly ComboLineId[] = ["netValue", "healthFactor", "supplied", "borrowed"]

/** The health factor's colour: red near liquidation, orange while thin, green when safe. */
export function healthTone(value: number): string {
  if (value < 1.5) return "text-red-500"
  if (value < 2) return "text-amber-500"
  return "text-emerald-500"
}

/**
 * The Portfolio header: greeting, total, its change over the range and the Net APY; one chart with every line; the
 * ranges; and the figure tiles. A tile shows only its own line; tapping it again shows them all.
 */
export function PortfolioHero({
  figures,
  history,
  historyPending = false,
}: {
  figures: PortfolioFigures
  history: ComboSeries
  /** The history is still loading; the chart waits for it rather than drawing a flat line. */
  historyPending?: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const hidden = !showDollarAmounts
  const guest = useTransactAccess() === "guest"
  const displayName = useDisplayName()
  const [greetingNow] = useState(() => new Date())
  const greeting = useMemo(() => heroGreeting(guest ? null : displayName, greetingNow, t), [displayName, greetingNow, guest, t])
  const [nowMs] = useState(() => Date.now())
  const [range, setRange] = useState<ChartRangeOption>("1M")
  const [picked, setPicked] = useState<ComboLineId | null>(null)
  const [hover, setHover] = useState<ComboHover>(null)

  const { series, domain } = useMemo(() => {
    const today: Record<ComboLineId, number | null> = {
      netValue: figures.netValueUsd,
      supplied: figures.suppliedUsd,
      borrowed: figures.borrowedUsd,
      healthFactor: figures.lowestHealthFactor,
    }
    const start = rangeStart(range, nowMs, ALL_LINES.map((id) => history[id]))
    const label = (time: number) => formatChartPointLabel(new Date(time).toISOString(), range)
    const lines = {} as ComboSeries
    for (const id of ALL_LINES) lines[id] = rangeLine(history[id], today[id], range, start, nowMs, label)
    return { series: lines, domain: { min: start, max: nowMs } }
  }, [figures, history, nowMs, range])

  const toggle = (id: ComboLineId) => setPicked((current) => (current === id ? null : id))
  const shown = picked ? [picked] : ALL_LINES
  const usd = (value: number) => formatChartValue("usd", value)

  const net = series.netValue
  const headline = hover ? (valueAtTime(net, hover.time) ?? figures.netValueUsd) : figures.netValueUsd
  const first = net[0]?.value ?? figures.netValueUsd
  const change = headline - first
  const changePct = first !== 0 ? (change / Math.abs(first)) * 100 : 0
  const [whole, cents] = usd(headline).split(".")

  return (
    <section data-testid="portfolio2-hero">
      <h1 className={`mb-1 truncate ${SECTION_TITLE_CLASS}`}>{greeting}</h1>
      <button
        type="button"
        onClick={() => toggle("netValue")}
        aria-pressed={picked === "netValue"}
        className="block text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
        data-testid="portfolio2-net-value"
      >
        <span className="text-[40px] font-normal leading-tight tracking-[-0.02em] text-foreground tabular-nums sm:text-[48px]">
          {hidden ? "••••••••" : whole}
          {!hidden && cents ? <span className="text-muted-foreground/70">.{cents}</span> : null}
        </span>
      </button>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
        {hidden ? (
          <span>••••</span>
        ) : (
          <span className={change >= 0 ? "text-emerald-500" : "text-red-500"}>
            {change >= 0 ? "▲" : "▼"} {usd(Math.abs(change))} ({Math.abs(changePct).toFixed(2)}%)
          </span>
        )}
        <span>{hover?.label || range}</span>
        {figures.netApyPct != null ? (
          <>
            <span aria-hidden="true">·</span>
            <span>
              {t("Net APY")} <span className="text-foreground">{figures.netApyPct.toFixed(2)}%</span>
            </span>
          </>
        ) : null}
      </div>

      <div className="mt-4" aria-busy={historyPending || undefined} data-testid="portfolio2-hero-chart">
        {historyPending ? (
          <div className="h-[240px] w-full animate-pulse rounded-xl bg-muted/40" data-testid="portfolio2-chart-loading" />
        ) : (
          <PortfolioComboChart series={series} shown={shown} domain={domain} hidden={hidden} formatUsd={usd} onHover={setHover} />
        )}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <ChartRangeSelector activeRange={range} onRangeChange={setRange} />
        <span className="hidden text-[12px] text-muted-foreground sm:block">{t("Tap a figure below to show or hide its line")}</span>
      </div>
      <p className="mt-2 text-[12px] text-muted-foreground sm:hidden">{t("Tap a figure below to show or hide its line")}</p>

      <div className="mt-4 grid grid-cols-2 border-y border-border md:grid-cols-4" data-testid="portfolio2-hero-tiles">
        <FigureTile
          id="supplied"
          picked={picked}
          onToggle={toggle}
          label={t("Supplied")}
          marker="dot"
          value={hidden ? "••••" : usd(figures.suppliedUsd)}
          caption={figures.suppliedApyPct != null ? `${figures.suppliedApyPct.toFixed(2)}% APY` : null}
        />
        <FigureTile
          id="borrowed"
          picked={picked}
          onToggle={toggle}
          label={t("Borrowed")}
          marker="dot"
          value={hidden ? "••••" : usd(figures.borrowedUsd)}
          caption={figures.borrowedCaption}
        />
        <FigureTile
          id="healthFactor"
          picked={picked}
          onToggle={toggle}
          label={t("Lowest health factor")}
          marker="dash"
          value={figures.lowestHealthFactor == null ? "∞" : figures.lowestHealthFactor.toFixed(2)}
          valueClassName={figures.lowestHealthFactor == null ? "text-emerald-500" : healthTone(figures.lowestHealthFactor)}
          caption={figures.lowestHealthWhere}
          extra={<HealthGauge value={figures.lowestHealthFactor} />}
        />
        <div className="border-border p-4 max-md:border-t md:border-l">
          <div className="text-[13px] text-muted-foreground">{t("Available to borrow")}</div>
          <div className="mt-1 text-[24px] leading-tight tabular-nums text-foreground">{hidden ? "••••" : usd(figures.availableToBorrowUsd)}</div>
          <div className="mt-1 text-[12px] text-muted-foreground">
            {figures.spokeCount} {figures.spokeCount === 1 ? t("Spoke") : t("Spokes")}
          </div>
        </div>
      </div>
    </section>
  )
}

function valueAtTime(points: readonly { time: number; value: number }[], time: number): number | null {
  let found: number | null = null
  for (const point of points) {
    if (point.time <= time) found = point.value
    else break
  }
  return found ?? points[0]?.value ?? null
}

function FigureTile({
  id,
  picked,
  onToggle,
  label,
  marker,
  value,
  valueClassName,
  caption,
  extra,
}: {
  id: ComboLineId
  picked: ComboLineId | null
  onToggle: (id: ComboLineId) => void
  label: string
  marker: "dot" | "dash"
  value: string
  valueClassName?: string
  caption: string | null
  extra?: ReactNode
}) {
  const color = COMBO_LINE_COLORS[id]
  const dimmed = picked != null && picked !== id
  return (
    <button
      type="button"
      onClick={() => onToggle(id)}
      aria-pressed={picked === id}
      data-testid={`portfolio2-tile-${id}`}
      className={cn(
        "border-border p-4 text-left transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400/70 [&:nth-child(2)]:border-l [&:nth-child(3)]:max-md:border-t md:[&:nth-child(3)]:border-l",
        picked === id && "bg-muted/40",
        dimmed && "opacity-50",
      )}
    >
      <div className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
        {marker === "dot" ? (
          <span className="size-2 rounded-full" style={{ background: color }} aria-hidden="true" />
        ) : (
          <span className="h-0.5 w-2.5 rounded-full" style={{ background: color }} aria-hidden="true" />
        )}
        <span className="truncate">{label}</span>
      </div>
      <div className={cn("mt-1 text-[24px] leading-tight tabular-nums text-foreground", valueClassName)}>{value}</div>
      {extra}
      {caption ? <div className="mt-1 truncate text-[12px] text-muted-foreground">{caption}</div> : null}
    </button>
  )
}

/** Liquidation at 1, safe from 3: a red-to-green bar with a marker at the lowest health factor. */
function HealthGauge({ value }: { value: number | null }) {
  const position = value == null ? 1 : Math.min(Math.max((value - 1) / 2, 0), 1)
  return (
    <div className="relative mt-2 h-1 w-full max-w-[150px] rounded-full bg-gradient-to-r from-red-500 via-amber-400 to-emerald-500" aria-hidden="true">
      <span
        className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-foreground bg-background"
        style={{ left: `${position * 100}%` }}
      />
    </div>
  )
}

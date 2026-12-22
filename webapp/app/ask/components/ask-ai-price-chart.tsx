"use client"

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react"
import { cn } from "@/lib/utils"
import { fixedDigits, formatDate } from "@/app/lib/format"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatChartAxis, formatChartValue } from "@/app/components/charts/format"
import { HERO_CHART_FILL_OPACITY, HERO_CHART_TONES } from "@/app/components/charts/hero-chart-style"
import { TokenIcon } from "@/app/components/token-icon"
import { SectionCard } from "@/app/borrow/_detail/ui"
import { linePath, scaleX, scaleY, valueOnLine, type PlotBox } from "@/app/portfolio-2/chart/combo-chart-model"
import type { ChartPoint } from "@/app/components/charts/types"

/**
 * Ask AI's price chart (the backend's `price_chart` widget, CoinGecko prices): the detail pages' chart look (dotted
 * field, dashed grid, axis labels at 12px, a dashed crosshair with a dot on each line and the readout in the header),
 * one line per asset in its own colour. One asset reads in dollars; two or three are compared by their % change over
 * the range, as their prices sit far apart. Under it: the TradingView link and the data source.
 */

export type AskAIPriceChartRange = "1D" | "7D" | "30D" | "90D" | "1Y"

export type AskAIPriceChartSeries = {
  symbol: string
  name: string
  coingeckoId: string
  tradingViewSymbol: string | null
  points: { t: number; v: number }[]
  /** Who served the points; charts saved before 22 Dec 2026 carry none (CoinGecko). */
  source?: string
}

export type AskAIPriceChartData = {
  type: "price_chart"
  range: AskAIPriceChartRange
  currency: "usd"
  series: AskAIPriceChartSeries[]
  asOf: number
}

const MAX_SERIES = 3
const MAX_POINTS = 1_000
const HEIGHT = 220
/** Right gutter for the value labels, bottom for the dates. */
const GUTTER = { right: 64, bottom: 26, top: 14 }

/** Brand colours of the assets Ask AI charts most; any other takes the next free colour of the app's chart lines. */
const ASSET_COLORS: Record<string, string> = {
  ETH: "#627EEA",
  WETH: "#627EEA",
  BTC: "#F7931A",
  WBTC: "#F7931A",
  CBBTC: "#0052FF",
  USDC: "#2775CA",
  USDT: "#26A17B",
  DAI: "#F5AC37",
  GHO: "#8B5CF6",
  AAVE: "#B6509E",
  SOL: "#9945FF",
  LINK: "#2A5ADA",
  UNI: "#FF007A",
  ARB: "#28A0F0",
  OP: "#FF0420",
  WSTETH: "#00A3FF",
  STETH: "#00A3FF",
  CBETH: "#1652F0",
}
const FALLBACK_COLORS = [HERO_CHART_TONES.positive.stroke, "#8B5CF6", "#E8870E"]

/** A colour per series: the asset's own, unless an earlier series already drew in it. */
export function seriesColors(symbols: readonly string[]): string[] {
  const used = new Set<string>()
  return symbols.map((symbol) => {
    const own = ASSET_COLORS[symbol.toUpperCase()]
    const color = own && !used.has(own) ? own : (FALLBACK_COLORS.find((candidate) => !used.has(candidate)) ?? "#888888")
    used.add(color)
    return color
  })
}

/** TradingView's chart for a symbol ("BINANCE:ETHUSDT"); null for anything that is not a plain exchange symbol. */
export function tradingViewHref(symbol: string | null | undefined): string | null {
  if (!symbol || !/^[A-Za-z0-9_.!:-]{1,40}$/.test(symbol)) return null
  return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}`
}

/** The series worth drawing: two or more finite points each, in time order, at most three series. */
export function cleanPriceSeries(series: readonly AskAIPriceChartSeries[] | undefined): AskAIPriceChartSeries[] {
  return (series ?? [])
    .map((entry) => ({
      ...entry,
      points: (entry.points ?? [])
        .filter((point) => Number.isFinite(point?.t) && Number.isFinite(point?.v) && point.v > 0)
        .sort((a, b) => a.t - b.t)
        .slice(-MAX_POINTS),
    }))
    .filter((entry) => typeof entry.symbol === "string" && entry.points.length >= 2)
    .slice(0, MAX_SERIES)
}

/** The footer's source names, once each: CoinGecko, DefiLlama, or Avana's own daily closes. */
export function chartSources(series: readonly AskAIPriceChartSeries[]): string {
  return [...new Set(series.map((entry) => entry.source || "CoinGecko"))].join(", ")
}

/** The change over the range, in %, first point to last. */
export function rangeChangePct(points: readonly { v: number }[]): number | null {
  const first = points[0]?.v
  const last = points.at(-1)?.v
  return first && last != null ? ((last - first) / first) * 100 : null
}

const DATE_FORMAT: Record<AskAIPriceChartRange, Intl.DateTimeFormatOptions> = {
  "1D": { hour: "numeric", minute: "2-digit" },
  "7D": { month: "short", day: "numeric" },
  "30D": { month: "short", day: "numeric" },
  "90D": { month: "short", day: "numeric" },
  "1Y": { month: "short", year: "2-digit" },
}
const HOVER_FORMAT: Record<AskAIPriceChartRange, Intl.DateTimeFormatOptions> = {
  "1D": { hour: "numeric", minute: "2-digit" },
  "7D": { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
  "30D": { month: "short", day: "numeric", year: "numeric" },
  "90D": { month: "short", day: "numeric", year: "numeric" },
  "1Y": { month: "short", day: "numeric", year: "numeric" },
}

function signedPct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—"
  return `${value >= 0 ? "+" : "−"}${fixedDigits(Math.abs(value), 2)}%`
}

function axisPct(value: number): string {
  const abs = Math.abs(value)
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${fixedDigits(abs, abs >= 10 ? 0 : 1)}%`
}

export function AskAIPriceChart({ widget }: { widget: AskAIPriceChartData }) {
  const { t } = useTranslation()
  // Re-render the dollar figures when the viewer's currency changes.
  useCurrency()
  const gradientId = useId().replace(/:/g, "")
  const series = useMemo(() => cleanPriceSeries(widget.series), [widget.series])
  const colors = useMemo(() => seriesColors(series.map((entry) => entry.symbol)), [series])
  const compare = series.length > 1
  // Each line as the plot draws it: the price for one asset, the % change since the range's start for several.
  const lines = useMemo<ChartPoint[][]>(
    () =>
      series.map((entry) => {
        const base = entry.points[0]!.v
        return entry.points.map((point) => ({
          time: point.t,
          value: compare ? ((point.v - base) / base) * 100 : point.v,
          label: "",
        }))
      }),
    [compare, series],
  )

  const shellRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  useEffect(() => {
    const shell = shellRef.current
    if (!shell || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(240, Math.round(entry.contentRect.width)))
    })
    observer.observe(shell)
    return () => observer.disconnect()
  }, [])
  const [hoverTime, setHoverTime] = useState<number | null>(null)

  const all = lines.flat()
  const time = { min: Math.min(...all.map((p) => p.time)), max: Math.max(...all.map((p) => p.time)) }
  const rawMin = Math.min(...all.map((p) => p.value))
  const rawMax = Math.max(...all.map((p) => p.value))
  const pad = (rawMax - rawMin) * 0.1 || Math.abs(rawMax) * 0.02 || 1
  const yDomain = { min: rawMin - pad, max: rawMax + pad }
  const box: PlotBox = { left: 0, top: GUTTER.top, width: Math.max(1, width - GUTTER.right), height: HEIGHT - GUTTER.top - GUTTER.bottom }
  const yTicks = Array.from({ length: 4 }, (_, i) => yDomain.max - ((yDomain.max - yDomain.min) * (i + 0.5)) / 4)
  const xTickCount = width < 480 ? 3 : 5
  const xTicks = Array.from({ length: xTickCount }, (_, i) => time.min + ((time.max - time.min) * i) / (xTickCount - 1))
  // Whole dollars on the axis, except for assets under $10, which keep their cents.
  const formatY = (value: number) => (compare ? axisPct(value) : rawMax < 10 ? formatChartValue("price", value) : formatChartAxis("usd", value))

  if (series.length === 0) return null

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * width
    const ratio = Math.min(1, Math.max(0, x / box.width))
    setHoverTime(time.min + ratio * (time.max - time.min))
  }
  const cursorX = hoverTime == null ? null : scaleX(hoverTime, time, box)
  const at = (index: number) => {
    const entry = series[index]!
    const points = entry.points.map((p) => ({ time: p.t, value: p.v, label: "" }))
    const price = hoverTime == null ? entry.points.at(-1)!.v : (valueOnLine(points, hoverTime) ?? entry.points.at(-1)!.v)
    const first = entry.points[0]!.v
    return { price, changePct: ((price - first) / first) * 100 }
  }
  const title =
    series.length === 1
      ? t("{symbol} price").replace("{symbol}", series[0]!.symbol)
      : series.map((entry) => entry.symbol).join(" · ")
  const links = series.flatMap((entry) => {
    const href = tradingViewHref(entry.tradingViewSymbol)
    return href ? [{ symbol: entry.symbol, href }] : []
  })
  const readoutTime = hoverTime == null ? null : formatDate(new Date(hoverTime), HOVER_FORMAT[widget.range] ?? DATE_FORMAT["30D"])

  return (
    <SectionCard
      title={title}
      bodyClassName="p-4 sm:p-5"
      rightSlot={
        <span className="rounded-full border border-border px-2 py-0.5 text-[12px] font-medium tabular-nums text-muted-foreground">
          {widget.range}
        </span>
      }
    >
      <div data-testid="ask-ai-price-chart" data-range={widget.range} className="flex flex-col gap-3">
        {/* The readout: each asset's price and change, at the hovered time while the pointer is on the chart. */}
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          {series.map((entry, index) => {
            const { price, changePct } = at(index)
            return (
              <div key={entry.coingeckoId || entry.symbol} className="flex min-w-0 items-center gap-2" data-testid="ask-ai-price-legend">
                {compare ? <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[index] }} /> : null}
                <TokenIcon symbol={entry.symbol} size={compare ? "xs" : "sm"} />
                <div className="min-w-0">
                  {compare ? <div className="text-[12px] leading-4 text-muted-foreground">{entry.symbol}</div> : null}
                  <div className="flex items-baseline gap-2">
                    <span dir="ltr" className={cn("font-data tabular-nums text-foreground", compare ? "text-[15px]" : "text-[22px] leading-7")}>
                      {formatChartValue("price", price)}
                    </span>
                    <span
                      dir="ltr"
                      className={cn("text-[13px] tabular-nums", changePct >= 0 ? "text-success" : "text-destructive")}
                      data-testid="ask-ai-price-change"
                    >
                      {signedPct(changePct)}
                    </span>
                  </div>
                </div>
              </div>
            )
          })}
          <span className="ml-auto text-[12px] leading-4 text-muted-foreground tabular-nums">{readoutTime ?? ""}</span>
        </div>
        {/* Time runs left to right in every language: in Arabic the axis labels' "end" would otherwise flip off the edge. */}
        <div
          ref={shellRef}
          dir="ltr"
          className="relative touch-pan-y select-none before:pointer-events-none before:absolute before:inset-0 before:bg-[radial-gradient(circle_at_1px_1px,rgba(0,0,0,0.12)_1px,transparent_0)] before:[background-size:18px_18px] before:[mask-image:radial-gradient(ellipse_at_center,black_58%,transparent_100%)] before:content-[''] dark:before:bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.12)_1px,transparent_0)]"
          style={{ height: HEIGHT }}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHoverTime(null)}
        >
          <svg
            role="img"
            aria-label={
              compare
                ? t("Price change of {symbols} over {range}").replace("{symbols}", series.map((s) => s.symbol).join(", ")).replace("{range}", widget.range)
                : t("{symbol} price over {range}").replace("{symbol}", series[0]!.symbol).replace("{range}", widget.range)
            }
            className="size-full overflow-visible"
            viewBox={`0 0 ${width} ${HEIGHT}`}
          >
            {!compare ? (
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={colors[0]} stopOpacity={HERO_CHART_FILL_OPACITY.top} />
                  <stop offset="100%" stopColor={colors[0]} stopOpacity={HERO_CHART_FILL_OPACITY.bottom} />
                </linearGradient>
              </defs>
            ) : null}
            <g aria-hidden>
              {yTicks.map((value) => (
                <line
                  key={`grid-${value}`}
                  x1={0}
                  x2={width}
                  y1={scaleY(value, yDomain.min, yDomain.max, box)}
                  y2={scaleY(value, yDomain.min, yDomain.max, box)}
                  stroke="hsl(var(--border))"
                  strokeOpacity="0.45"
                  strokeDasharray="2 6"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {compare ? (
                <line
                  x1={0}
                  x2={box.width}
                  y1={scaleY(0, yDomain.min, yDomain.max, box)}
                  y2={scaleY(0, yDomain.min, yDomain.max, box)}
                  stroke="hsl(var(--muted-foreground))"
                  strokeOpacity="0.35"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
            </g>
            {lines.map((points, index) => {
              const d = linePath(points, time, yDomain, box)
              const last = points.at(-1)!
              return (
                <g key={series[index]!.coingeckoId || series[index]!.symbol}>
                  {!compare ? (
                    <path
                      d={`${d} L ${scaleX(last.time, time, box)} ${box.top + box.height} L ${scaleX(points[0]!.time, time, box)} ${box.top + box.height} Z`}
                      fill={`url(#${gradientId})`}
                    />
                  ) : null}
                  <path d={d} fill="none" stroke={colors[index]} strokeWidth="2.25" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                  {hoverTime == null ? (
                    <circle
                      cx={scaleX(last.time, time, box)}
                      cy={scaleY(last.value, yDomain.min, yDomain.max, box)}
                      r="4.5"
                      fill={colors[index]}
                      stroke="hsl(var(--background))"
                      strokeWidth="2"
                    />
                  ) : null}
                </g>
              )
            })}
            {cursorX != null ? (
              <g aria-hidden>
                <line
                  x1={cursorX}
                  x2={cursorX}
                  y1={4}
                  y2={HEIGHT - GUTTER.bottom}
                  stroke={HERO_CHART_TONES.neutral.cursor}
                  strokeWidth="1.25"
                  strokeDasharray="3.5 4"
                  vectorEffect="non-scaling-stroke"
                />
                {lines.map((points, index) => {
                  const value = valueOnLine(points, hoverTime!)
                  return value == null ? null : (
                    <circle
                      key={`dot-${index}`}
                      cx={cursorX}
                      cy={scaleY(value, yDomain.min, yDomain.max, box)}
                      r="5"
                      fill={colors[index]}
                      stroke="hsl(var(--background))"
                      strokeWidth="2.5"
                    />
                  )
                })}
              </g>
            ) : null}
            <g aria-hidden data-testid="ask-ai-price-axis">
              {yTicks.map((value) => (
                <text
                  key={`y-${value}`}
                  x={width - 2}
                  y={scaleY(value, yDomain.min, yDomain.max, box)}
                  dominantBaseline="middle"
                  textAnchor="end"
                  className="fill-muted-foreground font-data text-[12px] font-normal"
                >
                  {formatY(value)}
                </text>
              ))}
              {xTicks.map((tick, index) => (
                <text
                  key={`x-${tick}`}
                  x={scaleX(tick, time, box)}
                  y={HEIGHT - 8}
                  textAnchor={index === 0 ? "start" : index === xTicks.length - 1 ? "end" : "middle"}
                  className="fill-muted-foreground font-data text-[12px] font-normal"
                >
                  {formatDate(new Date(tick), DATE_FORMAT[widget.range] ?? DATE_FORMAT["30D"])}
                </text>
              ))}
            </g>
          </svg>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[12px] leading-4 text-muted-foreground">
          {links.length ? (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {/* A comparison names the asset each link opens. */}
              {links.length === 1 && !compare ? (
                <a href={links[0]!.href} target="_blank" rel="noopener noreferrer" className="text-foreground underline-offset-2 hover:underline">
                  {t("Open in TradingView")} ↗
                </a>
              ) : (
                <>
                  <span>{t("Open in TradingView")}:</span>
                  {links.map((link) => (
                    <a key={link.symbol} href={link.href} target="_blank" rel="noopener noreferrer" className="text-foreground underline-offset-2 hover:underline">
                      {link.symbol} ↗
                    </a>
                  ))}
                </>
              )}
            </span>
          ) : (
            <span />
          )}
          <span>{t("Data: CoinGecko").replace("CoinGecko", chartSources(series))}</span>
        </div>
      </div>
    </SectionCard>
  )
}

"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type { IChartApi, ISeriesApi, MouseEventParams, SeriesType, Time, UTCTimestamp } from "lightweight-charts"
import type { ChartPoint, ChartRangeOption } from "@/app/components/charts/types"
import { compactUnit } from "@/app/lib/compact-unit"
import { getActiveCurrency, toActive } from "@/app/lib/currency/active-rate"
import { fixedDigits, formatDate } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

const HIDDEN = "••"
const SHORT_TIME = { hour: "numeric", minute: "2-digit" } as const
const SHORT_DAY = { month: "short", day: "numeric" } as const
const SHORT_MONTH = { month: "short", year: "2-digit" } as const
const POINT_TIME = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const

/** A health factor above this draws at it, so one safe position does not flatten the rest of its line. */
export const HEALTH_FACTOR_CHART_CAP = 5

export type TradingLine = {
  id: string
  label: string
  color: string
  points: readonly ChartPoint[]
  /** Dollars share the value scale on the right; the health factor has its own scale on the left. */
  scale: "usd" | "ratio"
  /** The balance is the area; the others are lines over it. */
  area?: boolean
  /** How the tooltip writes this line's value. */
  format: (value: number) => string
}

/** A theme colour as the canvas reads it: the CSS variable resolved by the page, so light and dark both follow it. */
function themeColor(probe: HTMLElement, css: string): string {
  probe.style.color = css
  return getComputedStyle(probe).color
}

/** One point per second, oldest first: the chart refuses a repeated or backward time. */
function seriesOf(points: readonly ChartPoint[], cap?: number): { time: UTCTimestamp; value: number }[] {
  const out: { time: UTCTimestamp; value: number }[] = []
  for (const point of [...points].sort((a, b) => a.time - b.time)) {
    const time = Math.floor(point.time / 1000) as UTCTimestamp
    const value = cap === undefined ? point.value : Math.min(point.value, cap)
    if (out.length && out[out.length - 1]!.time >= time) out[out.length - 1] = { time: out[out.length - 1]!.time, value }
    else out.push({ time, value })
  }
  return out
}

/**
 * The value scale's label, short ("$1.062M"), with the decimals the lines' own span needs: a balance moving a few
 * thousand around a million reads three, so no two lines of the scale read the same.
 */
export function shortAxisLabel(value: number, span: number): string {
  const { symbol } = getActiveCurrency()
  const active = toActive(value)
  const unit = compactUnit(Math.abs(active), 1)
  const divisor = unit?.divisor ?? 1
  const step = toActive(span) / 5 / divisor
  const dp = step > 0 ? Math.min(3, Math.max(0, Math.ceil(-Math.log10(step)))) : 0
  const body = `${fixedDigits(Math.abs(active) / divisor, unit ? Math.max(1, dp) : 0)}${unit?.suffix ?? ""}`
  return `${active < 0 ? "-" : ""}${symbol}${body}`
}

function usdSpan(lines: readonly TradingLine[], shown: ReadonlySet<string>): number {
  const values = lines.filter((line) => line.scale === "usd" && shown.has(line.id)).flatMap((line) => line.points.map((p) => p.value))
  return values.length ? Math.max(...values) - Math.min(...values) : 0
}

/** The health factor's scale shows only while its line is drawn and shown. */
const ratioShown = (lines: readonly TradingLine[], shown: ReadonlySet<string>) =>
  lines.some((line) => line.scale === "ratio" && shown.has(line.id))

function tickLabel(seconds: number, range: ChartRangeOption): string {
  const ms = seconds * 1000
  if (range === "1D") return formatDate(ms, SHORT_TIME)
  if (range === "1Y" || range === "All") return formatDate(ms, SHORT_MONTH)
  return formatDate(ms, SHORT_DAY)
}

type Tip = { left: number; time: string; rows: { id: string; label: string; color: string; value: string }[] }

/**
 * The Portfolio's chart, drawn by TradingView's Lightweight Charts: the balance as an area and Deposited, Borrowed and
 * the health factor as lines on one time scale, a legend under it that shows or hides each, and one tooltip with every
 * shown line's value at the crosshair. The balance's value feeds the figure beside the chart.
 */
export function PortfolioTradingChart({
  lines,
  range,
  height,
  hideValue = false,
  onScrub,
}: {
  lines: readonly TradingLine[]
  range: ChartRangeOption
  height: number
  hideValue?: boolean
  onScrub: (sample: { value: number; label: string } | null) => void
}) {
  const { t } = useTranslation()
  const hostRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<{ chart: IChartApi; series: Map<string, ISeriesApi<SeriesType>> } | null>(null)
  const drawn = useMemo(() => lines.filter((line) => line.points.length > 0), [lines])
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const shown = useMemo(() => new Set(drawn.map((line) => line.id).filter((id) => !hidden.has(id))), [drawn, hidden])
  const [tip, setTip] = useState<Tip | null>(null)
  const latest = useRef({ lines: drawn, shown, range, hideValue, onScrub })
  latest.current = { lines: drawn, shown, range, hideValue, onScrub }
  const lineKey = drawn.map((line) => line.id).join(",")

  // The library loads with the chart, never with the page; the series are made once per set of lines.
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let cleanup = () => {}
    void import("lightweight-charts").then((lwc) => {
      if (disposed) return
      const probe = document.createElement("span")
      probe.style.display = "none"
      host.appendChild(probe)
      const themed = () => {
        const text = themeColor(probe, "hsl(var(--muted-foreground))")
        const grid = themeColor(probe, "hsl(var(--border))")
        const label = themeColor(probe, "hsl(var(--foreground))")
        return {
          layout: { textColor: text },
          grid: { horzLines: { color: grid } },
          crosshair: {
            vertLine: { color: grid, labelBackgroundColor: label },
            horzLine: { color: grid, labelBackgroundColor: label },
          },
        }
      }
      const theme = themed()
      const chart = lwc.createChart(host, {
        autoSize: true,
        layout: {
          background: { type: lwc.ColorType.Solid, color: "transparent" },
          fontFamily: getComputedStyle(host).fontFamily,
          fontSize: 11,
          attributionLogo: true,
          ...theme.layout,
        },
        grid: { vertLines: { visible: false }, horzLines: theme.grid.horzLines },
        rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.08 } },
        // The health factor's own scale ("1.79"), never read against the dollars on the right.
        leftPriceScale: {
          visible: ratioShown(latest.current.lines, latest.current.shown),
          borderVisible: false,
          scaleMargins: { top: 0.1, bottom: 0.08 },
        },
        timeScale: {
          borderVisible: false,
          fixLeftEdge: true,
          fixRightEdge: true,
          lockVisibleTimeRangeOnResize: true,
          allowBoldLabels: false,
          tickMarkFormatter: (time: Time) => tickLabel(Number(time), latest.current.range),
        },
        localization: {
          timeFormatter: (time: Time) => formatDate(Number(time) * 1000, POINT_TIME),
        },
        crosshair: { mode: lwc.CrosshairMode.Magnet, ...theme.crosshair },
        handleScroll: false,
        handleScale: false,
      })
      const series = new Map<string, ISeriesApi<SeriesType>>()
      // Each scale writes its own unit: dollars on the right, the health factor's plain figure on the left.
      const usdFormat = {
        type: "custom" as const,
        minMove: 0.01,
        formatter: (value: number) =>
          latest.current.hideValue ? HIDDEN : shortAxisLabel(value, usdSpan(latest.current.lines, latest.current.shown)),
      }
      const ratioFormat = { type: "custom" as const, minMove: 0.01, formatter: (value: number) => fixedDigits(value, 2) }
      for (const line of latest.current.lines) {
        const common = {
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerRadius: 3.5,
          crosshairMarkerBackgroundColor: line.color,
          ...(line.scale === "ratio" ? { priceScaleId: "left", priceFormat: ratioFormat } : { priceFormat: usdFormat }),
        }
        const made = line.area
          ? chart.addSeries(lwc.AreaSeries, {
              ...common,
              lineColor: line.color,
              lineWidth: 2,
              lineType: lwc.LineType.Curved,
              topColor: `${line.color}38`,
              bottomColor: `${line.color}00`,
            })
          : chart.addSeries(lwc.LineSeries, {
              ...common,
              color: line.color,
              lineWidth: 2,
              lineType: lwc.LineType.Curved,
              ...(line.scale === "ratio" ? { lineStyle: lwc.LineStyle.Dashed } : {}),
            })
        made.setData(seriesOf(line.points, line.scale === "ratio" ? HEALTH_FACTOR_CHART_CAP : undefined))
        series.set(line.id, made)
      }
      chartRef.current = { chart, series }
      chart.timeScale().fitContent()

      const onMove = (param: MouseEventParams<Time>) => {
        const { lines: now, shown: on } = latest.current
        if (param.time === undefined || !param.point) {
          setTip(null)
          latest.current.onScrub(null)
          return
        }
        const at = Number(param.time) * 1000
        const rows = now
          .filter((line) => on.has(line.id))
          .flatMap((line) => {
            const datum = param.seriesData.get(series.get(line.id)!)
            if (!datum || !("value" in datum)) return []
            // The tooltip reads the true value, never the capped one the line draws.
            const exact = line.points.find((p) => Math.floor(p.time / 1000) === Number(param.time))?.value ?? datum.value
            return [{ id: line.id, label: line.label, color: line.color, value: latest.current.hideValue && line.scale === "usd" ? "••••" : line.format(exact) }]
          })
        const balance = param.seriesData.get(series.get(now[0]?.id ?? "")!)
        latest.current.onScrub(balance && "value" in balance ? { value: balance.value, label: formatDate(at, POINT_TIME) } : null)
        setTip(rows.length ? { left: param.point.x, time: formatDate(at, POINT_TIME), rows } : null)
      }
      chart.subscribeCrosshairMove(onMove)
      // Light and dark switch on the page's class: the canvas takes the new colours at once.
      const observer = new MutationObserver(() => chart.applyOptions(themed()))
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
      cleanup = () => {
        observer.disconnect()
        chart.unsubscribeCrosshairMove(onMove)
        chart.remove()
        probe.remove()
        chartRef.current = null
      }
    })
    return () => {
      disposed = true
      cleanup()
    }
  }, [lineKey])

  useEffect(() => {
    const current = chartRef.current
    if (!current) return
    for (const line of drawn) {
      current.series.get(line.id)?.setData(seriesOf(line.points, line.scale === "ratio" ? HEALTH_FACTOR_CHART_CAP : undefined))
    }
    current.chart.timeScale().fitContent()
  }, [drawn, range])

  useEffect(() => {
    const current = chartRef.current
    if (!current) return
    for (const [id, series] of current.series) series.applyOptions({ visible: shown.has(id) })
    current.chart.applyOptions({ leftPriceScale: { visible: ratioShown(drawn, shown) } })
  }, [drawn, shown])

  useEffect(() => {
    // The scale re-reads its formatter when it redraws.
    chartRef.current?.chart.applyOptions({ rightPriceScale: { visible: true } })
  }, [hideValue])

  const toggle = (id: string) =>
    setHidden((was) => {
      const next = new Set(was)
      if (next.has(id)) next.delete(id)
      // One line always stays: hiding the last would leave an empty card.
      else if (shown.size > 1) next.add(id)
      return next
    })

  return (
    <div>
      <div className="relative">
        <div ref={hostRef} data-testid="portfolio2-trading-chart" className="w-full" style={{ height }} />
        {tip ? (
          <div
            className="pointer-events-none absolute top-1 z-30 w-[188px] -translate-x-1/2 rounded-radius-sm border border-border bg-card/95 px-2.5 py-2 text-foreground shadow-md backdrop-blur-sm dark:border-white/15 dark:bg-[#1b1b1c]/95"
            style={{ left: Math.max(94, Math.min((hostRef.current?.clientWidth ?? 0) - 160, tip.left)) }}
            data-testid="portfolio2-chart-tip"
          >
            <div className="mb-2 border-b border-border pb-2 text-[10px] font-medium text-muted-foreground dark:border-white/10">
              {tip.time}
            </div>
            <div className="space-y-1">
              {tip.rows.map((row) => (
                <div key={row.id} className="flex items-center justify-between gap-3 text-[11px]">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="size-2 rounded-full" style={{ backgroundColor: row.color }} />
                    {row.label}
                  </span>
                  <span className="font-medium">{row.value}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      <ul className="mb-0 mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5" aria-label={t("Chart lines")}>
        {drawn.map((line) => {
          const on = shown.has(line.id)
          return (
            <li key={line.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => toggle(line.id)}
                className={cn(
                  "flex items-center gap-1.5 text-[12px] leading-4 transition-opacity",
                  on ? "opacity-100" : "opacity-40",
                )}
                style={{ color: line.color }}
              >
                <span className="size-2 rounded-full" style={{ backgroundColor: line.color }} />
                {line.label}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

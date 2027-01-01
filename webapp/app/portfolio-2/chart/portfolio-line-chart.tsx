"use client"

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent, type ReactNode } from "react"
import { CHART_DOT_GRID_CLASS } from "@/app/components/charts/dot-grid"
import { HERO_CHART_FILL_OPACITY } from "@/app/components/charts/hero-chart-style"
import type { ChartPoint } from "@/app/components/charts/types"
import { formatDate } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

const POINT_TIME = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const

/** A health factor above this draws at it, so one safe position does not flatten the rest of its line. */
export const HEALTH_FACTOR_CHART_CAP = 5

/** No date row: only a little room under the plot, and over it for the last point's dot. */
const BOTTOM = 4
/** The lines start a little under the card's top, so the chart sits low, near its legend. */
const TOP = 28
/** Stacked under the balance (phone and tablet), only the last point's pulse needs room over the lines. */
const STACKED_TOP = 16
/** The plot's least height on a phone or tablet, where it sits between the balance and the Overview. */
const STACKED_HEIGHT = 160
const STACKED_QUERY = "(max-width: 1023.98px)"

function subscribeStacked(listener: () => void) {
  if (typeof window.matchMedia !== "function") return () => {}
  const query = window.matchMedia(STACKED_QUERY)
  query.addEventListener("change", listener)
  return () => query.removeEventListener("change", listener)
}

function useStackedLayout(): boolean {
  return useSyncExternalStore(
    subscribeStacked,
    () => typeof window.matchMedia === "function" && window.matchMedia(STACKED_QUERY).matches,
    () => false,
  )
}
/** Room right of the last point, for its dot and its pulse. */
const RIGHT = 18

export type PortfolioChartLine = {
  id: string
  label: string
  color: string
  points: readonly ChartPoint[]
  /** Dollars, or the health factor's plain figure: only the tooltip writes them, never an axis. */
  scale: "usd" | "ratio"
  /** The balance is the area; the others are lines over it. */
  area?: boolean
  /** How the tooltip writes this line's value. */
  format: (value: number) => string
}

type Plotted = { line: PortfolioChartLine; points: { time: number; value: number; x: number; y: number }[]; path: string }

/** The nearest point to a time, by binary search on points sorted oldest first. */
function nearest<T extends { time: number }>(points: readonly T[], time: number): T | undefined {
  if (points.length === 0) return undefined
  let low = 0
  let high = points.length - 1
  while (high - low > 1) {
    const mid = (low + high) >> 1
    if (points[mid]!.time < time) low = mid
    else high = mid
  }
  return Math.abs(points[low]!.time - time) <= Math.abs(points[high]!.time - time) ? points[low] : points[high]
}

/** Each line on its own height, the balance, Borrowed and the health factor, so each one's moves show. */
const heightGroup = (line: PortfolioChartLine) => (line.area ? "balance" : line.scale)

/**
 * The least change that fills a line's height: 2% of a dollar line's value, half a point of health factor. A smaller
 * move, like a day's interest on a loan, stays a small move instead of a climb across the card.
 */
const leastSpan = (group: string, low: number, high: number) => (group === "ratio" ? 0.5 : Math.abs((low + high) / 2) * 0.02)

/** Straight from point to point, as the value moved: a curve would overshoot each step into a bump that never happened. */
function straightPath(points: readonly { x: number; y: number }[]): string {
  return points.map((point, index) => `${index ? "L" : "M"} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ")
}

/** Every line laid out in the plot's box. With no value axis, the tooltip gives every value. */
export function plotPortfolioLines(lines: readonly PortfolioChartLine[], width: number, height: number, top = TOP) {
  const sorted = lines.map((line) => ({
    line,
    points: [...line.points]
      .sort((a, b) => a.time - b.time)
      .map((point) => ({ time: point.time, value: line.scale === "ratio" ? Math.min(point.value, HEALTH_FACTOR_CHART_CAP) : point.value })),
  }))
  const times = sorted.flatMap(({ points }) => points.map((point) => point.time))
  const minTime = times.length ? Math.min(...times) : 0
  const span = Math.max(1, (times.length ? Math.max(...times) : 0) - minTime)
  const plotHeight = Math.max(1, height - top - BOTTOM)
  const plotWidth = Math.max(1, width - RIGHT)
  const domains = new Map<string, { min: number; max: number }>()
  for (const group of new Set(sorted.map(({ line }) => heightGroup(line)))) {
    const values = sorted.filter(({ line }) => heightGroup(line) === group).flatMap(({ points }) => points.map((point) => point.value))
    if (!values.length) continue
    let low = Math.min(...values)
    let high = Math.max(...values)
    const least = leastSpan(group, low, high)
    if (high - low < least) {
      const middle = (low + high) / 2
      low = middle - least / 2
      high = middle + least / 2
    }
    // Each line fills its own height, so a day's moves show; a flat line sits in the middle, and Borrowed keeps more
    // air, off the card's edge.
    const pad = high > low ? (high - low) * (group === "usd" ? 0.3 : 0.1) : Math.max(1, Math.abs(high) * 0.5)
    domains.set(group, { min: low - pad, max: high + pad })
  }
  const plotted: Plotted[] = sorted.map(({ line, points }) => {
    const { min, max } = domains.get(heightGroup(line))!
    const xy = points.map((point) => ({
      ...point,
      x: ((point.time - minTime) / span) * plotWidth,
      y: top + ((max - point.value) / (max - min)) * plotHeight,
    }))
    return { line, points: xy, path: straightPath(xy) }
  })
  return { plotted, minTime, span, plotTop: top, plotBottom: top + plotHeight }
}

type Tip = { x: number; time: string; rows: { id: string; label: string; color: string; value: string; y: number }[] }

/**
 * The Portfolio's chart, drawn in the page like the market pages' charts: the balance as an area and Borrowed and the
 * health factor as thin lines, over the same dot grid, with no dates and no value axis (the tooltip gives the time). A legend
 * under it shows or hides each line, beside the ranges; one tooltip gives every shown line's value at the pointer, and
 * the balance's value feeds the figure beside the chart.
 */
export function PortfolioLineChart({
  lines,
  height,
  hideValue = false,
  controls,
  onScrub,
}: {
  lines: readonly PortfolioChartLine[]
  height: number
  hideValue?: boolean
  /** The ranges, on the legend's row. */
  controls?: ReactNode
  onScrub: (sample: { value: number; label: string } | null) => void
}) {
  const { t } = useTranslation()
  const shellRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 800, height })
  const { width } = size
  const drawn = useMemo(() => lines.filter((line) => line.points.length > 0), [lines])
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const shown = useMemo(() => drawn.filter((line) => !hidden.has(line.id)), [drawn, hidden])
  const [tip, setTip] = useState<Tip | null>(null)

  useEffect(() => {
    const shell = shellRef.current
    if (!shell || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      // Not drawn (its tab is behind another): the chart keeps its size, as a 1x1 drawing would stretch when shown again.
      if (entry.contentRect.width === 0 && entry.contentRect.height === 0) return
      const next = { width: Math.max(1, Math.round(entry.contentRect.width)), height: Math.max(1, Math.round(entry.contentRect.height)) }
      setSize((was) => (was.width === next.width && was.height === next.height ? was : next))
    })
    observer.observe(shell)
    return () => observer.disconnect()
  }, [])

  // From lg the plot is `height` tall; stacked, it is as tall as its shorter box.
  const stacked = useStackedLayout()
  const plotHeight = stacked ? size.height : height
  const top = stacked ? STACKED_TOP : TOP
  const { plotted, minTime, span, plotTop, plotBottom } = useMemo(
    () => plotPortfolioLines(shown, width, plotHeight, top),
    [shown, width, plotHeight, top],
  )
  const balance = drawn[0]
  // A new range or line set drops the pointer's old reading.
  useEffect(() => setTip(null), [plotted])

  const scrubAt = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width - RIGHT)))
    const time = minTime + ratio * span
    const anchor = nearest(plotted[0]?.points ?? [], time)
    if (!anchor) return
    const rows = plotted.flatMap(({ line, points }) => {
      const at = nearest(points, anchor.time)
      if (!at) return []
      // The tooltip reads the true value, never the capped one the line draws.
      const exact = nearest([...line.points].sort((a, b) => a.time - b.time), at.time)?.value ?? at.value
      const value = hideValue && line.scale === "usd" ? "••••" : line.format(exact)
      return [{ id: line.id, label: line.label, color: line.color, value, y: at.y }]
    })
    const label = formatDate(anchor.time, POINT_TIME)
    setTip({ x: anchor.x, time: label, rows })
    const balanceAt = balance ? nearest([...balance.points].sort((a, b) => a.time - b.time), anchor.time) : undefined
    onScrub(balanceAt ? { value: balanceAt.value, label } : null)
  }
  const clear = () => {
    setTip(null)
    onScrub(null)
  }

  const toggle = (id: string) =>
    setHidden((was) => {
      const next = new Set(was)
      if (next.has(id)) next.delete(id)
      // One line always stays: hiding the last would leave an empty chart.
      else if (shown.length > 1) next.add(id)
      return next
    })

  return (
    // From lg the plot and its legend sit at the card's foot, so the legend lines up with the Overview's last row.
    <div className="flex flex-1 flex-col lg:justify-end">
      <div
        ref={shellRef}
        className={cn("relative min-h-[var(--plot-min-h)] flex-1 touch-pan-y select-none max-lg:min-h-[var(--plot-stacked-h)] lg:h-[var(--plot-min-h)] lg:flex-none", CHART_DOT_GRID_CLASS)}
        style={{ "--plot-min-h": `${height}px`, "--plot-stacked-h": `${STACKED_HEIGHT}px` } as CSSProperties}
        onPointerMove={scrubAt}
        onPointerLeave={clear}
        data-testid="portfolio2-line-chart"
      >
        {/* The drawing fills the box without sizing it: sized by its own viewBox, the box and the drawing would grow each other. */}
        <svg role="img" aria-label={t("Market value trend")} className="absolute inset-0 size-full overflow-visible [direction:ltr]" viewBox={`0 0 ${width} ${plotHeight}`}>
          <defs>
            {/* The lines fade in a little from the left and the top, as the card under them does; the dates and dots stay whole. */}
            <linearGradient id="portfolio2-fade-left" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#fff" stopOpacity="0" />
              <stop offset="8%" stopColor="#fff" stopOpacity="1" />
            </linearGradient>
            <linearGradient id="portfolio2-fade-top" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fff" stopOpacity="0" />
              <stop offset="18%" stopColor="#fff" stopOpacity="1" />
            </linearGradient>
            <mask id="portfolio2-mask-left" maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={plotHeight}>
              <rect width={width} height={plotHeight} fill="url(#portfolio2-fade-left)" />
            </mask>
            <mask id="portfolio2-mask-top" maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={plotHeight}>
              <rect width={width} height={plotHeight} fill="url(#portfolio2-fade-top)" />
            </mask>
            {plotted
              .filter(({ line }) => line.area)
              .map(({ line }) => (
                <linearGradient key={line.id} id={`portfolio2-fill-${line.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={line.color} stopOpacity={HERO_CHART_FILL_OPACITY.top * 0.4} />
                  <stop offset="100%" stopColor={line.color} stopOpacity={0} />
                </linearGradient>
              ))}
          </defs>
          {/* The balance last, so its line sits over the others. */}
          <g mask="url(#portfolio2-mask-left)">
          <g mask="url(#portfolio2-mask-top)">
          {[...plotted].reverse().map(({ line, points, path }) =>
            path ? (
              <g key={line.id}>
                {line.area && points.length > 1 ? (
                  <path d={`${path} L ${points.at(-1)!.x} ${plotBottom} L ${points[0]!.x} ${plotBottom} Z`} fill={`url(#portfolio2-fill-${line.id})`} />
                ) : null}
                <path
                  d={path}
                  fill="none"
                  stroke={line.color}
                  strokeOpacity={line.area ? 1 : 0.75}
                  strokeWidth={line.area ? 1.5 : 1.1}
                  strokeDasharray={line.scale === "ratio" ? "3 3" : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            ) : null,
          )}
          </g>
          </g>
          {tip ? (
            <g aria-hidden="true">
              <line x1={tip.x} x2={tip.x} y1={plotTop} y2={plotBottom} stroke="hsl(var(--muted-foreground))" strokeOpacity="0.35" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
              {tip.rows.map((row) => (
                <circle key={row.id} cx={tip.x} cy={row.y} r="3.5" fill={row.color} stroke="hsl(var(--background))" strokeWidth="1.5" />
              ))}
            </g>
          ) : (
            // Every line is live, so each one's end pulses, as on the market charts.
            plotted.map(({ line, points }) => {
              const end = points.at(-1)
              if (!end) return null
              return (
                <g key={line.id} aria-hidden="true" data-testid="portfolio2-live-dot">
                  <circle cx={end.x} cy={end.y} fill={line.color} opacity="0.45">
                    <animate attributeName="r" values="4;14" dur="1.6s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.5;0" dur="1.6s" repeatCount="indefinite" />
                  </circle>
                  <circle cx={end.x} cy={end.y} r="3.5" fill={line.color} stroke="hsl(var(--background))" strokeWidth="1.5" />
                </g>
              )
            })
          )}
        </svg>
        {tip && tip.rows.length ? (
          <div
            className="pointer-events-none absolute top-1 z-30 w-[176px] rounded-radius-sm border border-border bg-card/95 px-2.5 py-2 text-foreground shadow-md backdrop-blur-sm dark:border-white/15 dark:bg-[#1b1b1c]/95"
            // Beside the pointer, on whichever side has room.
            style={tip.x > width / 2 ? { left: Math.max(0, tip.x - 188) } : { left: Math.min(width - 176, tip.x + 12) }}
            data-testid="portfolio2-chart-tip"
          >
            <div className="mb-1.5 text-[10px] font-medium text-muted-foreground">{tip.time}</div>
            <div className="space-y-1">
              {tip.rows.map((row) => (
                <div key={row.id} className="flex items-center justify-between gap-3 text-[11px]">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="size-1.5 rounded-full" style={{ backgroundColor: row.color }} />
                    {row.label}
                  </span>
                  <span>{row.value}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      {/* The ranges ask this row's width whether they fit as tabs or close to the dropdown. */}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 [container-type:inline-size]">
        <ul className="mb-0 flex flex-wrap items-center gap-x-4 gap-y-1.5" aria-label={t("Chart lines")}>
          {drawn.map((line) => {
            const on = !hidden.has(line.id)
            return (
              <li key={line.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(line.id)}
                  className={cn("flex items-center gap-1.5 text-[12px] leading-4 text-muted-foreground transition-opacity", on ? "opacity-100" : "opacity-40")}
                >
                  <svg aria-hidden width="12" height="4" className="shrink-0">
                    <line x1="0" y1="2" x2="12" y2="2" stroke={line.color} strokeWidth="1.5" strokeDasharray={line.scale === "ratio" ? "2 2" : undefined} />
                  </svg>
                  {line.label}
                </button>
              </li>
            )
          })}
        </ul>
        {controls}
      </div>
    </div>
  )
}

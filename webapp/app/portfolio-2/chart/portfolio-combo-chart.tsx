"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react"
import type { ChartPoint } from "@/app/components/charts/types"
import { HERO_CHART_TONES } from "@/app/components/charts/hero-chart-style"
import {
  HEALTH_FACTOR_CHART_CAP,
  healthFactorDomain,
  linePath,
  scaleX,
  scaleY,
  sharedUsdDomain,
  stepPath,
  valueAt,
  valueOnLine,
  type ComboLineId,
  type ComboSeries,
  type PlotBox,
} from "./combo-chart-model"

/** Each line's colour; the figure tiles carry the same colour as their marker. */
export const COMBO_LINE_COLORS: Record<ComboLineId, string> = {
  netValue: HERO_CHART_TONES.positive.stroke,
  supplied: "#8B5CF6",
  borrowed: "#E8870E",
  healthFactor: "#16A34A",
}

export const COMBO_CHART_HEIGHT = 240
/** Kept free right of the last point, so a line never runs into (or is cut by) the edge of the screen (S7-119). */
export const COMBO_CHART_END_GAP = 16

/** The bands of the chart: net value and health factor share the top, Supplied and Borrowed each get a thin lane. */
function bands(width: number, height: number, shown: readonly ComboLineId[]): Record<ComboLineId, PlotBox> {
  const full: PlotBox = { left: 0, top: 10, width, height: height - 20 }
  if (shown.length === 1) return { netValue: full, supplied: full, borrowed: full, healthFactor: full }
  const lane = Math.max(14, Math.round(height * 0.09))
  const top: PlotBox = { left: 0, top: 10, width, height: height - 10 - 2 * (lane + 16) - 8 }
  const suppliedTop = top.top + top.height + 16
  return {
    netValue: top,
    healthFactor: top,
    supplied: { left: 0, top: suppliedTop, width, height: lane },
    borrowed: { left: 0, top: suppliedTop + lane + 16, width, height: lane },
  }
}

function domainOf(points: readonly ChartPoint[]): { min: number; max: number } {
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  for (const point of points) {
    if (point.value < min) min = point.value
    if (point.value > max) max = point.value
  }
  if (!Number.isFinite(min)) return { min: 0, max: 1 }
  const pad = (max - min) * 0.08 || Math.abs(max) * 0.02 || 1
  return { min: min - pad, max: max + pad }
}

export type ComboHover = { value: number; label: string } | null

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect
/** The narrowest the plot is drawn. */
const MIN_CHART_WIDTH = 240

/**
 * The Portfolio's one chart: the net value area across the top with the health factor dashed over it, and Supplied and
 * Borrowed as thin step lines in their own lanes under it, all on one time axis. One crosshair reads every line; past
 * it the lines fade. `shown` is every line in the neutral state, or the one picked from the figure tiles.
 */
export function PortfolioComboChart({
  series,
  shown,
  domain,
  hidden,
  formatUsd,
  onHover,
  onHoverTime,
  height = COMBO_CHART_HEIGHT,
  footerInset = 0,
}: {
  series: ComboSeries
  shown: readonly ComboLineId[]
  domain: { min: number; max: number }
  hidden: boolean
  formatUsd: (value: number) => string
  onHover?: (hover: ComboHover) => void
  /** The hovered time (ms), or null on leave, so the hero's summary can follow the same point. */
  onHoverTime?: (time: number | null) => void
  height?: number
  /** Room kept free at the foot for controls laid over the chart. */
  footerInset?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  // The box's own width, measured before the first paint; until then nothing is drawn. The chart used to open 720px
  // wide and measure after it had painted: on a phone that one frame made the page 732px wide, so the pinned bar
  // jumped out of view and back when the figures landed (a 0.09 layout shift on the live Portfolio).
  const [measured, setWidth] = useState<number | null>(null)
  const width = measured ?? MIN_CHART_WIDTH
  const [hoverX, setHoverX] = useState<number | null>(null)
  // T14: the line tabs and ranges laid over the foot wrap to a second row where the column is narrow (1024px), and the
  // tab pill then sat on the Borrowed line: the plot keeps clear of the row's real height, not only its one-row inset.
  const [footerHeight, setFooterHeight] = useState(0)
  const clipId = useId().replace(/:/g, "")

  useIsomorphicLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => setWidth(Math.max(MIN_CHART_WIDTH, node.clientWidth))
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useIsomorphicLayoutEffect(() => {
    const footer = footerInset > 0 ? ref.current?.parentElement?.querySelector<HTMLElement>('[data-hero-chart-footer="over"]') : null
    if (!footer) return
    const measure = () => setFooterHeight(footer.offsetHeight)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(footer)
    return () => observer.disconnect()
  }, [footerInset])

  const visible = shown.filter((id) => series[id].length > 0)
  // The one-row inset leaves 8px over the row; a taller (wrapped) row keeps the same gap.
  const plotHeight = height - (footerInset > 0 ? Math.max(footerInset, footerHeight + 8) : footerInset)
  const plotWidth = width - COMBO_CHART_END_GAP
  const box = bands(plotWidth, plotHeight, visible)

  const model = (() => {
    const usd = sharedUsdDomain(series.supplied, series.borrowed)
    const hfPoints = series.healthFactor.map((point) => ({ ...point, value: Math.min(point.value, HEALTH_FACTOR_CHART_CAP) }))
    const net = series.netValue
    const netDomain = domainOf(net)
    const netLine = linePath(net, domain, netDomain, box.netValue)
    const lastNetX = net.length ? scaleX(net.at(-1)!.time, domain, box.netValue) : 0
    const firstNetX = net.length ? scaleX(net[0]!.time, domain, box.netValue) : 0
    const floor = box.netValue.top + box.netValue.height
    return {
      net: { line: netLine, area: net.length ? `${netLine} L ${lastNetX} ${floor} L ${firstNetX} ${floor} Z` : "", domain: netDomain },
      supplied: { line: stepPath(series.supplied, domain, usd, box.supplied), domain: usd },
      borrowed: { line: stepPath(series.borrowed, domain, usd, box.borrowed), domain: usd },
      health: { line: linePath(hfPoints, domain, healthFactorDomain(hfPoints), box.healthFactor), domain: healthFactorDomain(hfPoints), points: hfPoints },
    }
  })()

  const hoverTime = hoverX == null ? null : domain.min + (hoverX / plotWidth) * (domain.max - domain.min)

  // One update per frame: pointer events arrive faster than the screen draws, and each one re-rendered every path.
  const frame = useRef<number | null>(null)
  const pendingX = useRef<number | null>(null)
  useEffect(() => () => {
    if (frame.current != null) cancelAnimationFrame(frame.current)
  }, [])
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const plotEnd = Math.max(rect.width - COMBO_CHART_END_GAP, 1)
    pendingX.current = Math.min(Math.max(event.clientX - rect.left, 0), plotEnd)
    if (frame.current != null) return
    frame.current = requestAnimationFrame(() => {
      frame.current = null
      const x = pendingX.current
      if (x == null) return
      setHoverX(x)
      const time = domain.min + (x / plotEnd) * (domain.max - domain.min)
      const near = nearest(series.netValue, time)
      const value = valueOnLine(series.netValue, time)
      // The header reads the same figure as the dot on the line, with the nearest point's time.
      onHover?.(near && value != null ? { value, label: near.label } : null)
      onHoverTime?.(near && value != null ? time : null)
    })
  }
  const leave = () => {
    pendingX.current = null
    if (frame.current != null) cancelAnimationFrame(frame.current)
    frame.current = null
    setHoverX(null)
    onHover?.(null)
    onHoverTime?.(null)
  }

  const dots = hoverTime == null ? [] : visible.flatMap((id) => {
    const points = id === "healthFactor" ? model.health.points : series[id]
    // Net value and health factor are drawn as straight lines, Supplied and Borrowed as steps: read each as drawn.
    const value = id === "netValue" || id === "healthFactor" ? valueOnLine(points, hoverTime) : valueAt(points, hoverTime)
    if (value == null) return []
    const yDomain = id === "netValue" ? model.net.domain : id === "healthFactor" ? model.health.domain : model.supplied.domain
    return [{ id, value, y: scaleY(value, yDomain.min, yDomain.max, box[id]) }]
  })
  const pillLine: ComboLineId | undefined = visible.includes("netValue") ? "netValue" : visible[0]
  const pillDot = dots.find((dot) => dot.id === pillLine)
  const pillText =
    pillDot == null || hidden
      ? null
      : pillDot.id === "healthFactor"
        ? (valueOnLine(series.healthFactor, hoverTime!) ?? pillDot.value).toFixed(2)
        : formatUsd(pillDot.value)

  const fade = hoverX != null
  const layer = (content: ReactNode, key: string) => (
    <g key={key}>
      <g opacity={fade ? 0.35 : 1}>{content}</g>
      {fade ? <g clipPath={`url(#${clipId})`}>{content}</g> : null}
    </g>
  )
  const gradientId = `${clipId}-fill`
  const netColor = COMBO_LINE_COLORS.netValue

  return (
    <div
      ref={ref}
      className="relative w-full touch-pan-y select-none"
      style={{ height }}
      onPointerMove={move}
      onPointerDown={move}
      onPointerLeave={leave}
      data-testid="portfolio2-combo-chart"
      data-shown={visible.join(",")}
    >
      {measured === null ? null : (
      <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={netColor} stopOpacity={0.26} />
            <stop offset="100%" stopColor={netColor} stopOpacity={0.02} />
          </linearGradient>
          <clipPath id={clipId}>
            <rect x={0} y={-4} width={hoverX ?? width} height={height + 8} />
          </clipPath>
        </defs>
        {visible.includes("netValue")
          ? layer(
              <>
                <path d={model.net.area} fill={`url(#${gradientId})`} />
                <path d={model.net.line} fill="none" stroke={netColor} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              </>,
              "net",
            )
          : null}
        {visible.includes("healthFactor")
          ? layer(
              <path d={model.health.line} fill="none" stroke={COMBO_LINE_COLORS.healthFactor} strokeWidth={1.5} strokeDasharray="5 4" />,
              "hf",
            )
          : null}
        {visible.includes("supplied")
          ? layer(<path d={model.supplied.line} fill="none" stroke={COMBO_LINE_COLORS.supplied} strokeWidth={1.5} />, "supplied")
          : null}
        {visible.includes("borrowed")
          ? layer(<path d={model.borrowed.line} fill="none" stroke={COMBO_LINE_COLORS.borrowed} strokeWidth={1.5} />, "borrowed")
          : null}
        {hoverX != null ? (
          <>
            <line x1={hoverX} x2={hoverX} y1={0} y2={plotHeight} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.6} strokeDasharray="3 3" />
            {dots.map((dot) => (
              <circle key={dot.id} cx={hoverX} cy={dot.y} r={3.5} fill={COMBO_LINE_COLORS[dot.id]} stroke="hsl(var(--background))" strokeWidth={1.5} />
            ))}
          </>
        ) : null}
      </svg>
      )}
      {hoverX != null && pillDot && pillText ? (
        <span
          className="pointer-events-none absolute -translate-y-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold tabular-nums text-white"
          style={{
            top: pillDot.y,
            background: COMBO_LINE_COLORS[pillDot.id],
            ...(hoverX > width - 110 ? { right: width - hoverX + 10 } : { left: hoverX + 10 }),
          }}
          data-testid="portfolio2-combo-pill"
        >
          {pillText}
        </span>
      ) : null}
    </div>
  )
}

function nearest(points: readonly ChartPoint[], time: number): ChartPoint | null {
  let found: ChartPoint | null = null
  for (const point of points) {
    if (point.time <= time) found = point
    else break
  }
  return found ?? points[0] ?? null
}

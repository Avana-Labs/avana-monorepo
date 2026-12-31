"use client"

import { CHART_DOT_GRID_CLASS } from "@/app/components/charts/dot-grid"
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { CHART_RANGE_LABELS, getChartTickIndexes } from "./chart-data"
import { formatChartAxis, formatChartValue } from "./format"
import { HERO_CHART_FILL_OPACITY, HERO_CHART_TONES } from "./hero-chart-style"
import { interpolateScrubSample, scrubRatioFromPointer, type HeroScrubSample } from "./hero-scrub"
import type { ChartPoint, ChartRangeOption } from "./types"

type HeroAreaChartProps = {
  data: ChartPoint[]
  activeRange: ChartRangeOption
  height?: number
  formatValue?: (value: number) => string
  /** `ticks` is every value on the axis, so one label can take the axis' precision. */
  formatYAxis?: (value: number, ticks?: readonly number[]) => string
  gradientId?: string
  className?: string
  tone?: "positive" | "negative" | "neutral"
  onScrubChange?: (sample: HeroScrubSample | null) => void
  /**
   * @deprecated Prefer `onScrubChange`. Still fired with the nearest index for
   * older callers; floor index while scrubbing.
   */
  onActiveIndexChange?: (index: number | null) => void
  referenceLines?: Array<{ value: number; label?: string; color?: string }>
  domainMin?: number
  domainMax?: number
  /** The highest value the series can take (100 for a utilization %): the auto headroom stops there, so the axis never reads above it. */
  valueCeiling?: number
  showTooltip?: boolean
  showYAxisPill?: boolean
  fadeAfterScrub?: boolean
  showAxes?: boolean
}

/**
 * Half the axis value pill's height (11 px text, 2 px padding top and bottom) plus half a tick label's
 * height and a 2 px gap: a tick label whose centre is nearer the pill's centre than this sits under it.
 */
export const HERO_Y_PILL_CLEARANCE = 18

/** Indexes of the value axis tick labels the value pill at `pillY` would cover. The pill wins: those labels fade out. */
export function axisTicksUnderPill(
  ticks: ReadonlyArray<{ y: number }>,
  pillY: number | null | undefined,
  clearance = HERO_Y_PILL_CLEARANCE,
): Set<number> {
  const covered = new Set<number>()
  if (pillY == null || !Number.isFinite(pillY)) return covered
  ticks.forEach((tick, index) => {
    if (Math.abs(tick.y - pillY) < clearance) covered.add(index)
  })
  return covered
}

type PlotPoint = ChartPoint & { x: number; y: number }
type AxisTick = { value: number; y: number; label: string }
type XAxisTick = { x: number; label: string; anchor: "start" | "middle" | "end" }

// Rough width of a 12px date label: a CJK or Hangul character is about twice a Latin one ("2026年9月" ran into the next date).
const WIDE_CHAR = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/
function dateLabelWidth(label: string): number {
  let width = 0
  for (const char of label) width += WIDE_CHAR.test(char) ? 12 : 6.5
  return width
}

/** The room two date labels need between their anchors: what each side covers past its anchor, plus a small gap. */
export function dateLabelSpace(previous: XAxisTick, next: XAxisTick): number {
  const before = dateLabelWidth(previous.label)
  const after = dateLabelWidth(next.label)
  const right = previous.anchor === "start" ? before : previous.anchor === "middle" ? before / 2 : 0
  const left = next.anchor === "end" ? after : next.anchor === "middle" ? after / 2 : 0
  return Math.max(54, right + left + 8)
}

/** A smooth line through the points that never overshoots them (monotone cubic): the detail charts' and Portfolio's line. */
export function monotoneLinePath(points: ReadonlyArray<{ x: number; y: number }>) {
  if (points.length === 0) return ""
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`

  const slopes = points.slice(0, -1).map((point, index) => {
    const next = points[index + 1]
    return (next.y - point.y) / Math.max(1, next.x - point.x)
  })
  const tangents = points.map((_, index) => {
    if (index === 0) return slopes[0]
    if (index === points.length - 1) return slopes[slopes.length - 1]
    const previous = slopes[index - 1]
    const next = slopes[index]
    if (previous === 0 || next === 0 || Math.sign(previous) !== Math.sign(next)) return 0
    return (2 * previous * next) / (previous + next)
  })

  let path = `M ${points[0].x} ${points[0].y}`
  for (let index = 0; index < points.length - 1; index += 1) {
    const point = points[index]
    const next = points[index + 1]
    const third = (next.x - point.x) / 3
    path += ` C ${point.x + third} ${point.y + tangents[index] * third}, ${next.x - third} ${next.y - tangents[index + 1] * third}, ${next.x} ${next.y}`
  }
  return path
}

export function buildHeroAreaGeometry(
  data: ChartPoint[],
  width: number,
  height: number,
  activeRange: ChartRangeOption = "1D",
  formatYAxis: (value: number, ticks?: readonly number[]) => string = (value) => String(Math.round(value)),
  domainMin?: number,
  domainMax?: number,
  axes = true,
  valueCeiling?: number,
) {
  if (data.length === 0) {
    return {
      points: [] as PlotPoint[],
      linePath: "",
      areaPath: "",
      axisTicks: [] as AxisTick[],
      xAxisTicks: [] as XAxisTick[],
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      min: 0,
      max: 0,
    }
  }
  const top = axes ? 58 : 12
  const bottom = axes ? 34 : 8
  const left = 0
  const right = axes ? (width < 640 ? 68 : 78) : 0
  const values = data.map((point) => point.value)
  const rawMin = Math.min(...values)
  const rawMax = Math.max(...values)
  const valueSpan = Math.max(1, rawMax - rawMin)
  // Explicit domain overrides let small-magnitude series (health factor, APY %) opt out of the dollar-oriented ±4 padding floor that would otherwise show nonsensical (e.g. negative) axis ticks.
  const auto = rawMin - Math.max(4, valueSpan * 0.08)
  let min = domainMin ?? (rawMin >= 0 ? Math.max(0, auto) : auto)
  // The 28% headroom is room for that balance too; without the axes the line rises to the top, as it sits on the floor.
  let max = domainMax ?? rawMax + Math.max(4, valueSpan * (axes ? 0.28 : 0.08))
  const capped = domainMax === undefined && valueCeiling !== undefined && rawMax <= valueCeiling && max > valueCeiling
  if (capped) max = valueCeiling
  const maxFixed = domainMax !== undefined || capped
  const yTickCount = width < 640 ? 5 : 6
  const tickValuesOf = (low: number, high: number) =>
    Array.from({ length: yTickCount }, (_, index) => high - (Math.max(1, high - low) * index) / (yTickCount - 1))
  const repeatsLabels = (low: number, high: number) => {
    const ticks = tickValuesOf(low, high)
    return new Set(ticks.map((value) => formatYAxis(value, ticks))).size < yTickCount
  }
  // A flat series of large values ($44.2K ± a few dollars) gives ticks closer together than the axis label's precision, so every label read the same.
  for (let step = 0; step < 32 && repeatsLabels(min, max) && (domainMin === undefined || !maxFixed); step++) {
    const half = Math.max(1, max - min)
    if (!maxFixed) max += half / 2
    if (domainMin === undefined) min = rawMin >= 0 ? Math.max(0, min - half / 2) : min - half / 2
  }
  const range = Math.max(1, max - min)
  const plotHeight = Math.max(1, height - top - bottom)
  const plotWidth = Math.max(1, width - left - right)
  const tickValues = tickValuesOf(min, max)
  const axisTicks = tickValues
    .map((value) => ({
      value,
      y: top + ((max - value) / range) * plotHeight,
      label: formatYAxis(value, tickValues),
    }))
    .filter((tick, index, all) => all.findIndex((other) => other.label === tick.label) === index)
  // Position points by timestamp so a gap in the data (e.g. a stale tail) shows as real spacing rather than being evenly compressed by index.
  const times = data.map((point) => point.time)
  const minTime = Math.min(...times)
  const maxTime = Math.max(...times)
  const timeSpan = maxTime - minTime
  const points = data.map((point, index) => ({
    ...point,
    x:
      data.length === 1
        ? left + plotWidth / 2
        : timeSpan > 0
          ? left + ((point.time - minTime) / timeSpan) * plotWidth
          : left + (index / (data.length - 1)) * plotWidth,
    y: top + ((max - point.value) / range) * plotHeight,
  }))
  const uniqueLabelIndexes: number[] = []
  let previousLabel: string | undefined
  for (let index = 0; index < data.length; index += 1) {
    if (data[index].label !== previousLabel) {
      uniqueLabelIndexes.push(index)
      previousLabel = data[index].label
    }
  }
  // Sparse pre-bucketed labels (demo feeds / portfolio) can be used as-is. Dense day/hour series (detail pages) must be subsampled or labels collide.
  const preferredTickCount = CHART_RANGE_LABELS[activeRange]?.length ?? 6
  const rawTickIndexes =
    uniqueLabelIndexes.length >= 2 && uniqueLabelIndexes.length <= preferredTickCount + 1
      ? uniqueLabelIndexes
      : Array.from(new Set(getChartTickIndexes(activeRange, data.length)))
  const tickIndexes = width < 640 ? rawTickIndexes.filter((_, index) => index % 2 === 0) : rawTickIndexes
  const xAxisTicks = tickIndexes.map((index, tickPosition) => {
    const point = points[Math.min(points.length - 1, Math.max(0, index))]
    return {
      x: point.x,
      label: point.label,
      anchor:
        tickPosition === 0
          ? ("start" as const)
          : tickPosition === tickIndexes.length - 1
            ? ("end" as const)
            : ("middle" as const),
    }
  })
  const labeledXAxisTicks: XAxisTick[] = []
  for (const tick of xAxisTicks) {
    if (!tick.label.trim() || labeledXAxisTicks.some((previous) => previous.label === tick.label)) continue
    const previous = labeledXAxisTicks.at(-1)
    const labelSpace = previous ? dateLabelSpace(previous, tick) : 0
    if (previous && tick.x - previous.x < labelSpace) {
      if (tick.anchor === "end") labeledXAxisTicks[labeledXAxisTicks.length - 1] = tick
      continue
    }
    labeledXAxisTicks.push(tick)
  }
  const linePath = monotoneLinePath(points)
  const fillFoot = height - bottom
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${fillFoot} L ${points[0].x} ${fillFoot} Z`
  return { points, linePath, areaPath, axisTicks, xAxisTicks: labeledXAxisTicks, left, right, top, bottom, min, max }
}

export function HeroAreaChart({
  data,
  activeRange,
  height = 240,
  formatValue = (value) => formatChartValue("usd", value),
  formatYAxis = (value) => formatChartAxis("usd", value),
  gradientId = "heroAreaChartFill",
  className,
  tone,
  onScrubChange,
  onActiveIndexChange,
  referenceLines,
  domainMin,
  domainMax,
  valueCeiling,
  showTooltip = false,
  showYAxisPill = true,
  fadeAfterScrub = true,
  showAxes = true,
}: HeroAreaChartProps) {
  const { t } = useTranslation()
  const shellRef = useRef<HTMLDivElement | null>(null)
  const [dimensions, setDimensions] = useState({ width: 1_000, height })
  const [scrub, setScrub] = useState<HeroScrubSample | null>(null)
  const [isVisible, setIsVisible] = useState(true)

  useEffect(() => {
    const shell = shellRef.current
    if (!shell || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const width = Math.max(1, Math.round(entry.contentRect.width))
      const nextHeight = Math.max(1, Math.round(entry.contentRect.height))
      setDimensions((current) =>
        current.width === width && current.height === nextHeight ? current : { width, height: nextHeight },
      )
    })
    observer.observe(shell)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const shell = shellRef.current
    if (!shell || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(([entry]) => setIsVisible(Boolean(entry?.isIntersecting)))
    observer.observe(shell)
    return () => observer.disconnect()
  }, [])

  const resolvedTone: "positive" | "negative" | "neutral" =
    tone ?? (data.length >= 2 && data[data.length - 1].value < data[0].value ? "negative" : "positive")
  const color = HERO_CHART_TONES[resolvedTone]
  const geometry = useMemo(
    () =>
      buildHeroAreaGeometry(
        data,
        dimensions.width,
        dimensions.height,
        activeRange,
        formatYAxis,
        domainMin,
        domainMax,
        showAxes,
        valueCeiling,
      ),
    [activeRange, data, dimensions, formatYAxis, domainMin, domainMax, showAxes, valueCeiling],
  )
  const cursorBottom = geometry.bottom || 34
  const lastPoint = geometry.points[geometry.points.length - 1]
  const chartShellClassName =
    className ??
    [
      `relative ${CHART_DOT_GRID_CLASS}`,
      height === 240 ? "h-[210px] sm:h-[240px]" : "",
    ]
      .filter(Boolean)
      .join(" ")

  const publishScrub = (sample: HeroScrubSample | null) => {
    setScrub(sample)
    onScrubChange?.(sample)
    onActiveIndexChange?.(sample == null ? null : sample.indexFloor)
  }

  const setPointerScrub = (event: PointerEvent<HTMLDivElement>) => {
    if (data.length === 0 || geometry.points.length === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const scaleX = dimensions.width / Math.max(1, rect.width)
    const svgX = (event.clientX - rect.left) * scaleX
    const plotWidth = Math.max(1, dimensions.width - geometry.left - geometry.right)
    const ratio = scrubRatioFromPointer(svgX, 0, geometry.left, plotWidth)
    const sample = interpolateScrubSample(geometry.points, ratio)
    if (!sample) return
    publishScrub(sample)
  }

  const clearPointer = () => {
    publishScrub(null)
  }

  const scrubMaskId = `${gradientId}-scrubMask`
  const leftFadeMaskId = `${gradientId}-leftMask`
  const plotRight = dimensions.width - geometry.right
  const scrubX = scrub?.x ?? plotRight
  const showPill = Boolean(scrub && showYAxisPill && showAxes)
  const ticksUnderPill = axisTicksUnderPill(geometry.axisTicks, showPill ? scrub?.y : null)

  return (
    <div
      ref={shellRef}
      className={chartShellClassName}
      style={{ height }}
      onPointerMove={setPointerScrub}
      onPointerLeave={clearPointer}
      data-testid="hero-area-chart"
    >
      <svg
        aria-label={t("Market value trend")}
        role="img"
        className="size-full overflow-visible [direction:ltr]"
        viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color.fill} stopOpacity={HERO_CHART_FILL_OPACITY.top} />
            <stop offset="100%" stopColor={color.fill} stopOpacity={HERO_CHART_FILL_OPACITY.bottom} />
          </linearGradient>
          <linearGradient id={`${gradientId}-leftFade`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#fff" stopOpacity="0" />
            <stop offset="10%" stopColor="#fff" stopOpacity="1" />
          </linearGradient>
          <mask
            id={leftFadeMaskId}
            maskUnits="userSpaceOnUse"
            x="0"
            y="0"
            width={dimensions.width}
            height={dimensions.height}
          >
            <rect width={dimensions.width} height={dimensions.height} fill={`url(#${gradientId}-leftFade)`} />
          </mask>
          {fadeAfterScrub ? (
            <mask
              id={scrubMaskId}
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width={dimensions.width}
              height={dimensions.height}
            >
              <rect width={dimensions.width} height={dimensions.height} fill="white" fillOpacity="0.28" />
              <rect x="0" y="0" width={Math.max(0, scrubX)} height={dimensions.height} fill="white" />
            </mask>
          ) : null}
        </defs>
        {geometry.axisTicks.length > 0 ? (
          <g aria-hidden="true">
            {geometry.axisTicks.map((tick) => (
              <line
                key={`${tick.value}-${tick.y}-grid`}
                x1={0}
                x2={dimensions.width}
                y1={tick.y}
                y2={tick.y}
                stroke="hsl(var(--border))"
                strokeOpacity="0.45"
                strokeDasharray="2 6"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        ) : null}
        <g mask={`url(#${leftFadeMaskId})`}>
          <g mask={fadeAfterScrub && scrub ? `url(#${scrubMaskId})` : undefined}>
            {geometry.areaPath ? <path d={geometry.areaPath} fill={`url(#${gradientId})`} /> : null}
            {geometry.linePath ? (
              <path
                d={geometry.linePath}
                fill="none"
                stroke={color.stroke}
                strokeWidth="1.25"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </g>
          {scrub ? (
            <>
              <line
                x1={scrub.x}
                x2={scrub.x}
                y1={4}
                y2={dimensions.height - cursorBottom}
                stroke={color.cursor}
                strokeWidth="1.25"
                strokeDasharray="3.5 4"
                vectorEffect="non-scaling-stroke"
              />
              {/* The leader from the dot to the value pill on the axis. */}
              {showAxes ? (
                <line
                  x1={scrub.x}
                  x2={dimensions.width - 2}
                  y1={scrub.y}
                  y2={scrub.y}
                  stroke="hsl(var(--muted-foreground))"
                  strokeOpacity="0.35"
                  strokeWidth="1"
                  strokeDasharray="2 5"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
              <circle
                cx={scrub.x}
                cy={scrub.y}
                r="4"
                fill={color.stroke}
                stroke="hsl(var(--background))"
                strokeWidth="1.5"
              />
            </>
          ) : lastPoint ? (
            <>
              {isVisible ? (
                <circle cx={lastPoint.x} cy={lastPoint.y} fill={color.stroke} opacity="0.45">
                  <animate attributeName="r" values="5;18" dur="1.6s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.5;0" dur="1.6s" repeatCount="indefinite" />
                </circle>
              ) : null}
              <circle
                cx={lastPoint.x}
                cy={lastPoint.y}
                r="4"
                fill={color.stroke}
                stroke="hsl(var(--background))"
                strokeWidth="1.5"
              />
            </>
          ) : null}
        </g>
        {referenceLines && referenceLines.length > 0 && geometry.max > geometry.min ? (
          <g aria-hidden="true">
            {referenceLines.map((line) => {
              const range = geometry.max - geometry.min
              const plotHeight = Math.max(1, dimensions.height - geometry.top - geometry.bottom)
              const rawY = geometry.top + ((geometry.max - line.value) / range) * plotHeight
              const y = Math.min(dimensions.height - geometry.bottom, Math.max(geometry.top, rawY))
              const stroke = line.color ?? "#F0444C"
              return (
                <g key={`ref-${line.value}`}>
                  <line
                    x1={0}
                    x2={dimensions.width}
                    y1={y}
                    y2={y}
                    stroke={stroke}
                    strokeWidth="1"
                    strokeDasharray="5 4"
                    vectorEffect="non-scaling-stroke"
                  />
                  {line.label ? (
                    <text x={4} y={y - 5} className="font-data text-[11px] font-normal" fill={stroke}>
                      {line.label}
                    </text>
                  ) : null}
                </g>
              )
            })}
          </g>
        ) : null}
        {showAxes && geometry.axisTicks.length > 0 ? (
          <g aria-hidden="true" data-testid="hero-value-axis">
            {geometry.axisTicks.map((tick, index) => (
              <g key={`${tick.value}-${tick.y}-label`}>
                <text
                  x={dimensions.width - 2}
                  y={tick.y}
                  dominantBaseline="middle"
                  textAnchor="end"
                  className="fill-muted-foreground font-data text-[12px] font-normal transition-opacity duration-150"
                  style={ticksUnderPill.has(index) ? { opacity: 0 } : undefined}
                  data-under-pill={ticksUnderPill.has(index) ? "" : undefined}
                >
                  {tick.label}
                </text>
              </g>
            ))}
          </g>
        ) : null}
        {showAxes && geometry.xAxisTicks.length > 0 ? (
          <g aria-hidden="true" data-testid="hero-date-axis">
            {geometry.xAxisTicks.map((tick) => (
              <text
                key={`${tick.x}-${tick.label}`}
                suppressHydrationWarning
                x={tick.x}
                y={dimensions.height - 8}
                textAnchor={tick.anchor}
                className="fill-muted-foreground font-data text-[12px] font-normal"
              >
                {tick.label}
              </text>
            ))}
          </g>
        ) : null}
      </svg>

      {scrub && showPill ? (
        <div
          className="pointer-events-none absolute z-10 -translate-y-1/2 rounded-md bg-muted px-1.5 py-0.5 font-data text-[11px] font-medium text-foreground shadow-sm"
          style={{ right: 2, top: scrub.y }}
          data-testid="hero-scrub-y-pill"
        >
          {formatValue(scrub.value)}
        </div>
      ) : null}

      {scrub && showTooltip ? (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+8px)] rounded-xs border border-border bg-popover px-2.5 py-1.5 shadow-elev-2"
          style={{ left: scrub.x, top: scrub.y }}
        >
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] font-medium text-muted-foreground">{scrub.label}</span>
            <span className="font-data text-[12px] font-normal text-foreground">{formatValue(scrub.value)}</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}

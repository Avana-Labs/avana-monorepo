"use client"

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { buildHeroAreaGeometry } from "@/app/components/charts/hero-area-chart"
import {
  healthFactorDomain,
  linePath,
  sharedTimeDomain,
  sharedUsdDomain,
  stepPath,
  type ComboLineId,
  type ComboSeries,
  type PlotBox,
} from "./combo-chart-model"

/** Line colours; the readout's dots use the same ones. */
export const COMBO_LINE_COLOR: Record<ComboLineId, string> = {
  netValue: "#01AACF",
  supplied: "#7C5CFF",
  borrowed: "#F08A24",
  healthFactor: "hsl(var(--foreground) / 0.55)",
}

// buildHeroAreaGeometry pads its plot (top 58, bottom 34, right 58 from 640px). The minimal variant draws the same
// smoothed line edge to edge, so the geometry is built in a larger box and shifted back.
const GEOMETRY_TOP = 58
const GEOMETRY_BOTTOM = 34
const geometryRight = (width: number) => (width + 58 < 640 ? 40 : 58)

// The approved mockup's (v4) chart height.
const HEIGHT = 240
const BAND_GAP = 18
const BAND_HEIGHT = 74

/**
 * The Portfolio chart, a minimal variant of the hero area chart: no dot grid, no axes. Net value is the main line
 * (area under it); Supplied and Borrowed share one $ scale in a band underneath; health factor is a dashed line over
 * the main area. Only the lines in `visible` with two points or more are drawn. Hovering reports the time under the
 * pointer so the headline and readout can show that day.
 */
export function PortfolioComboChart({
  series,
  visible,
  onScrubTime,
}: {
  series: ComboSeries
  visible: ReadonlySet<ComboLineId>
  onScrubTime: (time: number | null) => void
}) {
  const shellRef = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(800)
  const [scrubX, setScrubX] = useState<number | null>(null)

  useEffect(() => {
    const shell = shellRef.current
    if (!shell || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(1, Math.round(entry.contentRect.width)))
    })
    observer.observe(shell)
    return () => observer.disconnect()
  }, [])

  const drawn = (id: ComboLineId) => visible.has(id) && series[id].length >= 2
  const showNet = drawn("netValue")
  const showHf = drawn("healthFactor")
  const showSupplied = drawn("supplied")
  const showBorrowed = drawn("borrowed")
  const hasMain = showNet || showHf
  const hasBand = showSupplied || showBorrowed

  const layout = useMemo(() => {
    const mainHeight = hasBand ? HEIGHT - BAND_HEIGHT - BAND_GAP : HEIGHT
    const main: PlotBox = { left: 0, top: 8, width, height: Math.max(1, mainHeight - 16) }
    const band: PlotBox = hasMain
      ? { left: 0, top: mainHeight + BAND_GAP / 2, width, height: BAND_HEIGHT - 8 }
      : { left: 0, top: 8, width, height: HEIGHT - 16 }
    return { main, band }
  }, [hasBand, hasMain, width])

  const domain = useMemo(
    () =>
      sharedTimeDomain(
        (["netValue", "supplied", "borrowed", "healthFactor"] as const).filter(drawn).map((id) => series[id]),
      ),
    [series, visible],
  )

  const paths = useMemo(() => {
    if (!domain) return null
    const out: {
      netLine?: string
      netArea?: string
      netTransform?: string
      hf?: string
      supplied?: string
      borrowed?: string
    } = {}
    if (showNet) {
      // Reuse the hero chart's geometry (monotone smoothing, padded value domain) and drop its padding.
      const right = geometryRight(width)
      const geometry = buildHeroAreaGeometry(
        series.netValue,
        width + right,
        layout.main.height + GEOMETRY_TOP + GEOMETRY_BOTTOM,
        "All",
      )
      const span = domain.max - domain.min
      const own = sharedTimeDomain([series.netValue])
      // The geometry spreads the net line over its own time span; place that span on the shared axis.
      const startX = own && span > 0 ? ((own.min - domain.min) / span) * width : 0
      const scale = own && span > 0 ? (own.max - own.min) / span : 1
      const shiftY = layout.main.top - GEOMETRY_TOP
      const transform = `translate(${startX} ${shiftY}) scale(${scale} 1)`
      out.netLine = geometry.linePath
      out.netArea = geometry.linePath
        ? `${geometry.linePath} L ${geometry.points[geometry.points.length - 1].x} ${GEOMETRY_TOP + layout.main.height} L ${geometry.points[0].x} ${GEOMETRY_TOP + layout.main.height} Z`
        : ""
      out.netTransform = transform
    }
    if (showHf) out.hf = linePath(series.healthFactor, domain, healthFactorDomain(series.healthFactor), layout.main)
    const usd = sharedUsdDomain(showSupplied ? series.supplied : [], showBorrowed ? series.borrowed : [])
    if (showSupplied) out.supplied = stepPath(series.supplied, domain, usd, layout.band)
    if (showBorrowed) out.borrowed = stepPath(series.borrowed, domain, usd, layout.band)
    return out
  }, [domain, layout, series, showBorrowed, showHf, showNet, showSupplied, width])

  const handleMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!domain) return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)))
    setScrubX(ratio * width)
    onScrubTime(domain.min + ratio * (domain.max - domain.min))
  }
  const handleLeave = () => {
    setScrubX(null)
    onScrubTime(null)
  }

  return (
    <div
      ref={shellRef}
      className="relative w-full touch-pan-y"
      style={{ height: HEIGHT }}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      data-testid="portfolio2-combo-chart"
    >
      <svg role="img" aria-label="Portfolio history" className="size-full overflow-visible" viewBox={`0 0 ${width} ${HEIGHT}`}>
        <defs>
          <linearGradient id="portfolio2NetFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={COMBO_LINE_COLOR.netValue} stopOpacity="0.28" />
            <stop offset="100%" stopColor={COMBO_LINE_COLOR.netValue} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {paths?.netLine ? (
          <g transform={paths.netTransform}>
            <path d={paths.netArea} fill="url(#portfolio2NetFill)" />
            <path
              d={paths.netLine}
              fill="none"
              stroke={COMBO_LINE_COLOR.netValue}
              strokeWidth="2.25"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ) : null}
        {paths?.hf ? (
          <path
            d={paths.hf}
            fill="none"
            stroke={COMBO_LINE_COLOR.healthFactor}
            strokeWidth="1.5"
            strokeDasharray="5 4"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        {paths?.supplied ? (
          <path d={paths.supplied} fill="none" stroke={COMBO_LINE_COLOR.supplied} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        ) : null}
        {paths?.borrowed ? (
          <path d={paths.borrowed} fill="none" stroke={COMBO_LINE_COLOR.borrowed} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        ) : null}
        {scrubX != null ? (
          <line
            x1={scrubX}
            x2={scrubX}
            y1={0}
            y2={HEIGHT}
            stroke="hsl(var(--muted-foreground))"
            strokeOpacity="0.5"
            strokeDasharray="3 4"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
      </svg>
    </div>
  )
}
